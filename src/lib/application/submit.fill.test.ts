import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import type { ApplicationStatus } from "@/lib/db/schema";
import { CAPTCHA_STOP } from "./submitMode";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));

/**
 * A fake application form in place of Chromium (#385). It answers the Playwright calls submit.ts
 * makes: controls found by label or role, a Submit button, and what the page shows after Submit.
 */
type El = { kind: "control" | "file" | "button" | "option" | "confirm" | "captcha" | "group" | "wrapper"; label: string; tag?: string; type?: string; role?: string; after?: boolean; before?: boolean; options?: string[]; children?: El[]; multi?: boolean; maxLength?: number };
type Page = ReturnType<typeof fakePage>;

/** The full text content of an element: its own label plus all descendants' labels. */
function textOf(e: El): string {
  if (!e.children?.length) return e.label;
  return [e.label, ...e.children.flatMap((c) => textOf(c))].join(" ");
}

function fakePage(els: El[], { navigates = false } = {}) {
  const did: string[] = [];
  let submitted = false;
  // The page's window, for page.evaluate. Submit on a site that opens a new page gives it a new one (#2003).
  let win: Record<string, unknown> = {};
  /** All descendant elements, flat for discovery. */
  const allEls = (el: El): El[] => [el, ...(el.children ?? []).flatMap(allEls)];
  // "before" elements are on the page Submit leaves, so they're gone after it on a site that opens a new page.
  const shown = () => els.flatMap(allEls).filter((e) => (!e.after || submitted) && !(e.before && submitted && navigates));
  // One stand-in DOM element per El, the same object each time, so in-page code can compare them (#1505).
  const nodes = new Map<El, FakeNode>();
  const doc = { querySelectorAll: () => shown().filter((c) => c.kind === "control" || c.kind === "file").map(node), getElementById: () => null };
  function node(e: El): FakeNode {
    let n = nodes.get(e);
    if (!n) {
      n = {
        tagName: (e.tag ?? "input").toUpperCase(),
        getAttribute: (a) => (a === "type" ? (e.type ?? null) : a === "role" ? (e.role ?? null) : a === "aria-multiselectable" ? (e.multi ? "true" : null) : a === "multiple" ? (e.multi ? "" : null) : null),
        maxLength: e.maxLength ?? -1,
        labels: [{ textContent: e.label }],
        ownerDocument: doc,
        attrs: new Set<string>(),
        hasAttribute(a) {
          return this.attrs.has(a);
        },
        setAttribute(a) {
          this.attrs.add(a);
        },
      };
      nodes.set(e, n);
    }
    return n;
  }
  const loc = (find: () => El[]): Loc => {
    const one = () => {
      const e = find()[0];
      if (!e) throw new Error("element not found");
      return e;
    };
    return {
      first: () => loc(() => find().slice(0, 1)),
      last: () => loc(() => find().slice(-1)),
      nth: (i) => loc(() => find().slice(i, i + 1)),
      or: (o) => loc(() => [...find(), ...o.all()]),
      filter: ({ hasText, has }) => loc(() => find().filter((e) => (!hasText || textOf(e).includes(hasText)) && (!has || has.all().includes(e)))),
      locator: (sel) =>
        loc(() =>
          sel === "input[type=file]"
            ? find().filter((e) => e.kind === "file")
            : sel === "input:not([type=file]):not([type=hidden]),textarea,select"
              ? find().filter((e) => e.kind === "control")
              : sel === "input,textarea,select"
                ? find().filter((e) => e.kind === "control" || e.kind === "file")
                : sel === "option"
                  ? find().flatMap((e) => (e.options ?? []).map((o) => ({ kind: "option" as const, label: o })))
                  : sel === "input[type=radio]"
                    ? find().filter((e) => e.kind === "group" && e.type === "radio")
                    : [],
        ),
      // Inside a checkbox or radio group: one box per option, found by its exact label.
      getByLabel: (l) => loc(() => find().flatMap((g) => (g.kind === "group" && g.options?.includes(l) ? [{ kind: "control" as const, label: l, type: "checkbox" }] : []))),
      all: find,
      count: async () => find().length,
      isVisible: async () => find().length > 0,
      // Present: resolves now. Absent: fails a moment later, like a Playwright timeout.
      waitFor: () => (find().length ? Promise.resolve() : new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 20))),
      evaluate: async (fn) => fn(node(one())),
      innerText: async () => one().label,
      allTextContents: async () => find().map((e) => e.label),
      click: async () => {
        const e = one();
        did.push(`click ${e.label}`);
        if (e.kind === "button" && /submit/i.test(e.label)) {
          submitted = true;
          if (navigates) win = {};
        }
      },
      fill: async (v) => void did.push(`fill ${one().label}=${v}`),
      press: async (k) => void did.push(`press ${one().label} ${k}`),
      check: async () => void did.push(`check ${one().label}`),
      uncheck: async () => void did.push(`uncheck ${one().label}`),
      selectOption: async (o) => {
        const e = one();
        const labels = [o].flat().map((x) => x.label);
        for (const label of labels) if (!e.options?.includes(label)) throw new Error(`no option ${label}`);
        did.push(`select ${e.label}=${labels.join("|")}`);
      },
      setInputFiles: async (f) => void did.push(`upload ${one().label}=${path.basename(f)}`),
    };
  };
  const byRole = (role: string, { name, exact }: { name: RegExp | string; exact?: boolean }) =>
    loc(() => shown().filter((e) => (e.role ?? (e.kind === "button" ? "button" : "")) === role && (name instanceof RegExp ? name.test(e.label) : exact ? e.label === name : e.label.includes(name))));
  const page = {
    did,
    setDefaultTimeout: () => {},
    // Runs in-page code against this page's window.
    evaluate: async <T, A>(fn: (a: A) => T, arg: A) => {
      const g = globalThis as { window?: unknown };
      const prev = g.window;
      g.window = win;
      try {
        return fn(arg);
      } finally {
        g.window = prev;
      }
    },
    waitForTimeout: async () => {},
    goto: async (u: string) => void did.push(`goto ${u}`),
    url: () => "https://jobs.example.com/apply/thanks",
    screenshot: async ({ path: p }: { path: string }) => void did.push(`screenshot ${path.basename(p)}`),
    getByRole: byRole,
    // A [role=radiogroup] named by aria-labelledby is found by its label too.
    getByLabel: (label: string | RegExp) =>
      loc(() =>
        shown().filter(
          (e) => (e.kind === "control" || e.kind === "file" || e.role === "radiogroup") && (label instanceof RegExp ? label.test(e.label) : e.label.toLowerCase().includes(label.toLowerCase())),
        ),
      ),
    getByText: (re: RegExp) => loc(() => shown().filter((e) => e.kind === "confirm" && re.test(e.label))),
    locator: (sel: string) =>
      loc(() => {
        if (sel === "form input, form textarea") return shown().filter((e) => e.kind === "control" || e.kind === "file" || e.kind === "group");
        // The file box (":is(div,...)" with an upload inside) and the upload itself are the same element here.
        // A wrapper with children is also a container, for nested-DOM tests (#913).
        if (sel === "input[type=file]") return shown().filter((e) => e.kind === "file");
        if (sel.startsWith(":is(")) return shown().filter((e) => e.kind === "file" || e.kind === "wrapper");
        if (sel.startsWith("iframe")) return shown().filter((e) => e.kind === "captcha");
        // A checkbox or radio group and the boxes inside it are the same element here, like the file box.
        if (sel === "fieldset, [role=group], [role=radiogroup]" || sel === "input[type=checkbox], input[type=radio]") return shown().filter((e) => e.kind === "group" && e.role !== "radiogroup");
        return [];
      }),
  };
  return page;
}
type FakeNode = { tagName: string; maxLength: number; getAttribute: (a: string) => string | null; attrs: Set<string>; hasAttribute(a: string): boolean; setAttribute(a: string, v?: string): void; labels: { textContent: string }[]; ownerDocument: { querySelectorAll: () => FakeNode[]; getElementById: () => null } };
type Loc = {
  first(): Loc;
  last(): Loc;
  nth(i: number): Loc;
  or(o: Loc): Loc;
  filter(f: { hasText?: string; has?: Loc }): Loc;
  locator(sel: string): Loc;
  getByLabel(l: string, o?: unknown): Loc;
  all(): El[];
  count(): Promise<number>;
  isVisible(): Promise<boolean>;
  waitFor(o?: unknown): Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  evaluate<T>(fn: (e: any) => T): Promise<T>;
  innerText(): Promise<string>;
  allTextContents(): Promise<string[]>;
  click(): Promise<void>;
  fill(v: string): Promise<void>;
  press(k: string): Promise<void>;
  check(): Promise<void>;
  uncheck(): Promise<void>;
  selectOption(o: { label: string } | { label: string }[]): Promise<void>;
  setInputFiles(f: string): Promise<void>;
};

let page: Page;
const close = vi.fn(async () => {});
const launch = vi.fn(async () => ({ newContext: async () => ({ newPage: async () => page }), close }));
vi.mock("playwright-core", () => ({ chromium: { launch } }));

const { dateAnswer, numberAnswer, numberIn, runFill, startFill } = await import("./submit");

