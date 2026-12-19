import "server-only";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { draftToDocx } from "./docx";
import { answersBox, checksBox, CONFIRMATION, pickOne, pickOptions, pickRadio, placeName, planFill, uploadLabels, type FillStep } from "./fillPlan";
import { letterHeaderFrom, type Template } from "./resumeLayout";
import { getAutoApplySettings } from "@/lib/apply";
import { resolve } from "./eeo";
import { fileSafe } from "./fileName";
import { loadEeo } from "./eeoStore";
import { autoSubmitOn, CAPTCHA_STOP } from "./submitMode";
import { patchReport } from "./reportStore";
import { statusAfterFill, submitClicked } from "./flowRules";
import { countryOption, phoneCountryOf } from "./phoneCountry";
import { BRAND } from "@/lib/brand";

/**
 * Auto-apply step 5, browser half (#42): fill the real form with the approved versions in headless
 * Chromium. "test" fills and screenshots but never submits. "submit" clicks Submit, and only runs
 * after the user pressed Submit for me on a fully approved packet. Anything unexpected (a captcha,
 * a required field we couldn't fill, a page error) stops before submitting and falls back to the
 * manual checklist, with the reason.
 */

export const canAutoSubmit = autoSubmitOn;
const CHROMIUM = process.env.CHROMIUM_PATH || "/usr/bin/chromium-browser";
export const shotDir = (appId: string) => path.resolve(env.dataDir, "apply", appId);

type Log = { prompt: string; ok: boolean; how: string }[];

/** clicked: Lookout pressed the form's Submit button, so the application may have gone out even without a confirmation (#865). */
export type FillReport = { mode: "test" | "submit"; at: string; log: Log; missing: string[]; stopped?: string; captcha?: boolean; clicked?: boolean; confirmation?: string; finalUrl?: string };

async function loadPacket(appId: string) {
  const [a] = await db.select().from(schema.applications).where(eq(schema.applications.id, appId));
  const items = await db.select().from(schema.applicationItems).where(eq(schema.applicationItems.applicationId, appId)).orderBy(asc(schema.applicationItems.position));
  const ids = items.map((i) => i.approvedVersionId).filter((v): v is string => !!v);
  const versions = ids.length ? await db.select().from(schema.itemVersions).where(inArray(schema.itemVersions.id, ids)) : [];
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, a.userId));
  const [o] = await db.select().from(schema.opportunities).where(eq(schema.opportunities.id, a.opportunityId));
  return { a, items, versions, user: u, opp: o };
}

/** Write the resume and cover letter as .docx for upload. */
async function files(appId: string, steps: FillStep[], name: string, company: string, template?: Template, accent?: string) {
  const dir = shotDir(appId);
  await mkdir(dir, { recursive: true });
  const labels = uploadLabels(steps);
  for (const [i, s] of steps.entries()) {
    if (s.kind !== "file" || !s.content) continue;
    const label = labels[i]!;
    const file = path.join(dir, `${fileSafe(`${name} - ${company} ${label}`) || label}.docx`);
    const letterHeader = s.itemKind === "cover_letter" ? letterHeaderFrom(steps.find((x) => x.itemKind === "resume")?.content, name) : undefined;
    await writeFile(file, await draftToDocx(s.content, label, { letterHeader, template, accent }));
    s.file = file;
  }
}

/** Everything a form needs, in form order, with the Word files written to disk. Shared by the browser worker and the Firefox extension (#169). */
export async function preparePacket(appId: string) {
  const { a, items, versions, user, opp } = await loadPacket(appId);
  // The published form listed every upload it has; a letter Lookout added has no field there (#1210).
  const steps = planFill(items, versions, { skipLetter: a.report.source === "form" && !!a.report.letterAdded });
  // Voluntary EEO questions: from the encrypted profile, only with consent, matched in code (#122).
  if (items.some((i) => i.kind === "eeo")) {
    const { consent, profile } = await loadEeo(a.userId);
    if (consent)
      for (const i of items.filter((x) => x.kind === "eeo")) {
        const answer = resolve(profile, i.prompt, i.options, i.fieldType === "multiselect");
        // The options go along (#1093): radios labeled "question + option" need them to find the answer's radio.
        if (answer) steps.push({ prompt: i.prompt, required: false, itemKind: "eeo", kind: "choice", content: answer, ...(i.options?.length ? { options: i.options } : {}) });
      }
  }
  const look = await getAutoApplySettings(a.userId);
  await files(appId, steps, user?.name || "Resume", opp?.company ?? "", look.template, look.accent);
  return { a, steps, opp };
}

export async function runFill(appId: string, mode: "test" | "submit"): Promise<FillReport> {
  const { a, steps } = await preparePacket(appId);
  const report: FillReport = { mode, at: new Date().toISOString(), log: [], missing: [] };
  const url = a.report.applyUrl;
  if (!url) throw new Error("No application page to open");

  const { chromium } = await import("playwright-core");
  // The app container is read-only except /tmp; Chromium writes its profile, config and crash files under HOME.
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
    env: { ...process.env, HOME: "/tmp", XDG_CONFIG_HOME: "/tmp/.config", XDG_CACHE_HOME: "/tmp/.cache" },
  });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: "en-US" })).newPage();
    page.setDefaultTimeout(8000);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    // Some boards show the posting with an Apply button that reveals the form.
    const apply = page.getByRole("button", { name: /^apply( for this job| now)?$/i }).or(page.getByRole("link", { name: /^apply( for this job| now)?$/i }));
    if (await apply.first().isVisible().catch(() => false)) await apply.first().click().catch(() => {});
    await page.locator("form input, form textarea").first().waitFor({ timeout: 15000 });

    for (const s of steps) {
      const r = await fillOne(page, s);
      report.log.push({ prompt: s.prompt, ok: r.ok, how: s.itemKind === "eeo" ? (r.ok ? "filled from your EEO answers" : "couldn't fill") : r.how });
      if (!r.ok && s.required) report.missing.push(s.prompt);
    }
    const phone = steps.find((s) => /^phone\b/i.test(s.prompt));
    if (phone) {
      const r = await phoneCountry(page, steps.filter((s) => /^country\b/i.test(s.prompt)), phoneCountryOf(steps));
      if (r) report.log.push({ prompt: "Phone country", ok: r.ok, how: r.how });
    }
    const dir = shotDir(appId);
    await page.screenshot({ path: path.join(dir, "filled.png"), fullPage: true });

    if (report.missing.length) {
      report.stopped = `Couldn't fill: ${report.missing.join("; ")}`;
      return report;
    }
    if (mode === "test") return report;

    const submit = page.getByRole("button", { name: /submit( application)?|send application|apply/i }).last();
    const seen = await beforeSubmit(page);
    await submit.click();
    report.clicked = true;
    // From here the form may have gone out: an error now (the page navigating away under the screenshot) must keep
    // "clicked", or Submit for me is offered again on an application that may be sent (#1117, #865).
    try {
      const wait = { over: false };
      const outcome = await Promise.race([
        newConfirmation(page, seen, wait).then((c) => c ?? ("unknown" as const)),
        page.locator("iframe[src*='recaptcha'][title*='challenge'], iframe[src*='hcaptcha'], iframe[title*='captcha' i]").first().waitFor({ state: "visible", timeout: 25000 }).then(() => "captcha" as const),
      ]).catch(() => "unknown" as const);
      wait.over = true;
      await page.screenshot({ path: path.join(dir, "after-submit.png"), fullPage: true });
      report.finalUrl = page.url();
      if (outcome === "captcha") {
        report.stopped = CAPTCHA_STOP;
        report.captcha = true;
      }
      else if (outcome === "unknown") report.stopped = `${BRAND.name} clicked Submit but didn't see a confirmation. Check the screenshot and your email before sending again.`;
      else report.confirmation = (await outcome.innerText().catch(() => "")).slice(0, 300);
    } catch (e) {
      const why = e instanceof Error ? e.message.split("\n")[0] : "an error";
      report.stopped = `${BRAND.name} clicked Submit, then hit an error (${why}). Check your email before sending again.`;
    }
    return report;
  } finally {
    // A close that fails must not lose a report that says Submit was clicked (#1117).
    await browser.close().catch(() => {});
  }
}

type Page = import("playwright-core").Page;