let dataDir: string;
let userId: string;
let oppId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../drizzle") });
  dataDir = await mkdtemp(path.join(os.tmpdir(), "lookout-fill-"));
});
afterAll(async () => {
  await pg.close();
  await rm(dataDir, { recursive: true, force: true });
});
beforeEach(async () => {
  launch.mockClear();
  close.mockClear();
  vi.stubEnv("DATA_DIR", dataDir);
  vi.stubEnv("APP_SECRET", "s".repeat(32));
  vi.stubEnv("APP_SECRET_PREVIOUS", "");
  await db.delete(schema.applications);
  await db.delete(schema.opportunities);
  await db.delete(schema.users);
  [{ id: userId }] = await db.insert(schema.users).values({ email: "me@example.com", name: "Pat Lee" }).returning();
  await db.insert(schema.profiles).values({ userId });
  const [search] = await db.insert(schema.searches).values({ userId, name: "Job search", answers: {} }).returning();
  [{ id: oppId }] = await db.insert(schema.opportunities).values({ company: "Acme, Inc.", title: "Design Director", fingerprint: "acme-dd" }).returning();
  await db.insert(schema.userOpportunities).values({ userId, searchId: search.id, opportunityId: oppId, score: 4 });
});

type ItemSeed = { kind: schema.ApplicationItemKind; prompt: string; content: string; options?: string[]; required?: boolean; fieldType?: string };

async function seed(status: ApplicationStatus, items: ItemSeed[]) {
  const [a] = await db.insert(schema.applications).values({ userId, opportunityId: oppId, status, route: "browser", report: { applyUrl: "https://jobs.example.com/apply" } }).returning();
  for (const [position, s] of items.entries()) {
    const [it] = await db.insert(schema.applicationItems).values({ applicationId: a.id, kind: s.kind, prompt: s.prompt, required: s.required ?? true, options: s.options, fieldType: s.fieldType, position }).returning();
    const [v] = await db.insert(schema.itemVersions).values({ itemId: it.id, version: 1, content: s.content, author: "ai" }).returning();
    await db.update(schema.applicationItems).set({ approvedVersionId: v.id }).where(eq(schema.applicationItems.id, it.id));
  }
  return a.id;
}

const app = async (id: string) => (await db.select().from(schema.applications).where(eq(schema.applications.id, id)))[0];
const stage = async () => (await db.select().from(schema.userOpportunities).where(eq(schema.userOpportunities.opportunityId, oppId)))[0].stage;
/** startFill runs in the background; wait until it has left "submitting". */
const settled = (id: string) =>
  vi.waitFor(async () => {
    const a = await app(id);
    if (a.status === "submitting" || !a.report.fill) throw new Error("still filling");
    return a;
  });

const ITEMS: ItemSeed[] = [
  { kind: "resume", prompt: "Resume", content: "# Pat Lee\npat@example.com\n\n## Experience\n### Design Lead, Beta Co\n- Led the design system." },
  { kind: "field", prompt: "Phone", content: "555-0100" },
  { kind: "field", prompt: "Are you authorized to work in the US?", content: "Yes", options: ["Yes", "No"] },
];
/** A Greenhouse-style form for ITEMS, behind an Apply button, with its phone Country picker. */
const FORM: El[] = [
  { kind: "button", label: "Apply now" },
  { kind: "file", label: "Resume", type: "file" },
  { kind: "control", label: "Phone", type: "tel" },
  { kind: "control", label: "Are you authorized to work in the US?", tag: "select", options: ["Yes", "No"] },
  { kind: "control", label: "Country", role: "combobox" },
  { kind: "option", label: "United States", role: "option" },
  { kind: "button", label: "Submit application" },
];
const THANKS: El = { kind: "confirm", label: "Thank you for applying to Acme!", after: true };