/** What the confirmation wait uses of a page, so a test can stand in for the browser. */
type ConfirmPage = Pick<Page, "evaluate" | "getByText" | "waitForTimeout">;

/** Set on the page before Submit. Gone after the click means Submit opened a new page. */
const BEFORE_SUBMIT = "__lookoutBeforeSubmit";

/**
 * Mark the page, then read the confirmation lines it already shows. Posting text beside the form can already match
 * ("Thanks for applying to Acme!"), so on this page only a line past these counts (#784).
 */
export async function beforeSubmit(page: ConfirmPage) {
  await page.evaluate((m) => void ((window as unknown as Record<string, boolean>)[m] = true), BEFORE_SUBMIT).catch(() => {});
  return confirmationTexts(page);
}

/** The matched words of each confirmation line on the page, in order, lowercase: other text in the element may change. */
async function confirmationTexts(page: ConfirmPage) {
  const all = page.getByText(CONFIRMATION);
  const n = await all.count().catch(() => 0);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const text = (await all.nth(i).innerText().catch(() => "")).replace(/\s+/g, " ");
    out.push((text.match(CONFIRMATION)?.[0] ?? text).trim().toLowerCase());
  }
  return out;
}

/**
 * The confirmation that is new since beforeSubmit, or null when none shows in time. When Submit opened a new page (the
 * mark is gone), every line there is new: Greenhouse's thank-you page has one, and waiting for a line past the posting's
 * count read a sent application as unconfirmed (#2003). Stops early once `wait.over` is set.
 */
export async function newConfirmation(page: ConfirmPage, seen: string[], wait: { over: boolean } = { over: false }, timeout = 25000, every = 250) {
  // Counted in steps, not by the clock, so a stand-in page in tests doesn't wait the full time.
  for (let waited = 0; !wait.over; waited += every) {
    // null while the page is between documents: look again.
    const samePage = await page.evaluate((m) => !!(window as unknown as Record<string, boolean>)[m], BEFORE_SUBMIT).catch(() => null);
    if (samePage !== null) {
      // Matched by text, not by count: a page that swaps the posting for its thank-you can keep the count the same.
      // The extension does the same (#1290, #2105).
      const left = new Map<string, number>();
      if (samePage) for (const t of seen) left.set(t, (left.get(t) ?? 0) + 1);
      for (const [i, t] of (await confirmationTexts(page)).entries()) {
        const k = left.get(t) ?? 0;
        if (!k) return page.getByText(CONFIRMATION).nth(i);
        left.set(t, k - 1);
      }
    }
    if (waited >= timeout) break;
    await page.waitForTimeout(every).catch(() => {});
  }
  return null;
}

/**
 * In the page: is this the "Country" picker beside a phone input? Greenhouse's phone field has its own, which is not a
 * question the employer asked (#1498, #1505). Same rule as isPhoneCountry in the extension. Runs in the browser, so it
 * uses nothing from this file.
 */
export const isPhoneCountry = (e: Element) => {
  // A hidden helper input is no neighbor: react-select puts `<input required tabindex="-1" aria-hidden="true">` between a
  // required phone's picker and the number (#2699).
  const all = Array.from(e.ownerDocument.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [role=combobox]")).filter(
    (c) => c === e || (c.getAttribute("aria-hidden") !== "true" && c.getAttribute("tabindex") !== "-1"),
  );
  const i = all.indexOf(e);
  if (i < 0) return false;
  const names: string[] = [];
  for (const c of [e, all[i - 1], all[i + 1]]) {
    const by = c?.getAttribute("aria-labelledby");
    const text = !c ? "" : ((c as HTMLInputElement).labels?.[0]?.textContent ?? (by ? c.ownerDocument.getElementById(by.split(" ")[0])?.textContent : null) ?? c.getAttribute("aria-label") ?? "");
    names.push(text.replace(/\s+/g, " ").trim().toLowerCase());
  }
  // With any mark labelIs takes: "*", Lever's "✱", "(required)" or "(optional)", as the extension reads it (#2697).
  if (!/^country\s*(?:\*|✱|\((?:required|optional)\))?$/.test(names[0])) return false;
  return [all[i - 1], all[i + 1]].some((c, k) => !!c && (c.getAttribute("type") === "tel" || /^(?:(?:mobile|cell(?:ular)?|home|primary) )?phone\b/.test(names[k + 1])));
};

/** The control whose label is the question. Of two "Country" controls, the one that isn't the phone's picker (#1505). */
async function exactControl(page: Page, prompt: string, nth = 0) {
  const exact = page.getByLabel(labelIs(prompt));
  // The second "If yes, please explain" is the second box with that label (#2084).
  if (nth) return exact.nth(nth);
  const n = /^\s*country\s*$/i.test(prompt) ? await exact.count() : 0;
  for (let i = 0; n > 1 && i < n; i++) if (!(await exact.nth(i).evaluate(isPhoneCountry).catch(() => false))) return exact.nth(i);
  return exact.first();
}

/**
 * Greenhouse's phone input carries its own required "Country" picker that isn't one of the API questions (#167).
 * Pick the country the phone number dials from, United States without a code (#1794). Returns null when the page has no such picker. With a "Country" question on the form too, only
 * the picker beside the phone, and only if the question went to another control (#1505).
 */
async function phoneCountry(page: Page, country: FillStep[], want: string): Promise<{ ok: boolean; how: string } | null> {
  const boxes = page.getByRole("combobox", { name: /^country\s*(?:\*|✱|\((?:required|optional)\))?$/i });
  let box = boxes.first();
  if (country.length) {
    const n = await boxes.count();
    let i = 0;
    while (i < n && !(await boxes.nth(i).evaluate(isPhoneCountry).catch(() => false))) i++;
    if (i >= n) return null;
    box = boxes.nth(i);
    for (const s of country) {
      const exact = await exactControl(page, s.prompt);
      const field = (await exact.count()) ? exact : page.getByLabel(labelHas(s.prompt)).first();
      if ((await field.count()) && (await field.evaluate(isPhoneCountry).catch(() => false))) return null;
    }
  }
  if (!(await box.count())) return null;
  try {
    await box.click();
    await box.fill(want).catch(() => {});
    const opt = page.getByRole("option", { name: countryOption(want) }).first();
    if (!(await opt.isVisible().catch(() => false))) return { ok: false, how: `${want} not in the list` };
    await opt.click();
    return { ok: true, how: `picked ${want}` };
  } catch (e) {
    return { ok: false, how: e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "error" };
  }
}

/**
 * A label that is this text, any case, with or without a marker: "*", Lever's "✱", "(required)" (#1150) or "(optional)"
 * (#1253).
 */
const pattern = (text: string) => text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
export const labelIs = (text: string) => new RegExp(`^\\s*${pattern(text)}\\s*(\\*|✱|\\((required|optional)\\))?\\s*$`, "i");
/**
 * The mark a question may carry between itself and an option in one label ("Can you work onsite? (optional) No"): "*",
 * Lever's "✱", "(required)" (#1160) or "(optional)" (#1769), as labelIs takes.
 */