describe("runFill (#385)", () => {
  it("test: fills every field, picks the phone country and never clicks Submit", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, THANKS]);
    const r = await runFill(id, "test");
    expect(r.missing).toEqual([]);
    expect(r.stopped).toBeUndefined();
    expect(r.log.map((l) => [l.prompt, l.ok, l.how])).toEqual([
      ["Resume", true, "uploaded .docx"],
      ["Phone", true, "typed"],
      ["Are you authorized to work in the US?", true, "selected"],
      ["Phone country", true, "picked United States"],
    ]);
    expect(page.did).toContain("click Apply now");
    expect(page.did).toContain("upload Resume=Pat Lee - Acme Inc. Resume.docx");
    expect(page.did).toContain("fill Phone=555-0100");
    expect(page.did).toContain("select Are you authorized to work in the US?=Yes");
    expect(page.did).toContain("screenshot filled.png");
    expect(page.did).not.toContain("click Submit application");
    expect(close).toHaveBeenCalledOnce();
  });

  it("a repeated follow-up goes into its own box, not the first one again (#2084)", async () => {
    const id = await seed("approved", [
      { kind: "answer", prompt: "If yes, please explain", content: "First.", required: false, fieldType: "textarea" },
      { kind: "answer", prompt: "If yes, please explain", content: "Second.", fieldType: "textarea" },
    ]);
    page = fakePage([
      { kind: "control", label: "If yes, please explain (optional)", tag: "textarea" },
      { kind: "control", label: "If yes, please explain *", tag: "textarea" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => l.ok)).toEqual([true, true]);
    expect(page.did.filter((d) => d.startsWith("fill "))).toEqual(["fill If yes, please explain (optional)=First.", "fill If yes, please explain *=Second."]);
  });

  it("stops before Submit when a required field isn't on the page", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM.filter((e) => e.label !== "Phone"), THANKS]);
    const r = await runFill(id, "submit");
    expect(r.missing).toEqual(["Phone"]);
    expect(r.stopped).toBe("Couldn't fill: Phone");
    expect(r.log.find((l) => l.prompt === "Phone")).toMatchObject({ ok: false, how: "field not found" });
    expect(page.did).not.toContain("click Submit application");
  });

  it("an optional field it can't fill doesn't stop the submit", async () => {
    const id = await seed("approved", [...ITEMS, { kind: "answer", prompt: "Anything else?", content: "No", required: false }]);
    page = fakePage([...FORM, THANKS]);
    const r = await runFill(id, "submit");
    expect(r.missing).toEqual([]);
    expect(r.confirmation).toBe("Thank you for applying to Acme!");
  });

  it("a select whose options don't include the answer counts as not filled", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Are you authorized to work in the US?", content: "Maybe", options: ["Maybe"] }]);
    page = fakePage(FORM);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "option not in the list" });
    expect(r.stopped).toBe("Couldn't fill: Are you authorized to work in the US?");
  });

  it("a select takes the option the answer means, not only its exact text (#695)", async () => {
    const q = "Do you now or will you require sponsorship?";
    const id = await seed("approved", [
      { kind: "field", prompt: "Are you authorized to work in the US?", content: "Yes, I am authorized to work in the US" },
      { kind: "field", prompt: q, content: "No" },
    ]);
    page = fakePage([
      { kind: "control", label: "Are you authorized to work in the US?", tag: "select", options: ["Select...", "Yes", "No"] },
      { kind: "control", label: q, tag: "select", options: ["Select...", "None of the above", "No, I will not require sponsorship", "Yes"] },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.ok, l.how])).toEqual([
      [true, "selected"],
      [true, "selected"],
    ]);
    expect(page.did).toContain("select Are you authorized to work in the US?=Yes");
    expect(page.did).toContain(`select ${q}=No, I will not require sponsorship`);
  });

  it("a <select multiple> takes every line of the answer (#1132)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Which offices?", content: "Boston\nRemote" }]);
    page = fakePage([{ kind: "control", label: "Which offices?", tag: "select", multi: true, options: ["Boston", "Denver", "Remote"] }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "selected 2" });
    expect(page.did).toContain("select Which offices?=Boston|Remote");
  });

  it("a number field gets the answer's first number, not \"$165,000\" (#1140)", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "Desired salary", content: "$165,000" }]);
    page = fakePage([{ kind: "control", label: "Desired salary", type: "number" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "typed" });
    expect(page.did).toContain("fill Desired salary=165000");
  });

  it("a number field reads a k or M after the number (#1168)", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "Desired salary", content: "$165k" }]);
    page = fakePage([{ kind: "control", label: "Desired salary", type: "number" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "typed" });
    expect(page.did).toContain("fill Desired salary=165000");
    expect(["$2.3K", "$1.2M", "7.5 years", "165000", "5 months", "$165,000 base"].map(numberAnswer)).toEqual(["2300", "1200000", "7.5", "165000", "5", "165000"]);
  });

  it("a range's written-out second end covers its bare first end, as its k does (#2131)", () => {
    expect(["$120-150,000", "$120 - $150,000", "150 to 180,000", "$90-100,000"].map(numberAnswer)).toEqual(["120000", "120000", "150000", "90000"]);
    // A plain count range, or one whose thousands would land outside the range's top half, stays as it is.
    expect(["5 - 10 years", "2 to 3", "1 - 5,000", "$120,000 - $150,000", "2 to 1,500"].map(numberAnswer)).toEqual(["5", "2", "1", "120000", "2"]);
  });

  it("a number field gets the number in the unit its question asks (#2311)", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "How many years of experience do you have with Figma?", content: "18 months" }]);
    page = fakePage([{ kind: "control", label: "How many years of experience do you have with Figma?", type: "number" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "typed" });
    expect(page.did).toContain("fill How many years of experience do you have with Figma?=1.5");
    const years = "Years of experience";
    expect(["18 months", "6 mos", "3 weeks", "Eight months", "7 years", "7"].map((t) => numberIn(t, years))).toEqual(["1.5", "0.5", "0.1", "0.7", "7", "7"]);
    expect(["2 years", "6 weeks"].map((t) => numberIn(t, "How many months of experience?"))).toEqual(["24", "1.4"]);
    expect(numberIn("1 month", "Notice period (weeks)")).toBe("4.3");
    // A question asked in days (#2387): "2 weeks" is 14, not 2.
    expect(numberIn("2 weeks", "Notice period (days)")).toBe("14");
    // Whole days, 7 to a week (#2390): not 21.1 and 30.4.
    expect(numberIn("3 weeks", "Notice period (days)")).toBe("21");
    expect(numberIn("1 month", "Notice period in days")).toBe("30");
    expect(numberIn("6 weeks", "Notice period (days)")).toBe("42");
    expect(numberIn("2 months", "Notice period (days)")).toBe("61");
    expect(numberIn("1 year", "Notice period (days)")).toBe("365");
    expect(numberIn("30 days", "Notice period (weeks)")).toBe("4.3");
    expect(numberIn("45", "Notice period (days)")).toBe("45");
    expect(numberIn("3 days", "How many days a week can you be in the office?")).toBe("3");
    // Rates and money stay as read: the question or the answer is per a period, not a length of time.
    expect(numberIn("$12,500 a month", "Expected salary per year")).toBe("12500");
    expect(numberIn("40 hours a week", "How many hours per month?")).toBe("40");
    expect(numberIn("8000 per month", "Salary for the first year")).toBe("8000");
    expect(numberIn("18 months", "")).toBe("18");
  });

  it('reads "a year", "a year and a half" and years plus months (#2314)', () => {
    const years = "How many years of experience do you have with React?";
    expect(["A year and a half", "a year and a half of hands-on work", "A year", "About a year", "Over a year", "8 years and 6 months", "8 years, 6 months", "one year and six months", "8 yrs 6 mos"].map((t) => numberIn(t, years))).toEqual(["1.5", "1.5", "1", "1", "1", "8.5", "8.5", "1.5", "8.5"]);
    expect(numberIn("8 years and 6 months", "How many months of experience?")).toBe("102");
    expect(numberIn("A year and a half", "How many months of experience?")).toBe("18");
    expect(numberIn("8 years and 6 months", "")).toBe("8.5");
    // "Less than a year" names no number, and money with "a year" is a rate, read as before.
    expect(numberIn("Less than a year", years)).toBe("");
    expect(numberIn("Under a year", years)).toBe("");
    // Nor does the same bound with a digit or a number word (#2335); a count before it keeps its number.
    for (const t of ["Less than 1 year", "less than one year", "Under 1 year", "Fewer than 1 year", "Below one year", "Less than 1 yr", "Less than 1 month", "under one week"]) expect(numberIn(t, years), t).toBe("");
    expect(numberIn("Less than 1 month", "How many months of experience?")).toBe("");
    expect(numberIn("5 years, less than a year of it in management", years)).toBe("5");
    expect(numberIn("5 years, less than 1 year in management", years)).toBe("5");
    expect(numberIn("Less than 2 years", years)).toBe("2");
    expect(numberIn("$120,000 a year", "Expected salary")).toBe("120000");
    expect(numberIn("8 years", years)).toBe("8");
  });

  it("keeps a calendar year for a question that asks for one (#2427)", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    expect(numberIn("2027", "Expected graduation year", now)).toBe("2027");
    expect(numberIn("2019", "What year did you graduate?", now)).toBe("2019");
    expect(numberIn("1990", "Year of birth", now)).toBe("1990");
    expect(numberIn("2019", "Years of experience", now)).toBe("");
    expect(numberIn("Since 2016", "How many years of experience?", now)).toBe("10");
  });

  it('reads "Since 2016" as the years from then, never 2016 (#2315)', () => {
    const years = "How many years of experience do you have with React?";
    const now = new Date(2026, 11, 10);
    expect(["Since 2016", "since 2016", "Started in 2016", "From 2016", "Since March 2019"].map((t) => numberIn(t, years, now))).toEqual(["10", "10", "10", "10", "7.8"]);
    expect(numberIn("Since 2024", "How many months of experience?", now)).toBe("24");
    expect(numberIn("10 years (since 2016)", years, now)).toBe("10");
    // A lone year is no count, so the field stays blank. A year with no duration question is read as before.
    expect(numberIn("2016", years, now)).toBe("");
    expect(numberIn("Since 2016", "Start (yyyy)", now)).toBe("2016");
    expect(numberIn("Since 2016", "", now)).toBe("2016");
  });

  it("reads a closed range of years as end minus start, not to today (#2319)", () => {
    const years = "How many years of experience do you have with React?";
    const now = new Date(2026, 11, 10);
    const answers = ["From 2016 to 2020", "from 2016 until 2019", "Started in 2016, left in 2019", "From March 2016 to September 2019", "From 2016-2020", "Since 2016 through 2018"];
    expect(answers.map((t) => numberIn(t, years, now))).toEqual(["4", "3", "3", "3.5", "4", "2"]);
    expect(numberIn("From 2016 to 2020", "How many months of experience?", now)).toBe("48");
    // Open ranges still run to today, and a range written backwards is no count.
    expect(numberIn("From 2016 to present", years, now)).toBe("10");
    expect(numberIn("From 2020 to 2016", years, now)).toBe("");
    // A calendar year beside another count is no count: blank, not 2016. A count written first keeps its number.
    expect(numberIn("Since 2016, with a 2 year break", years, now)).toBe("");
    expect(numberIn("10 years (since 2016)", years, now)).toBe("10");
    // "2016-2020" alone names no start, so it stays blank as before.
    expect(["2016-2020", "2016 to 2020"].map((t) => numberIn(t, years, now))).toEqual(["", ""]);
  });

  it("reads a number written in words (#2266)", () => {
    expect(["Eight years", "Ten", "twenty-five", "Twenty five years", "five to ten years", "Fifteen+ years", "zero", "ninety-nine"].map(numberAnswer)).toEqual(["8", "10", "25", "25", "5", "15", "0", "99"]);
    // Hundreds and thousands in words stay unread rather than reading as a small number, and words that hold a number word stay.
    expect(["one hundred fifty thousand", "Two thousand hours", "None", "Someone", "Open", "Dozens"].map(numberAnswer)).toEqual(["", "", "", "", "", ""]);
  });

  it("reads halves, dozens and decades (#2270)", () => {
    expect(["Two and a half years", "2 and a half", "one and a half years", "2½ years", "half a year", "a decade", "Over a decade", "A dozen years", "half a dozen", "two decades", "half a million"].map(numberAnswer)).toEqual([
      "2.5", "2.5", "1.5", "2.5", "0.5", "10", "10", "12", "6", "20", "500000",
    ]);
    // "Dozens of" and "decades of" name no number; a range joined by "and" is unchanged.
    expect(["Dozens of projects", "decades of experience", "5 years and 3 months", "Between 150 and 170k"].map(numberAnswer)).toEqual(["", "", "5", "150000"]);
  });

  it("reads a half written with a slash (#2716)", () => {
    expect(["8 1/2 years", "1 1/2 years", "8-1/2 years", "1/2 year", "8 1/2"].map(numberAnswer)).toEqual(["8.5", "1.5", "8.5", "0.5", "8.5"]);
    expect(numberIn("8 1/2 years", "How many years of experience do you have?")).toBe("8.5");
    expect(numberIn("1 1/2 years", "Months of experience")).toBe("18");
    // A date or a fraction that is not a half stays as it was.
    expect(["1/2/2027", "12 1/2/2027", "3/4 year", "21/2"].map(numberAnswer)).toEqual(["1", "12", "3", "21"]);
  });

  it("no notice is 0 on a notice question (#2718)", () => {
    expect(["Immediately", "ASAP", "Available now", "None", "No notice", "No notice period", "I can start immediately", "Now."].map((t) => numberIn(t, "Notice period (days)"))).toEqual(Array(8).fill("0"));
    expect(numberIn("Immediately", "How soon can you start? (weeks)")).toBe("0");
    expect(numberIn("2 weeks", "Notice period (days)")).toBe("14");
    // Not on another question, and not when there is more to the answer.
    expect(numberIn("None", "Years managing people")).toBe("");
    expect(numberIn("Not immediately", "Notice period (days)")).toBe("");
    expect(numberIn("Immediately after my current project ends", "Notice period (days)")).toBe("");
  });

  it("reads a lone decimal comma as a decimal point (#2118)", () => {
    expect(["7,5", "1,5 years", "$85,50 per hour", "€ 1,5k", "$150,000", "90.000,00 €", "$120,000 - 150k"].map(numberAnswer)).toEqual(["7.5", "1.5", "85.50", "1500", "150000", "90000", "120000"]);
  });

  it("pay said by its decade is thousands (#2090)", () => {
    expect(["Low 200s", "$200s", "Mid 170s", "mid-170s", "High 150s", "Upper 150's", "the low $200s", "Mid $90s", "Around the mid 170s, flexible"].map(numberAnswer)).toEqual([
      "200000", "200000", "175000", "175000", "158000", "158000", "200000", "95000", "175000",
    ]);
    // An age, a decade of years, and a plain number stay as they are.
    expect(["Late 20s", "1990s", "5 years", "170"].map(numberAnswer)).toEqual(["20", "1990", "5", "170"]);
  });

  it("a range's k covers its bare first end (#1254)", () => {
    expect(["$120-150k", "120 to 150K", "$120 – $150k", "$1-1.5M", "$120,000 - 150k", "5 - 10 years"].map(numberAnswer)).toEqual(["120000", "120000", "120000", "1000000", "120000", "5"]);
    // Any currency on the second end, not only "$" (#1771).
    expect(["£60 - £70k", "€60-€70k", "£60k - £70k", "$60 - $70k", "CHF 120 - CHF 150k", "¥8-¥10M"].map(numberAnswer)).toEqual(["60000", "60000", "60000", "60000", "120000", "8000000"]);
  });

  it("a k or M after a space, or spelled out, still counts (#1585)", () => {
    expect(["$120 K", "$120 K - $150 K", "120 - 150 k", "165 thousand", "1.2 million", "$2 M"].map(numberAnswer)).toEqual(["120000", "120000", "120000", "165000", "1200000", "2000000"]);
    // A lone lowercase m after a space reads as months or minutes, not millions.
    expect(["5 m", "5 months", "2 Months", "3 mo"].map(numberAnswer)).toEqual(["5", "5", "2", "3"]);
  });

  it("reads Mio, mil, MM, lakh and crore as units (#1863)", () => {
    expect(["1,2 Mio", "1,2 Mio. €", "1.2 mil", "1.2 mn", "$1.2MM", "25 lakh", "30L", "18 LPA", "25-30 lakh", "1.5 crore"].map(numberAnswer)).toEqual([
      "1200000",
      "1200000",
      "1200000",
      "1200000",
      "1200000",
      "2500000",
      "3000000",
      "1800000",
      "2500000",
      "15000000",
    ]);
    expect(["5 l", "5 mm", "3 miles", "10 milestones", "2 credits"].map(numberAnswer)).toEqual(["5", "5", "3", "10", "2"]);
  });

  it("dots grouped in threes are thousands (#1747)", () => {
    expect(["€90.000", "90.000 EUR", "1.250.000", "90.000,00 €", "€85.000 - €95.000"].map(numberAnswer)).toEqual(["90000", "90000", "1250000", "90000", "85000"]);
    expect(["3.5", "$95.50", "$2.3K", "7.5 years", "$2.300K", "1.25"].map(numberAnswer)).toEqual(["3.5", "95.50", "2300", "7.5", "2300", "1.25"]);
  });

  it("a lone '3.857' with no money is a decimal, as a GPA is (#2554)", () => {
    expect(["3.857", "GPA 3.750", "3.900 / 4.000"].map(numberAnswer)).toEqual(["3.857", "3.750", "3.900"]);
    expect(["€5.000", "5.000 EUR", "5.000,00", "5.000,-", "90.000", "1.250.000", "5.000 euros"].map(numberAnswer)).toEqual(["5000", "5000", "5000", "5000", "90000", "1250000", "5000"]);
  });

  it("a space or apostrophe between groups of three is thousands (#1752)", () => {
    expect(["150 000 €", "150\u00a0000", "150\u202f000 €", "CHF 150'000", "1 250 000", "150 000,00 €", "€120 000 - €140 000"].map(numberAnswer)).toEqual(["150000", "150000", "150000", "150000", "1250000", "150000", "120000"]);
    expect(["5 years", "2 3", "12 3456", "120 - 150k", "$120 K", "10 1000"].map(numberAnswer)).toEqual(["5", "2", "12", "120000", "120000", "10"]);
    // "And" joins a range like "to" (#1851); a count of years and months is no range.
    expect(["Between 150 and 170k", "150 and 170k", "$150 AND $170K", "5 years and 3 months", "2 and 3"].map(numberAnswer)).toEqual(["150000", "150000", "150000", "5", "2"]);
  });

  it("a curly apostrophe groups thousands, and ',-' is no cents (#1773)", () => {
    expect(["CHF 150’000", "1’250’000", "€ 90.000,-", "90.000,-- EUR", "150 000,- €", "€85.000,- - €95.000,-"].map(numberAnswer)).toEqual(["150000", "1250000", "90000", "90000", "150000", "85000"]);
    expect(["it’s 5 years", "5’ 000"].map(numberAnswer)).toEqual(["5", "5"]);
  });

  it("a date field gets the answer as yyyy-mm-dd, not \"12/01/2026\" (#1242)", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "Earliest start date", content: "12/01/2026" }]);
    page = fakePage([{ kind: "control", label: "Earliest start date", type: "date" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "typed" });
    expect(page.did).toContain("fill Earliest start date=2026-12-01");
  });

  it.each([
    ["month", "Graduation date", "May 2025", "2025-05"],
    ["Month", "Available from", "2027-01-15", "2027-01"],
    ["datetime-local", "Earliest start", "January 15, 2027", "2027-01-15T00:00"],
    ["Date", "Start date", "12/01/2026", "2026-12-01"],
  ])("a %s field labeled %s gets %s in its own format (#2498)", async (type, label, content, want) => {
    const id = await seed("approved", [{ kind: "answer", prompt: label, content }]);
    page = fakePage([{ kind: "control", label, type }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "typed" });
    expect(page.did).toContain(`fill ${label}=${want}`);
  });

  it("an answer on several lines goes in a one-line box with a space for each break, and in a text area as written (#2500)", async () => {
    const id = await seed("approved", [
      { kind: "answer", prompt: "Preferred locations", content: "Boston\nRemote" },
      { kind: "answer", prompt: "Anything else", content: "Boston\nRemote" },
    ]);
    page = fakePage([{ kind: "control", label: "Preferred locations", type: "text" }, { kind: "control", label: "Anything else", tag: "textarea" }]);
    await runFill(id, "test");
    expect(page.did).toContain("fill Preferred locations=Boston Remote");
    expect(page.did).toContain("fill Anything else=Boston\nRemote");
  });

  it("a slider gets the answer's number, as a number field does (#2499)", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "Years of experience", content: "7 years" }]);
    page = fakePage([{ kind: "control", label: "Years of experience", type: "range" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "typed" });
    expect(page.did).toContain("fill Years of experience=7");
  });

  it("a date field with no date in the answer is not filled (#1242)", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "Earliest start date", content: "Open to discuss" }]);
    page = fakePage([{ kind: "control", label: "Earliest start date", type: "date" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "date field, answer is not a date" });
    expect(
      ["December 1, 2026", "Dec. 1st 2026", "1 December 2026", "2026-12-01", "Available 3/5/2027", "13/01/2026", "Open to discuss"].map(dateAnswer),
    ).toEqual(["2026-12-01", "2026-12-01", "2026-12-01", "2026-12-01", "2027-03-05", "2026-01-13", ""]);
  });

  it("a day-first date, a month and year joined by a dash, and a timestamp are read (#1862)", () => {
    expect(["15/01/2027", "31-12-2026", "15/13/2027", "1/12/2026", "Dec-2026", "December-2026", "2026-12-01T09:00:00Z", "2026-12-01 09:00", "2026-12-011"].map(dateAnswer)).toEqual([
      "2027-01-15",
      "2026-12-31",
      "",
      "2026-01-12",
      "2026-12-01",
      "2026-12-01",
      "2026-12-01",
      "2026-12-01",
      "",
    ]);
  });

  it("a date with a month name between dashes, 'of' before the month, or dots is read (#1774)", () => {
    expect(["1-Dec-2026", "01-Dec-2026", "1st of December 2026", "2026.12.01", "01.12.2026", "1.12.2026", "31.02.2026", "Version 1.2.3"].map(dateAnswer)).toEqual([
      "2026-12-01",
      "2026-12-01",
      "2026-12-01",
      "2026-12-01",
      "2026-12-01",
      "2026-12-01",
      "2026-02-28",
      "",
    ]);
  });

  it("a month and year with no day is the first of that month (#1801)", () => {
    expect(["January 2027", "Available from Jan. 2027", "Sept 2026", "December, 2026", "01/2027", "1/2027", "2027-01", "13/2027", "2026-2027", "market 2026", "May 2027 or later"].map(dateAnswer)).toEqual([
      "2027-01-01",
      "2027-01-01",
      "2026-09-01",
      "2026-12-01",
      "2027-01-01",
      "2027-01-01",
      "2027-01-01",
      "",
      "",
      "",
      "2027-05-01",
    ]);
  });

  it("a day and month with no year is the next time that day comes, today included (#1850)", () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 27, 12), toFake: ["Date"] });
    try {
      expect(["Dec 1", "December 1st", "1 December", "the 1st of December", "Available Jan 5", "Nov 27", "Nov 26", "15-Mar", "Feb 29", "Feb 30", "I may start in 2 weeks", "May 2 weeks after an offer", "5 years in marketing", "Augmented 3"].map(dateAnswer)).toEqual([
        "2026-12-01",
        "2026-12-01",
        "2026-12-01",
        "2026-12-01",
        "2027-01-05",
        "2026-11-27",
        "2027-11-26",
        "2027-03-15",
        "2027-02-28",
        "2027-02-28",
        "2026-12-11",
        "2026-12-11",
        "",
        "",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a date answered year first with slashes or with a two-digit year is read; a day past the month's end is its last day (#1295, #2021)", () => {
    expect(["2026/12/01", "12/15/26", "12-15-26", "Available 3/5/27", "2026-02-30", "02/29/2027", "02/29/2028"].map(dateAnswer)).toEqual([
      "2026-12-01",
      "2026-12-15",
      "2026-12-15",
      "2027-03-05",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
    ]);
  });

  it("a start date given as a time from now counts from today; an answer that names no time is no date (#2021)", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 3, 12), toFake: ["Date"] });
    try {
      const cases: [string, string][] = [
        ["ASAP", "2026-12-03"],
        ["As soon as possible", "2026-12-03"],
        ["as soon as possible after an offer", "2026-12-03"],
        ["Immediately", "2026-12-03"],
        ["Available now", "2026-12-03"],
        ["Today", "2026-12-03"],
        ["Tomorrow", "2026-12-04"],
        ["2 weeks", "2026-12-17"],
        ["Two weeks after an offer", "2026-12-17"],
        ["two-week notice", "2026-12-17"],
        ["2-3 weeks", "2026-12-17"],
        ["a couple of weeks", "2026-12-17"],
        ["Within a week", "2026-12-10"],
        ["10 days", "2026-12-13"],
        ["1 month notice", "2027-01-03"],
        // A count anchored on today, or a negated "immediately", is that long from today (#2052).
        ["Two weeks from today", "2026-12-17"],
        ["2 weeks from now", "2026-12-17"],
        ["A month from now", "2027-01-03"],
        ["I can start 3 weeks from today.", "2026-12-24"],
        ["Not immediately; I need 4 weeks notice", "2026-12-31"],
        ["Cannot start right away, 30 days notice", "2027-01-02"],
        ["Three months after signing", "2027-03-03"],
        ["Next month", "2027-01-03"],
        ["I have 5 years experience and need 4 weeks notice", "2026-12-31"],
        ["5 years in marketing", ""],
        ["6 months of experience", ""],
        ["Open to discuss", ""],
        ["Augmented 3", ""],
        ["15/13/2027", ""],
        ["", ""],
      ];
      expect(cases.map(([t]) => [t, dateAnswer(t)])).toEqual(cases);
      // A month from January 31 is the last day of February.
      vi.setSystemTime(new Date(2027, 0, 31, 12));
      expect(dateAnswer("1 month")).toBe("2027-02-28");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a week of a month is that week's first day, not the 1st (#2433)", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 15, 12), toFake: ["Date"] });
    try {
      const cases: [string, string][] = [
        ["Second week of January", "2027-01-08"],
        ["Third week of January", "2027-01-15"],
        ["the 4th week of January", "2027-01-22"],
        ["Last week of January", "2027-01-25"],
        ["Final week of February 2027", "2027-02-25"],
        ["First week of March 2027", "2027-03-01"],
        ["Last week of December", "2026-12-25"],
        ["Second week of December", "2026-12-15"],
      ];
      for (const [t, want] of cases) expect(dateAnswer(t), t).toBe(want);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a weekday, part of a month, a month alone, a fortnight or a month and day with no year is a date (#2031)", () => {
    // Thursday, December 3, 2026.
    vi.useFakeTimers({ now: new Date(2026, 11, 3, 12), toFake: ["Date"] });
    try {
      const cases: [string, string][] = [
        ["Next Monday", "2026-12-07"],
        ["Monday", "2026-12-07"],
        ["This Wednesday", "2026-12-09"],
        ["Thursday", "2026-12-10"],
        ["This Thursday", "2026-12-03"],
        ["End of the week", "2026-12-04"],
        ["End of the month", "2026-12-31"],
        ["end of year", "2026-12-31"],
        ["Early January", "2027-01-01"],
        ["Beginning of February", "2027-02-01"],
        ["Mid-January", "2027-01-15"],
        ["the middle of May", "2027-05-15"],
        ["End of January", "2027-01-31"],
        ["Late Feb 2028", "2028-02-29"],
        ["End of January 2027", "2027-01-31"],
        ["Early December", "2026-12-03"],
        ["January", "2027-01-01"],
        ["Available in March", "2027-03-01"],
        ["A fortnight", "2026-12-17"],
        ["12/15", "2026-12-15"],
        ["1/15", "2027-01-15"],
        ["15/1", "2027-01-15"],
        ["12/1", "2027-12-01"],
        ["24/7", ""],
        ["50/50", ""],
        ["2 weeks from Monday", "2026-12-17"],
        ["Maybe later", ""],
        ["5 years in marketing", ""],
      ];
      expect(cases.map(([t]) => [t, dateAnswer(t)])).toEqual(cases);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a quarter, a season, a holiday, a part of next month or a year is a date (#2088)", () => {
    // Thursday, December 3, 2026.
    vi.useFakeTimers({ now: new Date(2026, 11, 3, 12), toFake: ["Date"] });
    try {
      const cases: [string, string][] = [
        ["Q1 2027", "2027-01-01"],
        ["Q2", "2027-04-01"],
        ["Q4", "2026-12-03"],
        ["End of Q1", "2027-03-31"],
        ["mid-Q2 2027", "2027-05-15"],
        ["Next quarter", "2027-01-01"],
        ["Start of next quarter", "2027-01-01"],
        ["End of the quarter", "2026-12-31"],
        ["2027", "2027-01-01"],
        ["Early 2027", "2027-01-01"],
        ["Mid 2027", "2027-07-01"],
        ["Late 2027", "2027-10-01"],
        ["End of 2027", "2027-12-31"],
        ["Next year", "2027-01-01"],
        ["Early next year", "2027-01-01"],
        ["Spring 2027", "2027-03-01"],
        ["Summer", "2027-06-01"],
        ["This summer", "2027-06-01"],
        ["Late summer", "2027-08-01"],
        ["Winter", "2026-12-03"],
        ["Next winter", "2027-12-01"],
        ["Winter 2027", "2027-01-01"],
        ["In the fall", "2027-09-01"],
        ["After the holidays", "2027-01-02"],
        ["After New Year's", "2027-01-02"],
        ["After Christmas", "2026-12-26"],
        ["In the new year", "2027-01-01"],
        ["Beginning of next month", "2027-01-01"],
        ["End of next month", "2027-01-31"],
        ["Mid next month", "2027-01-15"],
        // Not a time: a past year, a place, a quarter of anything else.
        ["Since 2019", ""],
        ["Starting 2027", "2027-01-01"],
        ["Sometime in early 2027.", "2027-01-01"],
        ["2026-2027", ""],
        ["Springfield", ""],
        ["A quarter of my time", ""],
        ["Flexible", ""],
      ];
      expect(cases.map(([t]) => [t, dateAnswer(t)])).toEqual(cases);
      // In the middle of summer, "Summer" is today and "Next summer" a year on.
      vi.setSystemTime(new Date(2027, 6, 10, 12));
      expect([dateAnswer("Summer"), dateAnswer("Next summer"), dateAnswer("Q3"), dateAnswer("Next quarter")]).toEqual(["2027-07-10", "2028-06-01", "2027-07-10", "2027-10-01"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a one-choice <select> with several lines takes the first and reports the rest not filled (#1132)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Which office?", content: "Boston\nRemote" }]);
    page = fakePage([{ kind: "control", label: "Which office?", tag: "select", options: ["Boston", "Denver", "Remote"] }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "one choice only, not filled: Remote" });
    expect(r.missing).toEqual(["Which office?"]);
    expect(page.did).toContain("select Which office?=Boston");
  });

  it("a <select multiple> line that isn't an option is reported, not passed over (#1132)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Which offices?", content: "Boston\nParis" }]);
    page = fakePage([{ kind: "control", label: "Which offices?", tag: "select", multi: true, options: ["Boston", "Remote"] }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "option not in the list: Paris" });
    expect(page.did.some((d) => d.startsWith("select "))).toBe(false);
  });
});

describe("runFill controls (#567)", () => {
  const TOOLS = "Which tools do you use? Select any that apply.";
  const GROUP: El = { kind: "group", label: TOOLS, options: ["Figma", "Sketch", "Framer"] };
  const tools = (content: string, options = ["Figma", "Sketch", "Framer"]): ItemSeed => ({ kind: "answer", prompt: TOOLS, content, options });

  it("ticks each picked option in a checkbox group with no single labeled control (#165)", async () => {
    const id = await seed("approved", [tools("Figma\nFramer")]);
    page = fakePage([GROUP]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked 2" });
    expect(page.did).toEqual(expect.arrayContaining(["check Figma", "check Framer"]));
    expect(page.did).not.toContain("check Sketch");
  });

  it("stops when a picked option isn't in the group on the page", async () => {
    const id = await seed("approved", [tools("Figma\nAdobe XD", ["Figma", "Adobe XD"])]);
    page = fakePage([GROUP]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "option not found: Adobe XD" });
    expect(r.missing).toEqual([TOOLS]);
  });

  it("stops when the answer matches none of the options", async () => {
    const id = await seed("approved", [tools("Pen and paper")]);
    page = fakePage([GROUP]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "answer matches no option" });
    expect(page.did.some((d) => d.startsWith("check"))).toBe(false);
  });

  it("a text answer whose label isn't on the page is not found, even with a checkbox group there", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: TOOLS, content: "Figma" }]);
    page = fakePage([GROUP]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "field not found" });
  });

  it("checks one radio in a fieldset question, the option the answer means (#694)", async () => {
    const q = "Will you now or in the future require sponsorship?";
    const id = await seed("approved", [{ kind: "field", prompt: q, content: "No, I will not\nYes", options: ["Yes", "No, I will not"] }]);
    page = fakePage([{ kind: "group", type: "radio", label: q, options: ["Yes", "No, I will not"] }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
    expect(page.did).toContain("check No, I will not");
    expect(page.did).not.toContain("check Yes");
    expect(r.missing).toEqual([]);
  });

  it("answers the group named by the question, not a later one whose question starts the same (#720)", async () => {
    const short = "Do you require sponsorship?";
    const long = "Do you require sponsorship? (now or in the future)";
    const id = await seed("approved", [{ kind: "field", prompt: short, content: "No", options: ["Yes", "No"] }]);
    page = fakePage([
      { kind: "group", type: "radio", role: "group", label: short, options: ["Yes", "No"] },
      { kind: "group", type: "radio", role: "group", label: long, options: ["Yes", "Nope"] },
    ]);
    const r = await runFill(id, "test");
    // The later group has no "No" box, so landing there would report "option not found".
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
    expect(page.did).toContain("check No");
  });

  it("answers the radio group named by the question, not a later \"If other\" box whose label holds it (#952)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "How did you hear about us?", content: "LinkedIn", options: ["LinkedIn", "Other"] }]);
    page = fakePage([
      { kind: "group", type: "radio", role: "group", label: "How did you hear about us?", options: ["LinkedIn", "Other"] },
      { kind: "control", label: "If other, how did you hear about us?" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
    expect(page.did).toContain("check LinkedIn");
    expect(page.did.some((d) => d.startsWith("fill If other"))).toBe(false);
  });

  for (const heading of ["How did you hear about us? (required)", "How did you hear about us?✱"])
    it(`answers the radio group headed "${heading}", not the "If other" box (#1150)`, async () => {
      const id = await seed("approved", [{ kind: "field", prompt: "How did you hear about us?", content: "LinkedIn", options: ["LinkedIn", "Other"] }]);
      page = fakePage([
        { kind: "group", type: "radio", role: "group", label: heading, options: ["LinkedIn", "Other"] },
        { kind: "control", label: "If other, how did you hear about us?" },
      ]);
      const r = await runFill(id, "test");
      expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
      expect(page.did).toContain("check LinkedIn");
      expect(page.did.some((d) => d.startsWith("fill If other"))).toBe(false);
    });

  it("checks the radio the answer means when the radio itself is labeled with the question (#720)", async () => {
    const q = "Can you work onsite?";
    const id = await seed("approved", [{ kind: "field", prompt: q, content: "No", options: ["Yes", "No"] }]);
    page = fakePage([
      { kind: "control", type: "radio", role: "radio", label: `${q} Yes` },
      { kind: "control", type: "radio", role: "radio", label: `${q} No` },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
    expect(page.did).toContain(`check ${q} No`);
    expect(page.did.some((d) => d.includes(`${q} Yes`))).toBe(false);
  });

  for (const mark of ["*", "✱", " (required)", " (optional)", " (Optional)"])
    it(`checks a question-labeled radio marked "${mark.trim()}" (#1160, #1769)`, async () => {
      const q = "Can you work onsite?";
      const id = await seed("approved", [{ kind: "field", prompt: q, content: "No", options: ["Yes", "No"] }]);
      page = fakePage([
        { kind: "control", type: "radio", role: "radio", label: `${q}${mark} Yes` },
        { kind: "control", type: "radio", role: "radio", label: `${q}${mark} No` },
      ]);
      const r = await runFill(id, "test");
      expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
      expect(page.did).toContain(`check ${q}${mark} No`);
    });

  for (const [answer, meant] of [["Yes", "Yes"], ["No", "No"]])
    it(`checks the "${meant}" box when each checkbox is labeled with the question and its option (#1209)`, async () => {
      const q = "Are you 18 or older?";
      const id = await seed("approved", [{ kind: "field", prompt: q, content: answer, options: ["No", "Yes"] }]);
      page = fakePage([
        { kind: "control", type: "checkbox", role: "checkbox", label: `${q} No` },
        { kind: "control", type: "checkbox", role: "checkbox", label: `${q} Yes` },
      ]);
      const r = await runFill(id, "test");
      expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
      expect(page.did).toContain(`check ${q} ${meant}`);
      expect(page.did.filter((d) => d.startsWith("check") || d.startsWith("uncheck"))).toHaveLength(1);
    });

  it("ticks the meant box when question-labeled checkboxes carry (optional) (#1769)", async () => {
    const q = "Are you 18 or older?";
    const id = await seed("approved", [{ kind: "field", prompt: q, content: "Yes", options: ["No", "Yes"], required: false }]);
    page = fakePage([
      { kind: "control", type: "checkbox", role: "checkbox", label: `${q} (optional) No` },
      { kind: "control", type: "checkbox", role: "checkbox", label: `${q} (optional) Yes` },
    ]);
    await runFill(id, "test");
    expect(page.did).toContain(`check ${q} (optional) Yes`);
    expect(page.did).not.toContain(`check ${q} (optional) No`);
  });

  it("still checks a single consent box whose label holds the question (#1209)", async () => {
    const q = "I agree to the privacy policy";
    const id = await seed("approved", [{ kind: "field", prompt: q, content: "Yes" }]);
    page = fakePage([{ kind: "control", type: "checkbox", role: "checkbox", label: `${q} *` }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked" });
    expect(page.did).toContain(`check ${q} *`);
  });

  it("reports a question-labeled radio as not found when no radio is the meant option (#720)", async () => {
    const q = "Can you work onsite?";
    const id = await seed("approved", [{ kind: "field", prompt: q, content: "No", options: ["Yes", "No"] }]);
    page = fakePage([{ kind: "control", type: "radio", role: "radio", label: `${q} Yes` }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "option not found: No" });
    expect(page.did.some((d) => d.startsWith("click") || d.startsWith("check"))).toBe(false);
  });

  it("checks a radio in a [role=radiogroup] named by its label (#694)", async () => {
    const q = "Are you 18 or older?";
    const id = await seed("approved", [{ kind: "field", prompt: q, content: "Yes", options: ["Yes", "No"] }]);
    page = fakePage([{ kind: "group", type: "radio", role: "radiogroup", label: q, options: ["Yes", "No"] }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "checked 1" });
    expect(page.did).toContain("check Yes");
    expect(page.did.some((d) => d.startsWith("click") || d.startsWith("fill") || d.startsWith("press"))).toBe(false);
  });

  it("ticks a single checkbox on any yes, and reports a required one it can't tick (#669)", async () => {
    const agree = "I agree to the privacy policy";
    const certify = "I certify the above is true";
    const relocate = "Willing to relocate";
    const terms = "I accept the terms";
    const id = await seed("approved", [
      { kind: "field", prompt: agree, content: "Yes, I agree" },
      { kind: "field", prompt: certify, content: "I certify" },
      { kind: "field", prompt: relocate, content: "No", required: false },
      { kind: "field", prompt: terms, content: "No" },
    ]);
    page = fakePage([
      { kind: "control", label: agree, type: "checkbox" },
      { kind: "control", label: certify, type: "checkbox" },
      { kind: "control", label: relocate, type: "checkbox" },
      { kind: "control", label: terms, type: "checkbox" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.ok, l.how])).toEqual([
      [true, "checked"],
      [true, "checked"],
      [true, "left unchecked"],
      [false, "answer is not a yes"],
    ]);
    expect(page.did).toContain(`check ${agree}`);
    expect(page.did).toContain(`check ${certify}`);
    expect(page.did).not.toContain(`check ${relocate}`);
    // Unticked even if the site ticked it ahead (#788).
    expect(page.did).toContain(`uncheck ${relocate}`);
    expect(page.did).not.toContain(`check ${terms}`);
    expect(r.missing).toEqual([terms]);
  });

  it("never unticks a box whose label only holds a text answer's question (#1112)", async () => {
    const box = "I don't have a LinkedIn profile";
    const id = await seed("approved", [
      { kind: "field", prompt: "LinkedIn Profile", content: "https://linkedin.com/in/someone", required: false },
      { kind: "field", prompt: "Consent", content: "Yes", required: false },
    ]);
    page = fakePage([
      { kind: "control", label: box, type: "checkbox" },
      { kind: "control", label: "I give my Consent to be contacted", type: "checkbox" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.ok, l.how])).toEqual([
      [false, "field not found"],
      [true, "checked"],
    ]);
    expect(page.did).not.toContain(`uncheck ${box}`);
  });

  it("opens a custom dropdown, types the answer and clicks the exact option", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Location", content: "New York, NY" }]);
    page = fakePage([
      { kind: "control", label: "Location", role: "combobox" },
      { kind: "option", label: "New York, NY, USA", role: "option" },
      { kind: "option", label: "New York, NY", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "picked option" });
    expect(page.did).toEqual(["goto https://jobs.example.com/apply", "click Location", "fill Location=New York, NY", "click New York, NY", "screenshot filled.png"]);
  });

  it("reports a choice field missing when its option never shows, and does not submit (#1073)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "How did you hear about us?", content: "LinkedIn", options: ["LinkedIn", "Referral"] }]);
    page = fakePage([{ kind: "control", label: "How did you hear about us?" }]);
    const r = await runFill(id, "submit");
    expect(r.log[0]).toMatchObject({ ok: false, how: "option did not show: LinkedIn" });
    expect(r.missing).toEqual(["How did you hear about us?"]);
    expect(page.did).not.toContain("press How did you hear about us? Enter");
    expect(page.did.some((d) => /^click .*submit/i.test(d))).toBe(false);
  });

  it("a custom dropdown types and clicks the option the answer means, not the whole answer (#700)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Are you authorized to work in the US?", content: "Yes, I am authorized to work in the US", options: ["Yes", "No"] }]);
    page = fakePage([
      { kind: "control", label: "Are you authorized to work in the US?", role: "combobox" },
      { kind: "option", label: "Yes", role: "option" },
      { kind: "option", label: "No", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "picked option" });
    expect(page.did).toEqual(["goto https://jobs.example.com/apply", "click Are you authorized to work in the US?", "fill Are you authorized to work in the US?=Yes", "click Yes", "screenshot filled.png"]);
  });

  it("a multi-select dropdown picks every line of the answer (#1126)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Which offices?", content: "Boston\nRemote", options: ["Boston", "Denver", "Remote"] }]);
    page = fakePage([
      { kind: "control", label: "Which offices?", role: "combobox", multi: true },
      { kind: "option", label: "Boston", role: "option" },
      { kind: "option", label: "Remote", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: true, how: "picked 2 options" });
    expect(page.did).toEqual([
      "goto https://jobs.example.com/apply",
      "click Which offices?",
      "fill Which offices?=Boston",
      "click Boston",
      "click Which offices?",
      "fill Which offices?=Remote",
      "click Remote",
      "screenshot filled.png",
    ]);
  });

  it("a one-choice dropdown with several lines picks the first and reports the rest not filled (#1126)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Which offices?", content: "Boston\nRemote" }]);
    page = fakePage([
      { kind: "control", label: "Which offices?", role: "combobox" },
      { kind: "option", label: "Boston", role: "option" },
      { kind: "option", label: "Remote", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "one choice only, not filled: Remote" });
    expect(r.missing).toEqual(["Which offices?"]);
    expect(page.did).not.toContain("fill Which offices?=Boston\nRemote");
    expect(page.did).not.toContain("click Remote");
  });

  it("a multi-select line that doesn't show is reported, not passed over (#1126)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Which offices?", content: "Boston\nParis" }]);
    page = fakePage([
      { kind: "control", label: "Which offices?", role: "combobox", multi: true },
      { kind: "option", label: "Boston", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "option did not show: Paris" });
  });

  it("picks the country the phone number dials from: United Kingdom for +44 (#1794)", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Phone", content: "+44 20 7946 0958" }]);
    page = fakePage([
      { kind: "control", label: "Phone", type: "tel" },
      { kind: "control", label: "Country", role: "combobox" },
      { kind: "option", label: "United States", role: "option" },
      { kind: "option", label: "United Kingdom", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.at(-1)).toEqual({ prompt: "Phone country", ok: true, how: "picked United Kingdom" });
    expect(page.did).toContain("click United Kingdom");
    expect(page.did).not.toContain("click United States");
  });

  it("logs the phone country as not filled when United States isn't listed, without stopping", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Phone", content: "555-0100" }]);
    page = fakePage([
      { kind: "control", label: "Phone", type: "tel" },
      { kind: "control", label: "Country", role: "combobox" },
      { kind: "option", label: "United States Minor Outlying Islands", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.at(-1)).toEqual({ prompt: "Phone country", ok: false, how: "United States not in the list" });
    expect(r.missing).toEqual([]);
    expect(r.stopped).toBeUndefined();
  });

  it("leaves the phone country alone when the form asks Country as its own question", async () => {
    const id = await seed("approved", [
      { kind: "field", prompt: "Phone", content: "555-0100" },
      { kind: "field", prompt: "Country", content: "Canada" },
    ]);
    page = fakePage([
      { kind: "control", label: "Phone", type: "tel" },
      { kind: "control", label: "Country", role: "combobox" },
      { kind: "option", label: "Canada", role: "option" },
      { kind: "option", label: "United States", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => l.prompt)).toEqual(["Phone", "Country"]);
    expect(page.did).toContain("click Canada");
    expect(page.did).not.toContain("click United States");
  });

  it("a Country question goes to its own field, and the phone's picker still gets United States (#1505)", async () => {
    const id = await seed("approved", [
      { kind: "field", prompt: "Phone", content: "555-0100" },
      { kind: "field", prompt: "Country", content: "Canada", options: ["Canada", "United States"] },
    ]);
    page = fakePage([
      { kind: "control", label: "Country", role: "combobox" },
      { kind: "control", label: "Phone", type: "tel" },
      { kind: "control", label: "Email" },
      { kind: "control", label: "Country", tag: "select", options: ["Canada", "United States"] },
      { kind: "option", label: "United States", role: "option" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.prompt, l.ok])).toEqual([
      ["Phone", true],
      ["Country", true],
      ["Phone country", true],
    ]);
    expect(page.did).toContain("select Country=Canada");
    expect(page.did).toContain("click United States");
    expect(page.did).not.toContain("fill Country=Canada");
  });

  it("an answer over the field's maxlength is not typed, and says the limit (#1508)", async () => {
    const id = await seed("approved", [
      { kind: "answer", prompt: "Why Acme?", content: "x".repeat(30) },
      { kind: "answer", prompt: "Anything else?", content: "Short.", required: false },
    ]);
    page = fakePage([
      { kind: "control", label: "Why Acme?", tag: "textarea", maxLength: 20 },
      { kind: "control", label: "Anything else?", tag: "textarea", maxLength: 20 },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.prompt, l.ok, l.how])).toEqual([
      ["Why Acme?", false, "answer is 30 characters, the field takes 20"],
      ["Anything else?", true, "typed"],
    ]);
    expect(r.missing).toEqual(["Why Acme?"]);
    expect(page.did).not.toContain(`fill Why Acme?=${"x".repeat(30)}`);
    expect(page.did).toContain("fill Anything else?=Short.");
  });

  it("an upload with nothing to upload counts as not filled", async () => {
    const id = await seed("approved", [{ kind: "answer", prompt: "Portfolio", content: "", fieldType: "file" }]);
    page = fakePage([{ kind: "file", label: "Portfolio", type: "file" }]);
    const r = await runFill(id, "test");
    expect(r.log[0]).toMatchObject({ ok: false, how: "no file" });
    expect(r.missing).toEqual(["Portfolio"]);
  });

  it("never puts another upload in the resume's input when no box names it (#1030)", async () => {
    const id = await seed("approved", [ITEMS[0], { kind: "answer", prompt: "Writing sample", content: "My essay", fieldType: "file" }]);
    page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "file", label: "Attach a file", type: "file" }]);
    const r = await runFill(id, "test");
    expect(page.did.filter((d) => d.startsWith("upload "))).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx"]);
    expect(r.log.find((l) => l.prompt === "Writing sample")).toMatchObject({ ok: false, how: "upload field not found" });
    expect(r.missing).toEqual(["Writing sample"]);
  });

  describe("cover letter upload (#860)", () => {
    const LETTER: ItemSeed = { kind: "cover_letter", prompt: "Cover Letter", content: "Dear Acme team,\n\nI lead design systems.\n\nPat Lee" };
    const RESUME = ITEMS[0];
    const uploads = () => page.did.filter((d) => d.startsWith("upload "));

    it("never goes over the resume in a combined Resume/Cover Letter upload (#1633)", async () => {
      const id = await seed("approved", [{ ...RESUME, prompt: "Resume/Cover Letter" }, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume/Cover Letter", type: "file" }]);
      const r = await runFill(id, "test");
      expect(uploads()).toEqual(["upload Resume/Cover Letter=Pat Lee - Acme Inc. Resume.docx"]);
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: false });
    });

    it("goes in its own upload box", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "file", label: "Cover Letter", type: "file" }]);
      const r = await runFill(id, "test");
      expect(r.missing).toEqual([]);
      expect(uploads()).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx", "upload Cover Letter=Pat Lee - Acme Inc. Cover Letter.docx"]);
    });

    it("is typed into a cover letter text box, and never replaces the resume upload", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "control", label: "Cover Letter", tag: "textarea" }]);
      const r = await runFill(id, "test");
      expect(r.missing).toEqual([]);
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: true, how: "typed the letter" });
      expect(uploads()).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx"]);
      expect(page.did).toContain(`fill Cover Letter=${LETTER.content}`);
    });

    it("is typed on one line into a one-line text box, words kept apart (#2500)", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "control", label: "Cover Letter", type: "text" }]);
      const r = await runFill(id, "test");
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: true, how: "typed the letter" });
      expect(page.did).toContain("fill Cover Letter=Dear Acme team, I lead design systems. Pat Lee");
    });

    it("is typed into its own text box, not a Portfolio upload, when the form has two uploads (#1635)", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "file", label: "Portfolio", type: "file" }, { kind: "control", label: "Cover Letter", tag: "textarea" }]);
      const r = await runFill(id, "test");
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: true, how: "typed the letter" });
      expect(uploads()).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx"]);
    });

    it("takes the second upload when no box names it", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "file", label: "Other documents", type: "file" }]);
      await runFill(id, "test");
      expect(uploads()).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx", "upload Other documents=Pat Lee - Acme Inc. Cover Letter.docx"]);
    });

    it("never takes a second upload labeled for another document, which keeps its own file (#2116)", async () => {
      const id = await seed("approved", [RESUME, LETTER, { kind: "answer", prompt: "Transcript", content: "My transcript", fieldType: "file", required: true }]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }, { kind: "file", label: "Transcript", type: "file" }]);
      const r = await runFill(id, "test");
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: false, how: "upload field not found" });
      expect(uploads()).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx", "upload Transcript=Pat Lee - Acme Inc. Transcript.docx"]);
    });

    it("with nowhere to go, counts as not filled instead of taking the resume's upload", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      page = fakePage([{ kind: "file", label: "Resume", type: "file" }]);
      const r = await runFill(id, "test");
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: false, how: "upload field not found" });
      expect(r.missing).toEqual(["Cover Letter"]);
      expect(uploads()).toEqual(["upload Resume=Pat Lee - Acme Inc. Resume.docx"]);
    });

    it("does not take the resume input when cover letter text is in the same wrapper (#913)", async () => {
      const id = await seed("approved", [RESUME, LETTER]);
      // A shared wrapper: the resume file input and "A cover letter is optional." text in the same container.
      page = fakePage([
        { kind: "wrapper", label: "", children: [
          { kind: "file", label: "Resume/CV", type: "file" },
          { kind: "control", label: "A cover letter is optional.", tag: "span" },
        ]},
      ]);
      const r = await runFill(id, "test");
      // The cover letter should NOT take the resume input. It has no upload box of its own and no text box
      // labeled "Cover Letter", so it reports not found.
      expect(r.log.find((l) => l.prompt === "Cover Letter")).toMatchObject({ ok: false, how: "upload field not found" });
      expect(r.missing).toEqual(["Cover Letter"]);
      // Resume upload is unaffected.
      expect(uploads()).toEqual(["upload Resume/CV=Pat Lee - Acme Inc. Resume.docx"]);
    });
  });

  it("fills the field labeled with the question before one whose label only contains it (#698)", async () => {
    const id = await seed("approved", [
      { kind: "field", prompt: "Website", content: "https://pat.design" },
      { kind: "field", prompt: "Email", content: "pat@example.com" },
      { kind: "field", prompt: "Portfolio", content: "https://pat.design/work" },
    ]);
    page = fakePage([
      { kind: "control", label: "Portfolio Website" },
      { kind: "control", label: "Website" },
      { kind: "control", label: "Email me about future openings", type: "checkbox" },
      { kind: "control", label: "Email *", type: "email" },
      { kind: "control", label: "Portfolio Website (optional)" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.prompt, l.ok, l.how])).toEqual([
      ["Website", true, "typed"],
      ["Email", true, "typed"],
      ["Portfolio", true, "typed"],
    ]);
    expect(page.did).toEqual(expect.arrayContaining(["fill Website=https://pat.design", "fill Email *=pat@example.com", "fill Portfolio Website=https://pat.design/work"]));
  });

  it("a label holds the question only as whole words, and \"(optional)\" is not part of it (#1253)", async () => {
    const id = await seed("approved", [
      { kind: "field", prompt: "City", content: "Brooklyn" },
      { kind: "field", prompt: "Website", content: "https://pat.dev" },
    ]);
    page = fakePage([
      { kind: "control", label: "Ethnicity" },
      { kind: "control", label: "Current City" },
      { kind: "control", label: "Portfolio Website" },
      { kind: "control", label: "Website (optional)" },
    ]);
    const r = await runFill(id, "test");
    expect(r.log.map((l) => [l.prompt, l.ok])).toEqual([["City", true], ["Website", true]]);
    expect(page.did).toEqual(expect.arrayContaining(["fill Current City=Brooklyn", "fill Website (optional)=https://pat.dev"]));
    expect(page.did.join("\n")).not.toMatch(/fill (Ethnicity|Portfolio Website)=/);
  });

  it("fills the form straight away when there's no Apply button", async () => {
    const id = await seed("approved", [{ kind: "field", prompt: "Phone", content: "555-0100" }]);
    page = fakePage([{ kind: "control", label: "Phone", type: "tel" }]);
    const r = await runFill(id, "test");
    expect(r.log).toEqual([{ prompt: "Phone", ok: true, how: "typed" }]);
    expect(page.did.some((d) => d.startsWith("click"))).toBe(false);
  });
});

describe("startFill test (#923)", () => {
  it("a test fill that finishes after a submit keeps the submit's record", async () => {
    const id = await seed("manual", ITEMS);
    const submitted = { mode: "submit" as const, at: "2026-11-13T09:00:00.000Z", log: [], missing: [], clicked: true, stopped: "Lookout clicked Submit but didn't see a confirmation." };
    const before = new Date("2026-11-13T09:00:00.000Z");
    await db.update(schema.applications).set({ report: { applyUrl: "https://jobs.example.com/apply", fill: submitted }, updatedAt: before }).where(eq(schema.applications.id, id));
    page = fakePage(FORM);
    await startFill(id, "test");
    const a = await vi.waitFor(async () => {
      const a = await app(id);
      if (a.updatedAt.getTime() === before.getTime()) throw new Error("still filling");
      return a;
    });
    expect(a.report.fill).toEqual(submitted);
  });

  it("a test fill after an older submit that stopped before the click records its result (#2065)", async () => {
    const id = await seed("approved", ITEMS);
    const stopped = { mode: "submit" as const, at: "2026-11-13T09:00:00.000Z", log: [], missing: ["Phone"], stopped: "Couldn't fill: Phone" };
    const before = new Date("2026-11-13T09:00:00.000Z");
    await db.update(schema.applications).set({ report: { applyUrl: "https://jobs.example.com/apply", fill: stopped }, updatedAt: before }).where(eq(schema.applications.id, id));
    page = fakePage(FORM);
    await startFill(id, "test");
    const a = await vi.waitFor(async () => {
      const a = await app(id);
      if (a.updatedAt.getTime() === before.getTime()) throw new Error("still filling");
      return a;
    });
    expect(a.report.fill?.mode).toBe("test");
    expect(a.report.fill?.stopped).toBeUndefined();
  });

  it("a test fill with no submit before it records its result", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage(FORM);
    await startFill(id, "test");
    const a = await settled(id);
    expect(a.report.fill?.mode).toBe("test");
  });
});