const OPTION_MARK = "(?:\\*|✱|\\((?:required|optional)\\))?";
/** A label that holds this text as whole words: "City" is in "Current City", not in "Ethnicity" (#1253). */
export const labelHas = (text: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${pattern(text)}(?![\\p{L}\\p{N}])`, "iu");

/**
 * Why an answer can't go in a field with a maxlength, or null. Chromium's fill stops at the limit, so the answer went
 * out cut off while the step said typed. The person shortens it instead, as in the extension (#1421, #1508).
 */
async function overMax(field: ReturnType<Page["getByLabel"]>, text: string) {
  const max = await field.evaluate((e) => (e as HTMLInputElement).maxLength).catch(() => -1);
  return typeof max === "number" && max > 0 && text.length > max ? `answer is ${text.length} characters, the field takes ${max}` : null;
}

/** Text for a one-line box: each run of line breaks, with the spaces around it, is one space, as in the extension (#2500). */
export const oneLine = (t: string) => (/[\r\n]/.test(t) ? t.replace(/[^\S\r\n]*[\r\n]+\s*/g, " ").trim() : t);

/** The text box labeled with a cover letter prompt, or null: a textarea or a plain text input, never an upload. */
async function letterBox(page: Page, prompt: string) {
  const exact = page.getByLabel(labelIs(prompt)).first();
  const field = (await exact.count()) ? exact : page.getByLabel(labelHas(prompt)).first();
  if (!(await field.count())) return null;
  const tag = await field.evaluate((e) => `${e.tagName.toLowerCase()}:${e.getAttribute("type") ?? ""}`);
  return /^textarea:|^input:(text)?$/.test(tag) ? field : null;
}

/**
 * One line of a custom dropdown's answer: open, type, click the exact option. With the options known, the one the
 * line means: "Yes, I am authorized" is "Yes" (#700). Also says whether the dropdown keeps several choices (#1126).
 */
async function pickLine(page: Page, field: ReturnType<Page["getByLabel"]>, line: string, options?: string[]) {
  const i = options?.length ? pickOne(line, options) : -1;
  // A list that loads as you type finds "United States", not "USA" (#2032).
  const want = i >= 0 ? options![i] : (placeName(line) ?? line);
  await field.click();
  const multi =
    (await field.evaluate((e) => e.getAttribute("aria-multiselectable") === "true" || !!e.closest?.("[aria-multiselectable=true], [class*=--is-multi]")).catch(() => false)) ||
    (await page.locator("[role=listbox][aria-multiselectable=true]").count()) > 0;
  await field.fill(want).catch(() => {});
  // Options that load after typing (Greenhouse Location or School) need a moment. No option, no fill: Enter on an
  // empty menu left the field blank while the step said "picked", and Submit went out to a rejection (#1073).
  const opt = page.getByRole("option", { name: want, exact: true }).first();
  const shown = await opt.waitFor({ state: "visible", timeout: 2000 }).then(() => true, () => false);
  if (!shown) {
    await field.press("Escape").catch(() => {});
    return { ok: false, how: `option did not show: ${want.slice(0, 60)}`, multi };
  }
  await opt.click();
  return { ok: true, how: "picked option", multi };
}

/** Find the control for one question by its label and put the approved answer in. */
// Same words as OTHER_DOC in scan.ts (#1937); the extension's fileInputFor has the same check (#2116).
const OTHER_DOC = /portfolio|(?:work|writing) samples?|transcripts?|references?/i;
const namesOtherDoc = (t: string) => OTHER_DOC.test(t) && !/cover\s*letter/i.test(t);

/** In the page: an upload's labels, then its boxes a few levels up while they hold no other upload (#2116). */
function uploadText(e: Element): string {
  const input = e as HTMLInputElement;
  const parts = [...(input.labels ?? [])].map((l) => l.textContent ?? "");
  parts.push(input.getAttribute("aria-label") ?? "");
  let n = input.parentElement;
  for (let i = 0; n && i < 3 && n.querySelectorAll("input[type=file]").length === 1; i++, n = n.parentElement) parts.push(n.textContent ?? "");
  return parts.join(" ");
}

async function fillOne(page: Page, s: FillStep): Promise<{ ok: boolean; how: string }> {
  try {
    if (s.kind === "file") {
      const box = page.locator(":is(div,fieldset,section,li)").filter({ hasText: s.prompt }).filter({ has: page.locator("input[type=file]") }).last();
      const letter = s.itemKind === "cover_letter";
      // With no box of its own, a cover letter takes the second upload, never the first: that one is the resume's,
      // and the letter replaced it (#860). The extension's fileInputFor does the same.
      // A cover letter text inside a shared ancestor must not steal the resume's input (#913).
      const hasBox = await box.count();
      // A cover letter prompt matched inside a shared ancestor must not steal the resume input (#913).
      // When the matched box also holds other controls (input, textarea, select) or another file input,
      // it is not the cover letter's own box. Fall through to the index-based fallback.
      const alone = !letter || !hasBox || (await box.locator("input[type=file]").count()) <= 1 && (await box.locator("input:not([type=file]):not([type=hidden]),textarea,select").count()) === 0;
      // Unlabeled, only the resume takes the first upload; a writing sample or portfolio there replaced it (#1030).
      const fallback = letter ? 1 : s.itemKind === "resume" ? 0 : -1;
      const own = hasBox && alone;
      // A cover letter asked for as text, not a file: type it into the box labeled with the prompt (#860). Its own text
      // box beats an unlabeled upload, which may be a Portfolio or Transcript (#1635).
      const typeLetter = async () => {
        const text = letter && s.content.trim() ? await letterBox(page, s.prompt) : null;
        if (!text) return null;
        // A one-line box drops line breaks and runs the words together (#2500).
        const content = (await text.evaluate((e) => e.tagName === "INPUT")) ? oneLine(s.content) : s.content;
        const long = await overMax(text, content);
        if (long) return { ok: false, how: long };
        await text.fill(content);
        return { ok: true, how: "typed the letter" };
      };
      if (!own) {
        const typed = await typeLetter();
        if (typed) return typed;
      }
      let found = own ? box.locator("input[type=file]").first() : fallback >= 0 ? page.locator("input[type=file]").nth(fallback) : null;
      // The letter's second upload must not be one that names another document: "Transcript" or "Portfolio" (#2116).
      if (found && !own && letter && (await found.count()) && namesOtherDoc(await found.evaluate(uploadText))) found = null;
      // An upload this fill already put a file in is taken: a combined "Resume/Cover Letter" box would get the letter
      // over the resume (#1633). The extension's fileInputFor does the same.
      const input = found && (await found.count()) && !(await found.evaluate((e) => e.hasAttribute("data-lookout-filled"))) ? found : null;
      if (!input) return (own && (await typeLetter())) || { ok: false, how: "upload field not found" };
      if (!s.file) return { ok: false, how: "no file" };
      await input.setInputFiles(s.file);
      await input.evaluate((e) => e.setAttribute("data-lookout-filled", ""));
      return { ok: true, how: "uploaded .docx" };
    }
    // The label that is the question first, then any label holding it: "Website" is not the earlier "Portfolio Website" (#698).
    const exact = await exactControl(page, s.prompt, s.nth);
    // "Select any that apply" (#165) and one-of radio questions (#694) are a group of boxes under one legend, with no single labeled control.
    const boxes = page.locator("input[type=checkbox], input[type=radio]");
    // The group named by the question itself first: "Do you require sponsorship?" is not the later group
    // "Do you require sponsorship? (now or in the future)", which also contains its text (#720).
    const named = page.getByRole("group", { name: labelIs(s.prompt) }).or(page.getByRole("radiogroup", { name: labelIs(s.prompt) })).filter({ has: boxes }).last();
    // A choice whose group is named by the question beats a box whose label only holds it: "How did you hear about us?"
    // is not "If other, how did you hear about us?" (#952).
    const hasExact = (await exact.count()) > 0;
    const groupFirst = !hasExact && s.kind === "choice" && (await named.count()) > 0;
    const field = hasExact ? exact : page.getByLabel(labelHas(s.prompt)).nth(s.nth ?? 0);
    const tag = !groupFirst && (await field.count()) ? await field.evaluate((e) => `${e.tagName.toLowerCase()}:${e.getAttribute("type") ?? ""}:${e.getAttribute("role") ?? ""}`) : "";
    // A [role=radiogroup] named by aria-labelledby is the labeled control itself.
    const labeledGroup = /:(radio)?group$/.test(tag);
    if (!tag || labeledGroup) {
      const group = labeledGroup
        ? field
        : (await named.count())
          ? named
          : page.locator("fieldset, [role=group], [role=radiogroup]").filter({ hasText: s.prompt.slice(0, 60) }).filter({ has: boxes }).last();
      if (s.kind !== "choice" || !(await group.count())) return { ok: false, how: "field not found" };
      // Radios take one answer: the first line pickOne lands on, so the other-words rules count as on a select (#2727).
      const radio = (await group.locator("input[type=radio]").count()) > 0;
      const picks = radio ? pickRadio(s.content, s.options) : pickOptions(s.content, s.options);
      if (!picks.length) return { ok: false, how: "answer matches no option" };
      for (const label of picks) {
        const box = group.getByLabel(label, { exact: true }).first();
        if (!(await box.count())) return { ok: false, how: `option not found: ${label.slice(0, 60)}` };
        await box.check();
      }
      return { ok: true, how: `checked ${picks.length}` };
    }
    if (tag.startsWith("input:radio:")) {
      // A radio labeled with the question and its option ("Can you work onsite? No"): check the one the answer means.
      // Clicking the radio the label search landed on put "Yes" on a "No" answer (#720).
      // A mark between question and option may be "*", Lever's "✱", "(required)" (#1160) or "(optional)" (#1769).
      const i = s.options?.length ? pickOne(s.content, s.options) : -1;
      if (i < 0) return { ok: false, how: "answer matches no option" };
      const radio = page.getByRole("radio", { name: new RegExp(`^\\s*${pattern(s.prompt)}\\s*${OPTION_MARK}\\s+${pattern(s.options![i])}\\s*$`, "i") }).first();
      if (!(await radio.count())) return { ok: false, how: `option not found: ${s.options![i].slice(0, 60)}` };
      await radio.check();
      return { ok: true, how: "checked 1" };
    }
    if (tag.startsWith("select")) {
      // The option the answer means, not only its exact text: "Yes, I am authorized" is the "Yes" option (#695).
      const labels = (await field.locator("option").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
      // Several lines are several choices, as for custom dropdowns (#1126, #1132): every line on a <select multiple>,
      // else the first and the rest reported not filled. Same as the extension.
      const lines = s.content.split(/\n+/).map((t) => t.trim()).filter(Boolean);
      if (lines.length > 1) {
        const picks = lines.map((l) => pickOne(l, labels));
        if ((await field.evaluate((e) => String(e.getAttribute("multiple") !== null))) !== "true") {
          if (picks[0] < 0) return { ok: false, how: "option not in the list" };
          await field.selectOption({ label: labels[picks[0]] });
          return { ok: false, how: `one choice only, not filled: ${lines.slice(1).join(", ").slice(0, 60)}` };
        }
        const miss = lines.find((_, n) => picks[n] < 0);
        if (miss) return { ok: false, how: `option not in the list: ${miss.slice(0, 60)}` };
        const chosen = [...new Set(picks)];
        await field.selectOption(chosen.map((n) => ({ label: labels[n] })));
        return { ok: true, how: `selected ${chosen.length}` };
      }
      const i = pickOne(s.content, labels);
      if (i < 0) return { ok: false, how: "option not in the list" };
      await field.selectOption({ label: labels[i] });
      return { ok: true, how: "selected" };
    }
    if (tag.includes(":checkbox:")) {
      // One box per option, each labeled with the question and its option ("Are you 18 or older? Yes"): check the boxes
      // the answer means. Checking the box the label search landed on put "Yes" on the "No" box (#1209), as #720 did for radios.
      if (!hasExact && s.options?.length) {
        const optionBox = (o: string) => page.getByRole("checkbox", { name: new RegExp(`^\\s*${pattern(s.prompt)}\\s*${OPTION_MARK}\\s+${pattern(o)}\\s*$`, "i") }).first();
        let own = 0;
        for (const o of s.options) own += await optionBox(o).count();
        if (own) {
          const picks = pickOptions(s.content, s.options);
          if (!picks.length) return { ok: false, how: "answer matches no option" };
          for (const label of picks) {
            const box = optionBox(label);
            if (!(await box.count())) return { ok: false, how: `option not found: ${label.slice(0, 60)}` };
            await box.check();
          }
          return { ok: true, how: `checked ${picks.length}` };
        }
      }
      // A box whose label only holds the question is a text answer's field only if the answer is a yes or a no (#1112).
      if (!hasExact && s.kind !== "choice" && !answersBox(s.content)) return { ok: false, how: "field not found" };
      // A required box the answer doesn't tick is reported missing, not filled (#669).
      if (!checksBox(s.content)) {
        if (s.required) return { ok: false, how: "answer is not a yes" };
        // A box the site ticked ahead ("Send me job alerts") goes out the way they answered (#788).
        await field.uncheck();
        return { ok: true, how: "left unchecked" };
      }
      await field.check();
      return { ok: true, how: "checked" };
    }
    if (tag.includes("combobox") || s.kind === "choice") {
      // Custom dropdowns (react-select on Greenhouse, Ashby's own): open, type, pick the exact option.
      // Several lines are several choices (#1126): each one on a multi-select, else the first and the rest reported
      // not filled. Same as the extension.
      const lines = s.content.split(/\n+/).map((t) => t.trim()).filter(Boolean);
      if (lines.length < 2) {
        const r = await pickLine(page, field, s.content, s.options);
        return { ok: r.ok, how: r.how };
      }
      for (const [n, line] of lines.entries()) {
        const r = await pickLine(page, field, line, s.options);
        if (!r.ok) return { ok: false, how: r.how };
        if (n === 0 && !r.multi) return { ok: false, how: `one choice only, not filled: ${lines.slice(1).join(", ").slice(0, 60)}` };
      }
      return { ok: true, how: `picked ${lines.length} options` };
    }
    // A number field takes only a number: Playwright throws on "$165,000", so fill its first number (#1140).
    // A slider takes the same number: Playwright throws on "7 years", and on a number the slider can't hold (#2499).
    if (/^input:(number|range):/i.test(tag)) {
      const n = numberIn(s.content, s.prompt);
      if (!n) return { ok: false, how: "number field, answer has no number" };
      await field.fill(n);
      return { ok: true, how: "typed" };
    }
    // A date field takes only yyyy-mm-dd: Playwright throws "Malformed value" on "12/01/2026" (#1242).
    // A month or date-time picker takes the same date cut or padded to its format: "2025-05", "2027-01-15T00:00" (#2498).
    const dateType = /^input:(date|month|datetime-local):/i.exec(tag)?.[1].toLowerCase();
    if (dateType) {
      const d = dateAnswer(s.content);
      if (!d) return { ok: false, how: "date field, answer is not a date" };
      await field.fill(dateType === "month" ? d.slice(0, 7) : dateType === "datetime-local" ? `${d}T00:00` : d);
      return { ok: true, how: "typed" };
    }
    // A one-line box drops line breaks and runs the words together: "Boston\nRemote" went in as "BostonRemote" (#2500).
    const content = tag.startsWith("input:") ? oneLine(s.content) : s.content;
    const long = await overMax(field, content);
    if (long) return { ok: false, how: long };
    await field.fill(content);
    return { ok: true, how: "typed" };
  } catch (e) {
    return { ok: false, how: e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "error" };
  }
}

/**
 * The answer's first number for a number field. A k or M right after it counts: "$165k" is 165000, not 165 (#1168). In a
 * range the second end's k or M covers a bare first end below 1,000: "$120-150k" is 120000 (#1254). So do "$120 K",
 * "165 thousand" and "1.2 million"; a lone lowercase m after a space ("5 m") is left alone, as months or minutes (#1585).
 * The second end may start with any currency mark or code: "£60 - £70k" is 60000, as "$60 - $70k" is (#1771).
 * "And" joins the ends like "to": "Between 150 and 170k" is 150000 (#1851). "1,2 Mio", "1.2 mil" and "25 lakh" are
 * 1200000, 1200000 and 2500000 (#1863). "Mid 170s" is 175000 (#2090).
 */
// Money in the answer: a sign, an ISO code or a written currency.
const CURRENCY = /[$€£¥₹]|\b(?:EUR|CHF|GBP|USD|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN|ZAR|INR|JPY|SGD|HKD)\b|\b(?:euros?|francs?|pounds?|dollars?|kr|zł|Kč)(?![\p{L}])/iu;
// "3.857" is thousands only beside money, or written as only thousands are: "90.000", "1.250.000", "5.000,00", "5.000,-".
const dotThousands = (n: string, money: boolean) => money || n.includes(",") || n.split(".").length > 2 || n.split(".")[0].length > 1;
const DOT_THOUSANDS = /(?<![\d.,])\d{1,3}(?:\.\d{3})+(?:,\d{1,2}|,-{1,2})?(?![\d.,]|\s?[kKmM]\b)/g;
// A space, no-break space, narrow no-break space or apostrophe between groups of three is thousands too: "150 000 €" and
// "CHF 150'000" are 150000, not 150 (#1752). The curly apostrophe a phone or Word types counts the same ("CHF 150’000"),
// and ",-" after the number is no cents, as German and Swiss prices write it ("€ 90.000,-") (#1773).
const SPACE_THOUSANDS = /(?<![\d.,'\u2019])\d{1,3}(?:[ \u00a0\u202f'\u2019]\d{3})+(?:,\d{1,2}|,-{1,2})?(?![\d.,'\u2019])/g;

// Millions written "1,2 Mio", "1.2 mil", "1.2 mn" or "$1.2MM", and India's lakh (100,000) and crore (10 million): "25 lakh",
// "30L", "18 LPA", "1.5 crore". Each end of a range is scaled: "25-30 lakh" is 2500000 (#1863). A comma before one or two
// digits is the decimal mark there, as "1,2 Mio" is written in German.
const BIG_UNIT = /(?<![\d.,])(?:(\d+(?:[.,]\d{1,2})?)(\s*(?:-|–|—|to|and)\s*))?(\d+(?:[.,]\d{1,2})?)\s?(mio|mil|mn|MM|lakhs?|lacs?|L|LPA|crores?|cr)\.?(?![a-z])/gi;
const BIG_SCALE = (u: string) => (/^(?:l|lakhs?|lacs?|lpa)$/i.test(u) ? 1e5 : /^(?:crores?|cr)$/i.test(u) ? 1e7 : 1e6);
const bigUnits = (t: string) =>
  t.replace(BIG_UNIT, (all, a: string | undefined, sep: string | undefined, b: string, u: string) => {
    // "L" and "MM" only as written, so "5 l" and "5 mm" stay as they are.
    if ((u.toLowerCase() === "l" && u !== "L") || (u.toLowerCase() === "mm" && u !== "MM")) return all;
    const k = BIG_SCALE(u);
    const n = (x: string) => String(Math.round(Number(x.replace(",", ".")) * k));
    return a ? `${n(a)}${sep}${n(b)}` : n(b);
  });

// Pay said by its decade (#2090): "Low 200s" and "$200s" are 200000, "Mid 170s" 175000, "High 150s" 158000. A number in
// the hundreds, or two digits after a $; "late 20s" (an age) and "1990s" are left alone.
const DECADE = /(?:\b(low(?:er)?|mid(?:dle)?|high(?:er)?|upper)[\s-]+(?:the\s+)?)?(\$\s?)?(?<![\d.,])(\d{2,3})['’]?s\b/gi;
const decades = (t: string) =>
  t.replace(DECADE, (all, part: string | undefined, dollar: string | undefined, n: string) => {
    if (!dollar && n.length < 3) return all;
    const p = (part ?? "").toLowerCase();
    return String(+n * 1000 + (p.startsWith("mid") ? 5000 : /^(?:high|upper)/.test(p) ? 8000 : 0));
  });

const DECIMAL_COMMA = /(?<![\d.,])(\d+),(\d{1,2})(?![\d.,])/g;

// Zero to ninety-nine written out are digits: "Eight years" is 8 and "twenty-five" 25, so a number field isn't left blank
// (#2266). Not before hundred, thousand, million or grand: "one hundred fifty thousand" never reads as 1.
const UNIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TEN_WORDS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMBER_WORD = new RegExp(
  String.raw`\b(?:(${TEN_WORDS.join("|")})(?:[\s-](${UNIT_WORDS.slice(1, 10).join("|")}))?|(${UNIT_WORDS.join("|")}))\b(?![\s-]+(?:hundred|thousand|million|billion|grand)\b)`,
  "gi",
);
const numberWords = (t: string) =>
  t.replace(NUMBER_WORD, (_, tens: string | undefined, unit: string | undefined, alone: string | undefined) =>
    String(tens ? (TEN_WORDS.indexOf(tens.toLowerCase()) + 2) * 10 + (unit ? UNIT_WORDS.indexOf(unit.toLowerCase()) : 0) : UNIT_WORDS.indexOf(alone!.toLowerCase())),
  );

// Halves, dozens and decades (#2270): "Two and a half years" is 2.5, not 2; "half a year" 0.5, "2½" 2.5, "8 1/2" 8.5 (#2716); "a dozen" 12, "half a
// dozen" 6; "a decade" 10 and "two decades" 20. "Dozens of" and "decades of" name no number and stay. Runs after the number
// words, so "two" is already 2; "half a million" becomes "0.5 million", which the unit reads as 500000.
const halves = (t: string) =>
  t
    .replace(/\bhalf an? dozen\b/gi, "6")
    .replace(/\b(?:an?|1) dozen\b/gi, "12")
    .replace(/\b(?:an?|1) decade\b/gi, "10")
    .replace(/(?<![\d.,])(\d{1,2}) decades\b/gi, (_, n: string) => String(+n * 10))
    .replace(/(?<![\d.,])(\d+)(?:\s+and\s+an?\s+half\b|\s?½)/gi, "$1.5")
    .replace(/(?<![\d.,])½/g, "0.5")
    .replace(/(?<![\d.,/])(\d+)(?:\s+|-)1\/2(?![\d/])/g, "$1.5")
    .replace(/(?<![\w.,/])1\/2(?![\d/])(?=\s+[a-z])/gi, "0.5")
    .replace(/\b(?:one[\s-])?half (?:an?|of an?) (?=[a-z])/gi, "0.5 ");

export const numberAnswer = (t: string) => {
  t = decades(bigUnits(halves(numberWords(t))));
  // Dots grouped in threes are thousands, as written in much of Europe: "€90.000" is 90000 and "90.000,00 €" too, not 90
  // (#1747). "3.5", "$95.50" and "$2.300K" keep their decimal point.
  // A lone "3.857" with one digit before it and no money in the text is a decimal, as a GPA is written (#2554).
  const money = CURRENCY.test(t);
  t = t.replace(DOT_THOUSANDS, (n) => (dotThousands(n, money) ? n.split(",")[0].replace(/\./g, "") : n));
  t = t.replace(SPACE_THOUSANDS, (n) => n.split(",")[0].replace(/[ \u00a0\u202f'\u2019]/g, ""));
  // A lone comma before one or two digits is a decimal point: "7,5" is 7.5 and "$85,50" is 85.50, not 75 or 8550 (#2118).
  t = t.replace(DECIMAL_COMMA, "$1.$2");
  const m = t.match(/(\d[\d,]*(?:\.\d+)?)((?:\s?(?:[kK]|[tT]housand|[mM]illion)|[mM]|\sM)\b)?(?:\s*(?:-|–|—|to|To|TO|and|And|AND)\s*(?:[$€£¥₹]|[A-Z]{3}\s?)?(\d[\d,]*(?:\.\d+)?)((?:\s?(?:[kK]|[tT]housand|[mM]illion)|[mM]|\sM)\b)?)?/);
  if (!m) return "";
  const n = m[1].replace(/,/g, "");
  const unit = m[2] ?? (Number(n) < 1000 ? m[4] : undefined);
  if (unit) return String(Math.round(Number(n) * (unit.trim()[0].toLowerCase() === "m" ? 1e6 : 1e3)));
  // A range's second end written out covers a bare first end, as its k does: "$120-150,000" is 120000, not 120 (#2131).
  // Only when the thousands land within the range's top half: "5 - 10 years" and "2 to 3" stay as they are.
  const top = m[3] ? Number(m[3].replace(/,/g, "")) : 0;
  return Number(n) < 1000 && top >= 1000 && Number(n) * 1000 <= top && Number(n) * 2000 >= top ? String(Number(n) * 1000) : n;
};

const CALENDAR_YEAR =
  /\b(?:what|which) year\b|\byear (?:of (?:birth|graduation|completion)|you (?:graduated|were born|finished|completed|started))\b|\b(?:graduation|grad|birth|completion|start|starting|degree|class) year\b/i;

/**
 * The number for a number field, in the unit its question asks (#2311): "How many years of experience?" answered "18 months"
 * is 1.5, not 18, and a months question answered "2 years" is 24. Only durations: a rate ("per month", "a year", "/yr") or
 * money is left as numberAnswer reads it. The extension does the same.
 */
export function numberIn(t: string, prompt: string, now = new Date()) {
  // "A year", "about a year" and "a year and a half" name a number with no digit: 1 and 1.5. "Less than a year" names none,
  // and "a year" after money is a rate, which numberAnswer has already read (#2314).
  // "Less than 1 year" and "Under one month" name no count either, like "Less than a year" (#2335).
  if (UNDER_ONE.test(String(t || ""))) return "";
  // No notice is 0 (#2718): "Immediately", "ASAP" or "No notice" on "Notice period (days)" filled nothing, though a date field
  // reads them as today. Only a notice or start question, and only when that is the whole answer.
  if (NOTICE_ASK.test(prompt) && NO_NOTICE.test(String(t || ""))) return "0";
  if (!numberAnswer(t)) t = String(t || "").replace(A_YEAR, (_, u: string, half: string | undefined) => `${half ? "1.5" : "1"} ${u}`);
  const n = numberAnswer(t);
  const unitOf = (s: string) => {
    const m = String(s || "").match(/(?<!\b(?:per|a|an|each|every)\s+|\/\s*)\b(years?|yrs?|months?|mos?|weeks?|wks?|days?)\b/i);
    return m ? m[1][0].toLowerCase() : null;
  };
  // A question that asks for a calendar year ("Graduation year", "What year did you graduate?", "Year of birth") wants the
  // year itself, not a count in years, so a lone 2027 is the answer (#2427).
  const asked = CALENDAR_YEAR.test(prompt) ? null : unitOf(prompt), given = unitOf(t);
  const perYear: Record<string, number> = { y: 1, m: 12, w: 52, d: 365 };
  // A calendar year is not a count (#2315): "Since 2016" for a years question is the time from then to today, 10 in 2026,
  // and a lone year with no unit leaves the field blank instead of filling 2016. "10 years (since 2016)" keeps its 10.
  // A closed range is end minus start (#2319): "From 2016 to 2020" is 4 and "Started in 2016, left in 2019" 3, not 10.
  // A calendar year beside another count ("Since 2016, with a 2 year break") is no count either, so the field stays blank.
  if (asked && n && !/[$€£¥₹]/.test(t)) {
    const since = given ? null : t.match(SINCE);
    const until = since ? t.slice(since.index! + since[0].length).match(UNTIL) : null;
    const month = (m?: string) => (m ? MONTHS.indexOf(m.slice(0, 3).toLowerCase()) : -1);
    const from = month(since?.[1]), to = until ? month(until[1]) : now.getMonth();
    const years = since ? (until ? +until[2] : now.getFullYear()) - +since[2] + (from >= 0 && to >= 0 ? (to - from) / 12 : 0) : -1;
    if (years >= 0 && years < 80) return String(Math.round(years * perYear[asked] * 10) / 10);
    if (/^(?:19|20)\d\d$/.test(n) && !COUNT_FIRST.test(t)) return "";
  }
  if (!n || !given || /[$€£¥₹]/.test(t) || Number(n) >= 1000) return n;
  // Months after the years count: "8 years and 6 months" is 8.5, not 8 (#2314).
  const ym = given === "y" ? t.match(YEARS_MONTHS) : null;
  const months = ym && Number(numberAnswer(ym[1])) === Number(n) ? numberAnswer(ym[2]) : "";
  const to = asked ?? given;
  if (to === given && !months) return n;
  const total = Number(n) + Number(months || 0) / 12;
  // Days are whole and a week is 7 of them (#2390): "3 weeks" is 21 and "1 month" 30, not 21.1 and 30.4.
  if (to === "d") return String(Math.round(total * DAYS_PER[given]));
  return String(Math.round((total / perYear[given]) * perYear[to] * 10) / 10);
}
const DAYS_PER: Record<string, number> = { y: 365, m: 365 / 12, w: 7, d: 1 };
const NOTICE_ASK = /\bnotice\b|\bhow soon\b|\bwhen (?:can|could) you (?:start|join|begin)\b/i;
const NO_NOTICE =
  /^\W*(?:immediate(?:ly)?(?: available| start)?|asap|a\.s\.a\.p\.?|as soon as possible|right away|now|none|zero|no notice(?: period| required| needed)?|available (?:immediately|now|right away)|(?:i )?(?:can )?start (?:immediately|now|right away))\W*$/i;
const UNDER_ONE = /^\W*(?:less than|under|fewer than|below)\s+(?:1|one|an?)\s+(?:years?|yrs?|months?|mos?|weeks?|wks?)\b/i;
const A_YEAR = /(?<!\b(?:less|fewer|under|than|per|each|every)\s+)\ban? (year|month|week)( and an? half)?\b/i;
const YEARS_MONTHS = /^(.*?(?:years?|yrs?))\b[\s,]*(?:and\s+)?([^\s,]+(?:[\s-][a-z]+)?)\s*(?:months?|mos?)\b/i;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?`;
const SINCE = new RegExp(String.raw`\b(?:since|from|start(?:ed|ing)(?: in)?|began(?: in)?|beginning(?: in)?)\s+(?:${MON}\s+)?((?:19|20)\d\d)\b`, "i");
const UNTIL = new RegExp(String.raw`(?:^\s*[-–—]\s*|\b(?:to|until|till|through|thru|left(?: in)?|end(?:ed|ing)?(?: in)?|stopped(?: in)?)\s+)(?:${MON}\s+)?((?:19|20)\d\d)\b`, "i");
const COUNT_FIRST = /^\D*\d+\s*(?:years?|yrs?|months?|mos?|weeks?|wks?)\b/i;
const MONTH_WORD = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;

/**
 * The answer as yyyy-mm-dd for a date field: "12/01/2026" (month first, as US forms ask), "December 1, 2026" and
 * "1 Dec 2026" all read as "2026-12-01", as do "2026/12/01" and "12/01/26" (#1295). A time from now, "ASAP" or "Two weeks
 * after an offer", counts from today, and a day past the month's end is its last day: the field is never left blank when the
 * answer names a time (#2021). "" only when it names none ("Open to discuss"). The extension does the same (#1242).
 */
export const dateAnswer = (t: string) => {
  // A day past the month's end is the month's last day: "2026-02-30" is 2026-02-28, not a blank field (#2021). No month 13.
  const iso = (y: number, m: number, d: number) =>
    m >= 1 && m <= 12 && d >= 1 && d <= 31
      ? `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, "0")}`
      : "";
  const mon = (w: string) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  // Year first with - or / ("2026/12/01"), and month first with a two-digit year ("12/15/26" is 2026) (#1295).
  // Dots too, and dots with the day first, the way dotted dates are written ("2026.12.01", "01.12.2026") (#1774).
  // A time may follow: "2026-12-01T09:00:00Z" is 2026-12-01 (#1862).
  let m = t.match(/\b(\d{4})([/.-])(\d{1,2})\2(\d{1,2})(?!\d)/);
  if (m) return iso(+m[1], +m[3], +m[4]);
  m = t.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  // Month first, unless the first number can't be a month: "15/01/2027" is January 15, as UK and EU forms ask (#1862).
  m = t.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/);
  if (m) {
    const dayFirst = +m[1] > 12 && +m[2] <= 12;
    return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], dayFirst ? +m[2] : +m[1], dayFirst ? +m[1] : +m[2]);
  }
  m = t.match(new RegExp(String.raw`\b${MON}\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, "i"));
  if (m) return iso(+m[3], mon(m[1]), +m[2]);
  // "1-Dec-2026" and "1st of December 2026" too (#1774).
  m = t.match(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+|\s+|-)${MON}(?:,?\s+|-)(\d{4})\b`, "i"));
  if (m) return iso(+m[3], mon(m[2]), +m[1]);
  // Part of a month: "Early January" is the 1st, "Mid-January" the 15th, "End of January 2027" its last day. With no year,
  // the next time it comes; this month's start that has passed is today (#2031).
  // A week of a month: "Second week of January" is the 8th, the third the 15th, the last the 25th, which every month's last
  // week holds. Not the 1st, a week or more before the person said (#2433).
  m = t.match(new RegExp(String.raw`\b${WEEK_PART}\s+week\s+(?:of|in)\s+${NO_YEAR_MONTH}(?![a-z])(?:,?\s+(\d{4})\b)?`, "i"));
  if (m) return m[3] ? iso(+m[3], mon(m[2]), weekDay(m[1])) : soonest(iso, mon(m[2]), weekDay(m[1]));
  m = t.match(new RegExp(String.raw`\b${MONTH_PART}[\s-]+(?:the\s+)?${NO_YEAR_MONTH}(?![a-z])(?:,?\s+(\d{4})\b)?`, "i"));
  if (m) return m[3] ? iso(+m[3], mon(m[2]), partDay(m[1])) : soonest(iso, mon(m[2]), partDay(m[1]));
  // A month and year with no day, "January 2027", "Jan. 2027", "01/2027" or "2027-01", is the first of that month (#1801).
  // Whole month names only, so "market 2026" is no date. A dash may join them: "Dec-2026" (#1862).
  m = t.match(new RegExp(String.raw`\b${MONTH_WORD}(?:,?\s+|-)(\d{4})\b`, "i"));
  if (m) return iso(+m[2], mon(m[1]), 1);
  m = t.match(/\b(\d{1,2})\/(\d{4})\b/);
  if (m) return iso(+m[2], +m[1], 1);
  m = t.match(/\b(\d{4})-(\d{1,2})\b(?![-/.]?\d)/);
  if (m) return iso(+m[1], +m[2], 1);
  // A day and month with no year, "Dec 1", "December 1st", "1 December" or "the 1st of December", is the next time that day
  // comes, today included (#1850). "May" followed by a word is the verb: "I may 2 weeks" is no date.
  m = t.match(new RegExp(String.raw`\b${NO_YEAR_MONTH}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?![:.]?\d)(?!\s*(?:days?|weeks?|wks?|months?|years?)\b)`, "i"));
  if (m) return nextDay(iso, mon(m[1]), +m[2]);
  m = t.match(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+|\s+|-)${NO_YEAR_MONTH}(?![a-z])`, "i"));
  if (m) return nextDay(iso, mon(m[2]), +m[1]);
  // A month and day with no year, "12/1" or "1/15", is the next time that day comes, month first as US forms ask, day first
  // when the first number can't be a month. "1/2 a month" and "24/7" are no date (#2031).
  m = t.match(/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/])(?!\s*(?:a\s+)?(?:days?|weeks?|wks?|months?|mos?|years?|yrs?|hours?|hrs?)\b)/i);
  if (m && `${+m[1]}/${+m[2]}` !== "24/7") {
    const dayFirst = +m[1] > 12 && +m[2] <= 12;
    const d = nextDay(iso, dayFirst ? +m[2] : +m[1], dayFirst ? +m[1] : +m[2]);
    if (d) return d;
  }
  return fromNow(iso, t);
};

const MONTH_PART = String.raw`(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of)`;
/** The day a part of a month names: early is the 1st, mid the 15th, late or end the last (iso caps 31 at the month's end). */
const partDay = (part: string) => (/^(?:early|beginning|start)/i.test(part) ? 1 : /^mid/i.test(part) ? 15 : 31);
const WEEK_PART = String.raw`(first|1st|second|2nd|third|3rd|fourth|4th|last|final)`;
/** The first day of a month's week: the first is the 1st, the second the 8th, the last the 25th. */
const weekDay = (w: string) => {
  const n = ["first", "second", "third", "fourth"].findIndex((x, i) => new RegExp(`^(?:${x}|${i + 1}(?:st|nd|rd|th))$`, "i").test(w));
  return n >= 0 ? 1 + 7 * n : 25;
};
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const COUNT_WORDS = ["a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT = String.raw`(\d{1,2}|(?:a\s+)?couple(?:\s+of)?|next|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;

/**
 * A start date given as a time from now: "ASAP", "Immediately" or "Today" is today, "Tomorrow" tomorrow, and "2 weeks",
 * "Two weeks after an offer", "two-week notice", "2-3 weeks" (the first end) or "1 month notice" that long from today (#2021). Years and
 * experience are not start dates: "5 years in marketing" is no date.
 */
const fromNow = (iso: (y: number, m: number, d: number) => string, t: string) => {
  const now = new Date();
  const at = (days: number, months = 0) => {
    const x = new Date(now.getFullYear(), now.getMonth() + months, 1);
    const day = Math.min(now.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()) + days;
    const d = new Date(x.getFullYear(), x.getMonth(), day);
    return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  };
  const span = spanAnswer(iso, t, now);
  if (span) return span;
  const m = t.match(
    new RegExp(String.raw`\b${COUNT}[\s-]*(?:(?:-|–|—|to|or)\s*(?:\d{1,2}|${COUNT_WORDS.slice(1).join("|")})\s*)?(days?|weeks?|wks?|fortnights?|months?|mos?)\b(?!\s*(?:of\s+)?(?:experience|ago)\b)`, "i"),
  );
  if (m) {
    const w = m[1].toLowerCase();
    const n = /^\d/.test(w) ? +w : /couple/.test(w) ? 2 : w === "next" || w === "an" ? 1 : COUNT_WORDS.indexOf(w) || 1;
    const unit = m[2].toLowerCase();
    return unit.startsWith("d") ? at(n) : unit.startsWith("w") ? at(7 * n) : unit.startsWith("f") ? at(14 * n) : at(0, n);
  }
  // Checked after the count: "Two weeks from today", "A month from now" and "Not immediately; 4 weeks notice" name a time
  // from now, not today (#2052).
  if (/\b(?:asap|a\.s\.a\.p|as\s+soon\s+as\s+possible|immediate(?:ly)?|right\s+away|straight\s+away|at\s+once|today|(?:available|start|starting|from|right)\s+now)(?![a-z])|^\W*now\W*$/i.test(t)) return at(0);
  if (/\btomorrow\b/i.test(t)) return at(1);
  // A weekday is the next one to come: "Monday" or "Next Monday" a week on when today is Monday, "This Monday" today (#2031).
  const wd = t.match(/\b(?:(this|next|coming|following)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (wd) {
    const ahead = (WEEKDAYS.indexOf(wd[2].toLowerCase()) - now.getDay() + 7) % 7;
    return at(ahead === 0 && wd[1]?.toLowerCase() !== "this" ? 7 : ahead);
  }
  // "End of the week" is the coming Friday, "end of the month" this month's last day, "end of the year" December 31 (#2031).
  const end = t.match(/\bend\s+of\s+(?:the\s+|this\s+)?(week|month|year)\b/i)?.[1].toLowerCase();
  if (end === "week") return at((5 - now.getDay() + 7) % 7);
  if (end === "month") return iso(now.getFullYear(), now.getMonth() + 1, 31);
  if (end === "year") return iso(now.getFullYear(), 12, 31);
  // A month alone, "January" or "Available in March", is its 1st, the next time it comes; this month is today (#2031).
  const mo = t.match(new RegExp(String.raw`\b${NO_YEAR_MONTH}(?![a-z])`, "i"));
  return mo ? soonest(iso, MONTHS.indexOf(mo[1].slice(0, 3).toLowerCase()) + 1, 1) : yearAnswer(iso, t, now);
};

type Iso = (y: number, m: number, d: number) => string;
// "Early", "mid", "late" or "end of" before a quarter, a season or a year (#2088).
const SPAN_PART = String.raw`(?:(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of)[\s-]+(?:the\s+)?)?`;

/**
 * The first day of a span still ahead (#2088): the day m/d itself, or today when the span from it to the end of month endM
 * has begun. With no year, the next time it comes: "Q1" on December 3 is January 1, "Q4" is today. With "next" (strict) a
 * span already under way is skipped. With a year, that year's day.
 */
const spanDay = (iso: Iso, now: Date, m: number, d: number, endM: number, y?: number, strict = false) => {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const fits = (yy: number) => {
    const from = Date.UTC(yy, m - 1, Math.min(d, new Date(Date.UTC(yy, m, 0)).getUTCDate()));
    const to = Date.UTC(endM < m ? yy + 1 : yy, endM, 0);
    return from >= today ? iso(yy, m, d) : !strict && to >= today ? iso(now.getFullYear(), now.getMonth() + 1, now.getDate()) : "";
  };
  if (y) return fits(y) || iso(y, m, d);
  const yr = now.getFullYear();
  return fits(yr - 1) || fits(yr) || fits(yr + 1);
};

/** A part of a three-month span starting at month s: the first day, the 15th of the middle month, the third month's 1st, its last. */
const partOf = (part: string | undefined, s: number): [number, number, number] => {
  const mo = (k: number) => ((s - 1 + k) % 12) + 1;
  const p = (part ?? "").toLowerCase();
  return p.startsWith("mid") ? [mo(1), 15, mo(2)] : p === "late" ? [mo(2), 1, mo(2)] : p.startsWith("end") ? [mo(2), 31, mo(2)] : [s, 1, mo(2)];
};

const SEASONS: Record<string, number> = { spring: 3, summer: 6, fall: 9, autumn: 9, winter: 12 };

/**
 * A start date named by a quarter, a season, a holiday or a part of next month (#2088): "Q1 2027" and "Next quarter" are a
 * quarter's first day, "End of Q1" its last, "Summer" June 1, "Winter 2027" January 1 2027, "After the holidays" January 2,
 * "Beginning of next month" its 1st and "End of next month" its last day. "" when none is named.
 */
const spanAnswer = (iso: Iso, t: string, now: Date) => {
  const yr = now.getFullYear();
  let m = t.match(/\b(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of)[\s-]+(?:the\s+)?(?:next|coming|following)\s+month\b/i);
  if (m) {
    const next = new Date(yr, now.getMonth() + 1, 1);
    return iso(next.getFullYear(), next.getMonth() + 1, partDay(m[1]));
  }
  m = t.match(new RegExp(String.raw`\b${SPAN_PART}q([1-4])(?:\s*(?:of\s+)?((?:19|20)\d{2}))?\b`, "i"));
  if (m) {
    const [mo, d, end] = partOf(m[1], 3 * +m[2] - 2);
    return spanDay(iso, now, mo, d, end, m[3] ? +m[3] : undefined);
  }
  m = t.match(new RegExp(String.raw`\b${SPAN_PART}(?:(next|this|coming|current)\s+)?quarter\b`, "i"));
  if (m && (m[1] || m[2])) {
    const q = Math.floor(now.getMonth() / 3) + (/^(?:next|coming)$/i.test(m[2] ?? "") ? 1 : 0);
    const [mo, d, end] = partOf(m[1], (q % 4) * 3 + 1);
    return spanDay(iso, now, mo, d, end, yr + Math.floor(q / 4));
  }
  m = t.match(new RegExp(String.raw`\b${SPAN_PART}(?:(this|next|coming)\s+)?(spring|summer|fall|autumn|winter)(?![a-z])(?:\s+(?:of\s+)?((?:19|20)\d{2}))?`, "i"));
  if (m) {
    const y = m[4] ? +m[4] : undefined;
    // "Winter 2027" is that year's first months, from January; winter with no year starts in December.
    const [mo, d, end] = partOf(m[1], y && m[3].toLowerCase() === "winter" ? 1 : SEASONS[m[3].toLowerCase()]);
    return spanDay(iso, now, mo, d, end, y, /^(?:next|coming)$/i.test(m[2] ?? ""));
  }
  if (/\b(?:after|following|post)\s+(?:the\s+)?(?:holidays?|new\s+year(?:['’]s)?)(?![a-z])/i.test(t)) return spanDay(iso, now, 1, 2, 1);
  if (/\b(?:after|following|post)\s+(?:christmas|xmas)\b/i.test(t)) return spanDay(iso, now, 12, 26, 12);
  if (/\bin\s+the\s+new\s+year\b/i.test(t)) return spanDay(iso, now, 1, 1, 1);
  return "";
};

// A year is a date only when it is the whole answer, after a word like "Available" or "Starting": "market 2026",
// "2026-2027" and "2026-12-011" are not (#1801, #1862).
const YEAR_LEAD = String.raw`(?:(?:available|availability|starting|start|from|in|by|sometime|around|about)\s+)*`;

/**
 * A year with no month (#2088): "2027" and "Early 2027" are January 1, "Mid 2027" July 1, "Late 2027" October 1, "End of
 * 2027" December 31, and "Next year" the same for next year. Only this year and the next five; a span under way is today.
 * The whole answer only.
 */
const yearAnswer = (iso: Iso, t: string, now: Date) => {
  const m = t.match(new RegExp(String.raw`^\W*${YEAR_LEAD}${SPAN_PART}(next\s+year|(?:19|20)\d{2})\W*$`, "i"));
  if (!m) return "";
  const yr = now.getFullYear();
  const y = /^next/i.test(m[2]) ? yr + 1 : +m[2];
  if (y < yr || y > yr + 5) return "";
  const p = (m[1] ?? "").toLowerCase();
  const [mo, d, end] = p.startsWith("mid") ? [7, 1, 8] : p === "late" ? [10, 1, 12] : p.startsWith("end") ? [12, 31, 12] : p ? [1, 1, 4] : [1, 1, 12];
  return spanDay(iso, now, mo, d, end, y);
};

// Whole month names and their short forms; "may" only when no word follows it.
const NO_YEAR_MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may(?!\s+[a-z])|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;

/** This year's day, or next year's when it has passed (#1850). */
const nextDay = (iso: (y: number, m: number, d: number) => string, m: number, d: number) => {
  const now = new Date();
  const y = now.getFullYear();
  // "Feb 30" is the month's last day, so compare that day, not March 2 (#2021).
  const day = Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate());
  return Date.UTC(y, m - 1, day) < Date.UTC(y, now.getMonth(), now.getDate()) ? iso(y + 1, m, d) : iso(y, m, d);
};

/** As nextDay, but a day already past in this month is today: "Early December" on December 3 is not next year (#2031). */
const soonest = (iso: (y: number, m: number, d: number) => string, m: number, d: number) => {
  const now = new Date();
  const y = now.getFullYear();
  return m === now.getMonth() + 1 && Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate()) < now.getDate() ? iso(y, m, now.getDate()) : nextDay(iso, m, d);
};

/**
 * Run a test fill or a real submit in the background and record the result on the application.
 * A submit first claims the approved application; returns false when it isn't approved (another request is already sending it, #615).
 */
export async function startFill(appId: string, mode: "test" | "submit"): Promise<boolean> {
  if (mode === "submit") {
    const claimed = await db
      .update(schema.applications)
      .set({ status: "submitting", updatedAt: new Date() })
      .where(and(eq(schema.applications.id, appId), eq(schema.applications.status, "approved")))
      .returning({ id: schema.applications.id });
    if (!claimed.length) return false;
  }
  void (async () => {
    const started = new Date().toISOString();
    let fill: FillReport;
    try {
      fill = await runFill(appId, mode);
    } catch (e) {
      fill = { mode, at: new Date().toISOString(), log: [], missing: [], stopped: e instanceof Error ? e.message.split("\n")[0] : "Something went wrong" };
    }
    const [a] = await db.select().from(schema.applications).where(eq(schema.applications.id, appId));
    if (!a) return;
    if (mode === "test") {
      // A submit that clicked, or that started and finished while this test ran, keeps its record: dropping "clicked"
      // would offer Submit for me again on an application that may have gone out (#923, #865). An older submit that
      // stopped before the click gives way, or the review page waits forever for this test's result (#2065).
      const keep = (f: FillReport | undefined) => f?.mode === "submit" && (submitClicked(f) || f.at >= started);
      await patchReport(appId, (r) => (keep(r.fill) ? r : { ...r, fill }), { updatedAt: new Date() });
      return;
    }
    // Read before the transaction: a query on `db` inside it needs a second connection while the first is held.
    const sent = statusAfterFill(fill) === "submitted" ? await (await import("./review")).sentRecord(appId) : null;
    const now = new Date();
    await db.transaction(async (tx) => {
      // The status now, not before the fill: a slow fill can outlast the sweep (#864), which hands it to the person,
      // who may mark it sent, edit it or start another submit meanwhile (#874).
      const [cur] = await tx.select({ status: schema.applications.status, report: schema.applications.report }).from(schema.applications).where(eq(schema.applications.id, appId)).for("update");
      if (!cur) return;
      const report = { ...cur.report, fill };
      const at = eq(schema.applications.id, appId);
      if (sent && cur.status !== "submitted") {
        await tx
          .update(schema.applications)
          .set({ status: "submitted", submittedAt: now, updatedAt: now, report, confirmation: { how: "browser", at: now.toISOString(), applyUrl: cur.report.applyUrl ?? null, url: fill.finalUrl, text: fill.confirmation, sent } })
          .where(at);
        await tx
          .update(schema.userOpportunities)
          .set({ stage: "Applied" })
          .where(and(eq(schema.userOpportunities.userId, a.userId), eq(schema.userOpportunities.opportunityId, a.opportunityId)));
      } else if (!sent && cur.status === "submitting") {
        await tx.update(schema.applications).set({ status: "manual", report, updatedAt: now }).where(at);
      } else {
        // Already marked sent by hand, or the person has moved on: keep their status and record, add the fill.
        await tx.update(schema.applications).set({ report, updatedAt: now }).where(at);
      }
    });
  })().catch((e) => console.error("[apply] fill", e));
  return true;
}