describe("startFill submit (#385)", () => {
  it("a confirmation on the page records it submitted, with what was sent, and moves the find to Applied", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, THANKS]);
    await startFill(id, "submit");
    const a = await settled(id);
    expect(page.did).toContain("click Submit application");
    expect(page.did).toContain("screenshot after-submit.png");
    expect(a.status).toBe("submitted");
    expect(a.submittedAt).not.toBeNull();
    expect(a.confirmation).toMatchObject({ how: "browser", applyUrl: "https://jobs.example.com/apply", url: "https://jobs.example.com/apply/thanks", text: "Thank you for applying to Acme!" });
    expect((a.confirmation?.sent as { prompt: string }[]).map((s) => s.prompt)).toEqual(["Resume", "Phone", "Are you authorized to work in the US?"]);
    expect(await stage()).toBe("Applied");
  });

  it("an error after Submit is clicked keeps the click on record, so it isn't offered again (#1117)", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, THANKS]);
    const shot = page.screenshot;
    page.screenshot = async (o: { path: string }) => {
      if (o.path.endsWith("after-submit.png")) throw new Error("Target page, context or browser has been closed\nCall log: ...");
      return shot(o);
    };
    await startFill(id, "submit");
    const a = await settled(id);
    expect(page.did).toContain("click Submit application");
    expect(a.status).toBe("manual");
    expect(a.report.fill?.clicked).toBe(true);
    expect(a.report.fill?.stopped).toBe("Lookout clicked Submit, then hit an error (Target page, context or browser has been closed). Check your email before sending again.");
  });

  it("a CAPTCHA after Submit ends in manual and says so", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, { kind: "captcha", label: "recaptcha challenge", after: true }]);
    await startFill(id, "submit");
    const a = await settled(id);
    expect(a.status).toBe("manual");
    expect(a.submittedAt).toBeNull();
    expect(a.report.fill).toMatchObject({ stopped: CAPTCHA_STOP, captcha: true });
    expect(await stage()).toBe("Not applied");
  });

  it("posting text that reads like a confirmation doesn't count when Submit shows nothing new (#784)", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, { kind: "confirm", label: "Once your application has been received, a recruiter will reach out." }]);
    await startFill(id, "submit");
    const a = await settled(id);
    expect(a.status).toBe("manual");
    expect(a.report.fill?.stopped).toMatch(/didn't see a confirmation/);
    expect(a.report.fill?.clicked).toBe(true);
    expect(await stage()).toBe("Not applied");
  });

  it("with that posting text on the page, the confirmation after Submit is the one recorded (#784)", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, { kind: "confirm", label: "Once your application has been received, a recruiter will reach out." }, THANKS]);
    await startFill(id, "submit");
    const a = await settled(id);
    expect(a.status).toBe("submitted");
    expect(a.confirmation).toMatchObject({ text: "Thank you for applying to Acme!" });
  });

  it("a posting that said thanks, then a thank-you on the new page Submit opens, is submitted (#2003)", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, { kind: "confirm", label: "Thanks for applying to Acme!", before: true }, { kind: "confirm", label: "Thank you for your application.", after: true }], { navigates: true });
    await startFill(id, "submit");
    const a = await settled(id);
    expect(a.status).toBe("submitted");
    expect(a.confirmation).toMatchObject({ text: "Thank you for your application." });
  });

  it("the same posting text with no new page and nothing new after Submit is not submitted (#784)", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage([...FORM, { kind: "confirm", label: "Thanks for applying to Acme!" }]);
    await startFill(id, "submit");
    const a = await settled(id);
    expect(a.status).toBe("manual");
    expect(a.report.fill?.stopped).toMatch(/didn't see a confirmation/);
  });

  it("no confirmation after Submit ends in manual with a warning not to send twice", async () => {
    const id = await seed("approved", ITEMS);
    page = fakePage(FORM);
    await startFill(id, "submit");
    const a = await settled(id);
    expect(a.status).toBe("manual");
    expect(a.report.fill?.stopped).toMatch(/didn't see a confirmation/);
    expect(a.report.fill?.finalUrl).toBe("https://jobs.example.com/apply/thanks");
    expect(await stage()).toBe("Not applied");
  });
});
