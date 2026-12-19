import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { answersBox, checksBox, pickOne, pickOptions } from "@/lib/application/fillPlan";

/**
 * The Firefox extension's form filler (#589): extension/firefox/fill.js, run in a real DOM and driven
 * through the same messages the popup sends. Only the extension API is stubbed.
 */
const SOURCE = readFileSync(path.resolve(__dirname, "../../../extension/firefox/fill.js"), "utf8");

type Step = { prompt: string; kind: string; nth?: number; content?: string; options?: string[]; required?: boolean; itemKind?: string; file?: { name: string; base64: string } };
type Packet = { steps: Step[]; phoneCountry?: string };
type LogRow = { prompt: string; required?: boolean; ok: boolean; how: string };
type Listener = (msg: unknown) => Promise<unknown>;

function page(body: string, setup?: (w: JSDOM["window"]) => void) {
  const dom = new JSDOM(`<!doctype html><body>${body}</body>`, { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  // jsdom lays nothing out: count anything not display:none as on screen, and give it a box to click.
  w.Element.prototype.getClientRects = function (this: Element) {
    return (this.closest("[hidden]") || w.getComputedStyle(this).display === "none" ? [] : [{}]) as unknown as DOMRectList;
  };
  w.Element.prototype.scrollIntoView = () => {};
  // Nor innerText, which the thank-you watcher reads.
  Object.defineProperty(w.HTMLElement.prototype, "innerText", { configurable: true, get(this: HTMLElement) { return this.textContent ?? ""; } });
  // jsdom has no DataTransfer; keep what the filler hands the file input.
  w.DataTransfer = class {
    list: File[] = [];
    items = { add: (f: File) => this.list.push(f) };
    get files() {
      return this.list;
    }
  } as unknown as typeof DataTransfer;
  Object.defineProperty(w.HTMLInputElement.prototype, "files", {
    configurable: true,
    get(this: { _files?: File[] }) {
      return this._files ?? [];
    },
    set(this: { _files?: File[] }, v: File[]) {
      this._files = v;
    },
  });
  const sent: unknown[] = [];
  let listener: Listener | undefined;
  (w as unknown as { browser: unknown }).browser = {
    runtime: { onMessage: { addListener: (fn: Listener) => (listener = fn) }, sendMessage: (m: unknown) => sent.push(m) },
  };
  setup?.(w);
  w.eval(SOURCE);
  const doc = w.document;
  return {
    doc,
    w,
    sent,
    fill: async (packet: Packet) => ((await listener!({ type: "lookout-fill", appId: "app-1", packet })) as { log: LogRow[] }).log,
    probe: async (packet: Packet) => (await listener!({ type: "lookout-probe", packet })) as { score: number },
    value: (sel: string) => (doc.querySelector(sel) as HTMLInputElement).value,
  };
}

const text = (prompt: string, content: string): Step => ({ prompt, kind: "text", content, required: true });

describe("extension fill: text fields", () => {
  it("finds fields by <label for>, a wrapping label, aria-label and aria-labelledby", async () => {
    const p = page(`
      <label for="fn">First Name *</label><input id="fn">
      <label>Email <input id="em" type="email"></label>
      <input id="li" aria-label="LinkedIn Profile">
      <span id="q1">Why do you want to work here?</span><textarea id="why" aria-labelledby="q1"></textarea>`);
    const log = await p.fill({
      steps: [text("First Name", "Pat"), text("Email", "pat@example.com"), text("LinkedIn Profile", "https://linkedin.com/in/pat"), { prompt: "Why do you want to work here?", kind: "answer", content: "Because." }],
    });
    expect(log.map((r) => [r.ok, r.how])).toEqual([
      [true, "typed"],
      [true, "typed"],
      [true, "typed"],
      [true, "typed"],
    ]);
    expect([p.value("#fn"), p.value("#em"), p.value("#li"), p.value("#why")]).toEqual(["Pat", "pat@example.com", "https://linkedin.com/in/pat", "Because."]);
  });

  it("puts a repeated follow-up into its own box, not the first one (#2084)", async () => {
    const p = page(`
      <label for="e1">If yes, please explain</label><textarea id="e1"></textarea>
      <label for="e2">If yes, please explain</label><textarea id="e2"></textarea>`);
    const log = await p.fill({ steps: [text("If yes, please explain", "First."), { ...text("If yes, please explain", "Second."), nth: 1 }] });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    expect([p.value("#e1"), p.value("#e2")]).toEqual(["First.", "Second."]);
  });

  it("counts Greenhouse's double label (label for plus aria-labelledby) once", async () => {
    const p = page(`<label id="l" for="ln">Last Name</label><input id="ln" aria-labelledby="l">`);
    const [r] = await p.fill({ steps: [text("Last Name", "Lee")] });
    expect(r.ok).toBe(true);
    expect(p.value("#ln")).toBe("Lee");
  });

  it("prefers the exact label over one that only starts the same way", async () => {
    const p = page(`<label for="a">Location (City)</label><input id="a"><label for="b">Location</label><input id="b">`);
    await p.fill({ steps: [text("Location", "New York, NY")] });
    expect([p.value("#a"), p.value("#b")]).toEqual(["", "New York, NY"]);
  });

  it("never puts a question's answer in a shorter field the question only starts with (#888)", async () => {
    const p = page(`<label for="loc">Location</label><input id="loc">
      <fieldset><legend>Location: can you work from our New York office 3 days a week?</legend>
        <label><input type="radio" name="q" id="y">Yes</label><label><input type="radio" name="q" id="n">No</label></fieldset>`);
    const log = await p.fill({
      steps: [text("Location", "Brooklyn, NY"), { prompt: "Location: can you work from our New York office 3 days a week?", kind: "choice", content: "Yes", options: ["Yes", "No"] }],
    });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    expect(p.value("#loc")).toBe("Brooklyn, NY");
    expect((p.doc.querySelector("#y") as HTMLInputElement).checked).toBe(true);
  });

  it("keeps a select and a radio group whose question starts the same apart (#888)", async () => {
    const p = page(`<label for="s">Do you require sponsorship?</label><select id="s"><option></option><option>Yes</option><option>No</option></select>
      <fieldset><legend>Do you require sponsorship? (now or in the future)</legend>
        <label><input type="radio" name="f" id="fy">Yes</label><label><input type="radio" name="f" id="fn">No</label></fieldset>`);
    await p.fill({
      steps: [
        { prompt: "Do you require sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] },
        { prompt: "Do you require sponsorship? (now or in the future)", kind: "choice", content: "Yes", options: ["Yes", "No"] },
      ],
    });
    expect((p.doc.querySelector("#s") as HTMLSelectElement).value).toBe("No");
    expect((p.doc.querySelector("#fy") as HTMLInputElement).checked).toBe(true);
  });

  it("still finds a field whose label holds the question", async () => {
    const p = page(`<label for="w">Portfolio Website (optional)</label><input id="w">`);
    const [r] = await p.fill({ steps: [text("Portfolio Website", "https://pat.design")] });
    expect(r.ok).toBe(true);
    expect(p.value("#w")).toBe("https://pat.design");
  });

  it("a \"(required)\" label is the question itself, and a label holds it only as whole words (#1253)", async () => {
    const p = page(`<label for="pw">Portfolio Website</label><input id="pw"><label for="w">Website (required)</label><input id="w">
      <label for="e">Ethnicity</label><input id="e"><label for="c">Current City</label><input id="c">`);
    const log = await p.fill({ steps: [text("Website", "https://pat.dev"), text("City", "Brooklyn")] });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    expect(p.value("#w")).toBe("https://pat.dev");
    expect(p.value("#pw")).toBe("");
    expect(p.value("#c")).toBe("Brooklyn");
    expect(p.value("#e")).toBe("");
  });

  it("fires input and change so React-style forms see the value", async () => {
    const p = page(`<label for="fn">First Name</label><input id="fn">`);
    const seen: string[] = [];
    for (const t of ["input", "change"]) p.doc.querySelector("#fn")!.addEventListener(t, () => seen.push(t));
    await p.fill({ steps: [text("First Name", "Pat")] });
    expect(seen).toEqual(["input", "change"]);
  });

  it("reports a field that isn't on the page, with its required flag", async () => {
    const p = page(`<label for="fn">First Name</label><input id="fn">`);
    const [r] = await p.fill({ steps: [text("Middle Name", "J")] });
    expect(r).toEqual({ prompt: "Middle Name", required: true, ok: false, how: "field not found" });
  });
});

describe("extension fill: choices", () => {
  it("selects a native <select> option by its text", async () => {
    const p = page(`<label for="s">Are you authorized to work in the US?</label><select id="s"><option value="">Select</option><option value="1">Yes</option><option value="0">No</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Are you authorized to work in the US?", kind: "choice", content: "Yes", options: ["Yes", "No"] }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#s")).toBe("1");
  });

  it("selects an option whose apostrophe is curly when the answer's is straight (#1255)", async () => {
    const p = page(`<label for="s">Gender</label><select id="s"><option value="">Select</option><option value="m">Male</option><option value="d">I don’t wish to answer</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Gender", kind: "choice", content: "I don't wish to answer", options: ["Male", "I don’t wish to answer"] }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#s")).toBe("d");
  });

  it("selects an option whose dash is an en dash when the answer's is a hyphen (#1277)", async () => {
    const p = page(`<label for="s">Are you authorized to work in the US?</label><select id="s"><option value="">Select</option><option value="y">Yes – I am authorized</option><option value="n">No – I am not authorized</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Are you authorized to work in the US?", kind: "choice", content: "Yes - I am authorized", options: ["Yes - I am authorized", "No - I am not authorized"] }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#s")).toBe("y");
  });

  it("selects every line of the answer on a <select multiple> (#1132)", async () => {
    const p = page(`<label for="s">Which offices?</label><select id="s" multiple><option value="b">Boston</option><option value="d">Denver</option><option value="r">Remote</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Which offices?", kind: "choice", content: "Boston\nRemote" }] });
    expect(r).toMatchObject({ ok: true, how: "selected 2" });
    expect([...p.doc.querySelectorAll<HTMLOptionElement>("#s option")].filter((o) => o.selected).map((o) => o.value)).toEqual(["b", "r"]);
  });

  it("takes the first line on a one-choice <select> and reports the rest not filled (#1132)", async () => {
    const p = page(`<label for="s">Which office?</label><select id="s"><option value="">Select</option><option value="b">Boston</option><option value="r">Remote</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Which office?", kind: "choice", content: "Boston\nRemote" }] });
    expect(r).toMatchObject({ ok: false, how: "one choice only, not filled: Remote" });
    expect(p.value("#s")).toBe("b");
  });

  it("reports a <select multiple> line that isn't an option and selects nothing (#1132)", async () => {
    const p = page(`<label for="s">Which offices?</label><select id="s" multiple><option value="b">Boston</option><option value="r">Remote</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Which offices?", kind: "choice", content: "Boston\nParis" }] });
    expect(r).toMatchObject({ ok: false, how: "option not in the list: Paris" });
    expect([...p.doc.querySelectorAll<HTMLOptionElement>("#s option")].some((o) => o.selected)).toBe(false);
  });

  it("says so when the answer isn't one of the <select> options", async () => {
    const p = page(`<label for="s">Pronouns</label><select id="s"><option>She/her</option><option>He/him</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Pronouns", kind: "choice", content: "They/them" }] });
    expect(r).toMatchObject({ ok: false, how: "option not in the list" });
  });

  it("does not match a $ answer to a blank placeholder option (#722)", async () => {
    const p = page(`<label for="s">Desired salary range</label><select id="s"><option value="">  </option><option value="a">$100,000 - $150,000</option><option value="b">$150,000+</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Desired salary range", kind: "choice", content: "$95,000", options: ["", "$100,000 - $150,000", "$150,000+"] }] });
    expect(r).toMatchObject({ ok: false, how: "option not in the list" });
  });

  it("selects the pay band that holds a $ answer (#2322)", async () => {
    const p = page(`<label for="s">Desired salary range</label><select id="s"><option value="">  </option><option value="a">$100,000 - $150,000</option><option value="b">$150,000+</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Desired salary range", kind: "choice", content: "$185,000", options: ["", "$100,000 - $150,000", "$150,000+"] }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#s")).toBe("b");
  });

  it("selects a years band written with < or ≥ (#2370)", async () => {
    const p = page(`<label for="y">Years of experience</label><select id="y"><option value="">Select</option><option value="a">&lt;1 year</option><option value="b">1-3 years</option><option value="c">≥ 4 years</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Years of experience", kind: "choice", content: "6 years", options: ["Select", "<1 year", "1-3 years", "≥ 4 years"] }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#y")).toBe("c");
  });

  it("selects the <select> option the answer means, not one that only starts with its letters (#644)", async () => {
    const p = page(`<label for="s">Do you have a disability?</label><select id="s"><option value="">Select</option><option value="x">None of the above</option><option value="n">No, I do not have a disability</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Do you have a disability?", kind: "choice", content: "No" }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#s")).toBe("n");
  });

  it("still matches a long <select> option by its first 80 characters", async () => {
    const long = "I acknowledge that I have read and understood the privacy notice for job applicants in the United States";
    const p = page(`<label for="s">Privacy notice</label><select id="s"><option value="">Select</option><option value="ok">${long} (2026 edition)</option></select>`);
    const [r] = await p.fill({ steps: [{ prompt: "Privacy notice", kind: "choice", content: `${long}.` }] });
    expect(r).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#s")).toBe("ok");
  });

  it("picks the same <select> option as the server worker's rule (#695)", async () => {
    const cases: [string, string[]][] = [
      ["Yes, I am authorized to work in the US", ["Select", "Yes", "No"]],
      ["No", ["Select", "None of the above", "No, I do not have a disability"]],
      ["None", ["Select", "No", "None of the above"]],
      ["They/them", ["She/her", "He/him"]],
      ["Full time", ["Select", "Full-time", "Part-time"]],
      ["Onsite", ["Remote", "Hybrid", "On-site"]],
      ["Bachelors", ["Associate's", "Bachelor's"]],
      ["Non", ["Man", "Non-binary"]],
    ];
    for (const [content, options] of cases) {
      const p = page(`<label for="s">Q</label><select id="s">${options.map((o, i) => `<option value="${i}">${o}</option>`).join("")}</select>`);
      const [r] = await p.fill({ steps: [{ prompt: "Q", kind: "choice", content }] });
      const want = pickOne(content, options);
      expect(r.ok, content).toBe(want >= 0);
      if (want >= 0) expect(p.value("#s"), content).toBe(String(want));
    }
  });

  it("checks a radio in a fieldset by its label", async () => {
    const p = page(`<fieldset><legend>Will you require sponsorship?</legend>
      <label><input type="radio" name="sp" id="y"> Yes</label><label><input type="radio" name="sp" id="n"> No</label></fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Will you require sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#n") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#y") as HTMLInputElement).checked).toBe(false);
  });

  it("picks a radio in a named group in other words, as a dropdown does (#2727)", async () => {
    const cases: [string, string[], string][] = [
      ["ASAP", ["Available immediately", "In 2 weeks", "In 1 month"], "Available immediately"],
      ["Remote", ["Fully remote", "Hybrid", "In office"], "Fully remote"],
      ["On-site", ["Fully remote", "Hybrid", "In office"], "In office"],
      ["ET", ["Eastern Time", "Central Time", "Pacific Time"], "Eastern Time"],
      ["Prefer not to say", ["Male", "Female", "Decline to self-identify"], "Decline to self-identify"],
      ["Referral", ["Employee referral", "Careers page", "Other"], "Employee referral"],
      ["US citizen", ["U.S. Citizen", "Green card holder", "Visa holder"], "U.S. Citizen"],
      ["Not applicable", ["Yes", "No", "N/A"], "N/A"],
      ["Freelance", ["Full-time", "Part-time", "Contractor / Freelance"], "Contractor / Freelance"],
    ];
    for (const [content, options, want] of cases) {
      const radios = options.map((o, i) => `<label><input type="radio" name="g" id="o${i}"> ${o}</label>`).join("");
      const p = page(`<fieldset><legend>The question</legend>${radios}</fieldset>`);
      const [r] = await p.fill({ steps: [{ prompt: "The question", kind: "choice", content, options }] });
      expect(r, content).toMatchObject({ ok: true, how: "checked 1" });
      const on = options.filter((_, i) => (p.doc.querySelector(`#o${i}`) as HTMLInputElement).checked);
      expect(on, content).toEqual([want]);
    }
  });

  it("answers the group named by the question, not a later one whose question starts the same (#720)", async () => {
    const p = page(`<fieldset><legend>Do you require sponsorship? *</legend>
      <label><input type="radio" name="a" id="a-y"> Yes</label><label><input type="radio" name="a" id="a-n"> No</label></fieldset>
      <fieldset><legend>Do you require sponsorship? (now or in the future)</legend>
      <label><input type="radio" name="b" id="b-y"> Yes</label><label><input type="radio" name="b" id="b-n"> No</label></fieldset>`);
    const log = await p.fill({
      steps: [
        { prompt: "Do you require sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] },
        { prompt: "Do you require sponsorship? (now or in the future)", kind: "choice", content: "Yes", options: ["Yes", "No"] },
      ],
    });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    const on = (id: string) => (p.doc.querySelector(`#${id}`) as HTMLInputElement).checked;
    expect([on("a-y"), on("a-n"), on("b-y"), on("b-n")]).toEqual([false, true, true, false]);
  });

  it("answers the radios after the question in a section that holds several questions (#1044)", async () => {
    const p = page(`<fieldset><legend>Additional questions</legend>
      <div><p>Are you legally authorized to work in the US?</p>
        <label><input type="radio" name="auth" id="auth-y"> Yes</label><label><input type="radio" name="auth" id="auth-n"> No</label></div>
      <p>Will you require visa sponsorship?</p>
        <label><input type="radio" name="spon" id="spon-y"> Yes</label><label><input type="radio" name="spon" id="spon-n"> No</label>
      </fieldset>`);
    const log = await p.fill({
      steps: [
        { prompt: "Will you require visa sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] },
        { prompt: "Are you legally authorized to work in the US?", kind: "choice", content: "Yes", options: ["Yes", "No"] },
      ],
    });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    const on = (id: string) => (p.doc.querySelector(`#${id}`) as HTMLInputElement).checked;
    expect([on("auth-y"), on("auth-n"), on("spon-y"), on("spon-n")]).toEqual([true, false, false, true]);
  });

  it("answers the question itself, not a later one in the section that quotes it (#1111)", async () => {
    const p = page(`<fieldset><legend>Additional questions</legend>
      <div><p>Do you require sponsorship?</p>
        <label><input type="radio" name="q1" id="q1-y"> Yes</label><label><input type="radio" name="q1" id="q1-n"> No</label></div>
      <div><p>If you answered Yes to "Do you require sponsorship?", do you hold an H-1B today?</p>
        <label><input type="radio" name="q2" id="q2-y"> Yes</label><label><input type="radio" name="q2" id="q2-n"> No</label></div>
      </fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Do you require sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    const on = (id: string) => (p.doc.querySelector(`#${id}`) as HTMLInputElement).checked;
    expect([on("q1-y"), on("q1-n"), on("q2-y"), on("q2-n")]).toEqual([false, true, false, false]);
  });

  it("ticks the checkboxes after the question in a section that holds several checkbox questions (#1111)", async () => {
    const p = page(`<fieldset><legend>Additional questions</legend>
      <div><p>Which languages do you speak?</p>
        <label><input type="checkbox" id="en"> English</label><label><input type="checkbox" id="lang-o"> Other</label></div>
      <div><p>Where did you hear about us?</p>
        <label><input type="checkbox" id="li"> LinkedIn</label><label><input type="checkbox" id="src-o"> Other</label></div>
      </fieldset>`);
    const log = await p.fill({
      steps: [
        { prompt: "Where did you hear about us?", kind: "choice", content: "Other", options: ["LinkedIn", "Other"] },
        { prompt: "Which languages do you speak?", kind: "choice", content: "English", options: ["English", "Other"] },
      ],
    });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    const on = (id: string) => (p.doc.querySelector(`#${id}`) as HTMLInputElement).checked;
    expect([on("en"), on("lang-o"), on("li"), on("src-o")]).toEqual([true, false, false, true]);
  });

  it("ticks the checkboxes after the question when the section has no block per question (#1111)", async () => {
    const p = page(`<fieldset><legend>Additional questions</legend>
      <p>Which languages do you speak?</p>
        <label><input type="checkbox" id="en"> English</label><label><input type="checkbox" id="lang-o"> Other</label>
      <p>Where did you hear about us?</p>
        <label><input type="checkbox" id="li"> LinkedIn</label><label><input type="checkbox" id="src-o"> Other</label>
      </fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Where did you hear about us?", kind: "choice", content: "Other", options: ["LinkedIn", "Other"] }] });
    expect(r.ok).toBe(true);
    const on = (id: string) => (p.doc.querySelector(`#${id}`) as HTMLInputElement).checked;
    expect([on("lang-o"), on("src-o")]).toEqual([false, true]);
  });

  it("prefers the group whose legend starts with the question over a later one that quotes it (#1044)", async () => {
    const p = page(`<fieldset><legend>Do you require sponsorship? (required)</legend>
      <label><input type="radio" name="a" id="a-y"> Yes</label><label><input type="radio" name="a" id="a-n"> No</label></fieldset>
      <fieldset><legend>If you answered Yes to "Do you require sponsorship?", which visa?</legend>
      <label><input type="checkbox" id="h1b"> H-1B</label><label><input type="checkbox" id="none"> No</label></fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Do you require sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    const on = (id: string) => (p.doc.querySelector(`#${id}`) as HTMLInputElement).checked;
    expect([on("a-n"), on("none")]).toEqual([true, false]);
  });

  it("checks the radio group named by the question, not a later \"If other\" box whose label holds it (#952)", async () => {
    const p = page(`<fieldset><legend>How did you hear about us?</legend>
        <label><input type="radio" name="src" id="li"> LinkedIn</label><label><input type="radio" name="src" id="ot"> Other</label></fieldset>
      <label for="other">If other, how did you hear about us?</label><input id="other">`);
    const [r] = await p.fill({ steps: [{ prompt: "How did you hear about us?", kind: "choice", content: "LinkedIn", options: ["LinkedIn", "Other"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#li") as HTMLInputElement).checked).toBe(true);
    expect(p.value("#other")).toBe("");
  });

  it("still types a text answer into the box whose label holds the question (#952)", async () => {
    const p = page(`<fieldset><legend>How did you hear about us?</legend>
        <label><input type="radio" name="src" id="li"> LinkedIn</label></fieldset>
      <label for="other">If other, how did you hear about us?</label><input id="other">`);
    const [r] = await p.fill({ steps: [{ prompt: "If other, how did you hear about us?", kind: "text", content: "A friend", required: true }] });
    expect(r).toMatchObject({ ok: true, how: "typed" });
    expect(p.value("#other")).toBe("A friend");
  });

  it("checks the radio labeled with the question and the option the answer means (#773)", async () => {
    const p = page(`<span id="q9">Can you work onsite? *</span>
      <input type="radio" name="w" id="w-y" aria-labelledby="q9 l1"><span id="l1">Yes</span>
      <input type="radio" name="w" id="w-n" aria-labelledby="q9 l2"><span id="l2">No</span>`);
    const steps = [{ prompt: "Can you work onsite?", kind: "choice", content: "No, I work remotely", options: ["Yes", "No"] }];
    expect(await p.probe({ steps })).toEqual({ score: 1 });
    const [r] = await p.fill({ steps });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#w-n") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#w-y") as HTMLInputElement).checked).toBe(false);
  });

  it.each(["✱", "(required)", "(optional)", "(Optional)"])("checks a question-labeled radio marked %s (#1160, #1769)", async (mark) => {
    const p = page(`<span id="q9">Can you work onsite? ${mark}</span>
      <input type="radio" name="w" id="w-y" aria-labelledby="q9 l1"><span id="l1">Yes</span>
      <input type="radio" name="w" id="w-n" aria-labelledby="q9 l2"><span id="l2">No</span>`);
    const steps = [{ prompt: "Can you work onsite?", kind: "choice", content: "No", options: ["Yes", "No"] }];
    const [r] = await p.fill({ steps });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#w-n") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#w-y") as HTMLInputElement).checked).toBe(false);
  });

  it("checks a radio in a group named by aria-labelledby whose question sits outside it (#951)", async () => {
    const p = page(`<label id="q-auth">Are you legally authorized to work in the United States?</label>
      <div role="radiogroup" aria-labelledby="q-auth">
        <label><input type="radio" name="auth" id="y"> Yes</label><label><input type="radio" name="auth" id="n"> No</label>
      </div>`);
    const steps = [{ prompt: "Are you legally authorized to work in the United States?", kind: "choice", content: "Yes", options: ["Yes", "No"], required: true }];
    expect(await p.probe({ steps })).toEqual({ score: 1 });
    const [r] = await p.fill({ steps });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#y") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#n") as HTMLInputElement).checked).toBe(false);
  });

  it("never clicks a question-labeled radio the answer doesn't name (#773)", async () => {
    const p = page(`<span id="q">Preferred office</span>
      <input type="radio" name="o" id="o1" aria-labelledby="q l1"><span id="l1">Austin</span>`);
    const log = await p.fill({
      steps: [
        { prompt: "Preferred office", kind: "choice", content: "Remote", options: ["Austin"] },
        { prompt: "Preferred office", kind: "choice", content: "Denver", options: ["Austin", "Denver"] },
      ],
    });
    expect(log).toMatchObject([{ ok: false, how: "answer matches no option" }, { ok: false, how: "option not found: Denver" }]);
    expect((p.doc.querySelector("#o1") as HTMLInputElement).checked).toBe(false);
  });

  it("ticks one radio in a group, the first line that lands, like the worker (#773)", async () => {
    const p = page(`<fieldset><legend>Work arrangement</legend>
      <label><input type="radio" name="a" id="a-r"> Remote</label><label><input type="radio" name="a" id="a-h"> Hybrid</label></fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Work arrangement", kind: "choice", content: "Remote\nHybrid", options: ["Remote", "Hybrid"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#a-r") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#a-h") as HTMLInputElement).checked).toBe(false);
  });

  it("checks every line of a select-all answer, matching a prefix either way, and leaves the rest", async () => {
    const options = ["Figma", "Sketch", "Adobe Creative Suite", "Framer"];
    const p = page(`<div role="group"><span>Which tools do you use?</span>
      ${options.map((o, i) => `<label><input type="checkbox" id="c${i}"> ${o}</label>`).join("")}</div>`);
    const content = "Figma\nAdobe\nFramer";
    const [r] = await p.fill({ steps: [{ prompt: "Which tools do you use?", kind: "choice", content, options }] });
    expect(r).toMatchObject({ ok: true, how: "checked 3" });
    const checked = options.filter((_, i) => (p.doc.querySelector(`#c${i}`) as HTMLInputElement).checked);
    expect(checked).toEqual(["Figma", "Adobe Creative Suite", "Framer"]);
    // Same picks as the server's rule (src/lib/application/fillPlan.ts).
    expect(checked).toEqual(pickOptions(content, options));
  });

  it("ticks the closest option, not a shorter one that shares a prefix (#632)", async () => {
    const options = ["No", "None of the above"];
    const p = page(`<fieldset><legend>Do any of these apply?</legend>
      ${options.map((o, i) => `<label><input type="checkbox" id="c${i}"> ${o}</label>`).join("")}</fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Do any of these apply?", kind: "choice", content: "None", options }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#c0") as HTMLInputElement).checked).toBe(false);
    expect((p.doc.querySelector("#c1") as HTMLInputElement).checked).toBe(true);
    expect(pickOptions("None", options)).toEqual(["None of the above"]);
  });

  it("puts \"No\" on a box whose label says more after No, not on \"None of the above\" (#1181)", async () => {
    const p = page(`<fieldset><legend>Are you a protected veteran?</legend>
      <label><input type="checkbox" id="c0"> None of the above</label>
      <label><input type="checkbox" id="c1"> No <small>(I am not a protected veteran)</small></label></fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Are you a protected veteran?", kind: "choice", content: "No", options: ["None of the above", "No"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect((p.doc.querySelector("#c0") as HTMLInputElement).checked).toBe(false);
    expect((p.doc.querySelector("#c1") as HTMLInputElement).checked).toBe(true);
  });

  it("ticks nothing when no line of the answer matches an option", async () => {
    const p = page(`<fieldset><legend>Preferred office</legend><label><input type="radio" name="o" id="o1"> Austin</label></fieldset>`);
    const [r] = await p.fill({ steps: [{ prompt: "Preferred office", kind: "choice", content: "Remote", options: ["Austin"] }] });
    expect(r).toMatchObject({ ok: false, how: "answer matches no option" });
    expect((p.doc.querySelector("#o1") as HTMLInputElement).checked).toBe(false);
  });

  it("ticks a lone labeled checkbox on any yes, by the same rule as the server (#669, #1824, #2426)", async () => {
    const answers = ["Yes, I agree", "I acknowledge", "I certify", "No", "", "I do not agree", "Agreed", "I have read and agree", "I understand", "I have read and understand", "I authorize", "I attest", "I have read, understood and agree", "I declare", "I give my consent", "I have read, understand and agree"];
    const p = page(answers.map((_, i) => `<label><input type="checkbox" id="b${i}"> Consent ${i}</label>`).join(""));
    const log = await p.fill({ steps: answers.map((content, i) => ({ prompt: `Consent ${i}`, kind: "text", content, required: false })) });
    const ticked = answers.map((_, i) => (p.doc.querySelector(`#b${i}`) as HTMLInputElement).checked);
    expect(ticked).toEqual([true, true, true, false, false, false, true, true, true, true, true, true, true, true, true, true]);
    expect(ticked).toEqual(answers.map(checksBox));
    expect(log.map((l) => l.how)).toEqual(["checked", "checked", "checked", "left unchecked", "left unchecked", "left unchecked", "checked", "checked", "checked", "checked", "checked", "checked", "checked", "checked", "checked", "checked"]);
  });

  it("never unticks a box whose label only holds a text answer's question (#1112)", async () => {
    const p = page(`<div><span>LinkedIn Profile</span><input name="li"></div>
      <label><input type="checkbox" id="none" checked> I don't have a LinkedIn profile</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "LinkedIn Profile", kind: "text", content: "https://linkedin.com/in/someone", required: false }] });
    expect(r).toMatchObject({ ok: false, how: "field not found" });
    expect((p.doc.querySelector("#none") as HTMLInputElement).checked).toBe(true);
  });

  it("still answers a box whose label holds the question with a yes or a no (#1112)", async () => {
    const p = page(`<label><input type="checkbox" id="c"> I give my consent to be contacted</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "consent to be contacted", kind: "text", content: "Yes", required: false }] });
    expect(r).toMatchObject({ ok: true, how: "checked" });
    expect(["Yes", "No", "", "false", "https://x.com", "N/A"].map(answersBox)).toEqual([true, true, true, true, false, false]);
  });

  it("unticks a box the site ticked ahead when the answer is no (#788)", async () => {
    const p = page(`<label><input type="checkbox" id="alerts" checked> Send me job alerts</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "Send me job alerts", kind: "text", content: "No", required: false }] });
    expect(r).toMatchObject({ ok: true, how: "left unchecked" });
    expect((p.doc.querySelector("#alerts") as HTMLInputElement).checked).toBe(false);
  });

  it("reports a required checkbox it can't tick or can't find (#669)", async () => {
    const p = page(`<input type="checkbox" id="pp" aria-label="I agree to the privacy policy">`);
    const log = await p.fill({
      steps: [
        { prompt: "I agree to the privacy policy", kind: "text", content: "No", required: true },
        { prompt: "I certify the above is true", kind: "text", content: "Yes", required: true },
      ],
    });
    expect(log.map((l) => [l.ok, l.how])).toEqual([
      [false, "answer is not a yes"],
      [false, "field not found"],
    ]);
    expect((p.doc.querySelector("#pp") as HTMLInputElement).checked).toBe(false);
  });

  it("ticks a lone checkbox for a Yes/No choice step, like the worker (#940)", async () => {
    const p = page(`<label><input type="checkbox" id="pp"> I consent to the privacy policy</label><label><input type="checkbox" id="ml"> Add me to the mailing list</label>`);
    const log = await p.fill({
      steps: [
        { prompt: "I consent to the privacy policy", kind: "choice", content: "Yes", options: ["Yes", "No"], required: true },
        { prompt: "Add me to the mailing list", kind: "choice", content: "No", options: ["Yes", "No"], required: false },
      ],
    });
    expect(log.map((l) => [l.ok, l.how])).toEqual([
      [true, "checked"],
      [true, "left unchecked"],
    ]);
    expect((p.doc.querySelector("#pp") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#ml") as HTMLInputElement).checked).toBe(false);
  });

  // Each box labeled with the question and its option (#1091).
  const asked = (q: string, opts: string[]) =>
    `<fieldset><legend>${q}</legend><span id="q">${q}</span>${opts.map((o, i) => `<input type="checkbox" id="b${i}" aria-labelledby="q l${i}"><span id="l${i}">${o}</span>`).join("")}</fieldset>`;
  const ticked = (p: ReturnType<typeof page>, n: number) => Array.from({ length: n }, (_, i) => (p.doc.querySelector(`#b${i}`) as HTMLInputElement).checked);

  it("checks the option the answer means when each box is labeled question + option (#1091)", async () => {
    const p = page(asked("Are you 18 or older?", ["No", "Yes"]));
    const [r] = await p.fill({ steps: [{ prompt: "Are you 18 or older?", kind: "choice", content: "Yes", options: ["No", "Yes"], required: true }] });
    expect(r.ok).toBe(true);
    expect(ticked(p, 2)).toEqual([false, true]);
  });

  it.each(["(required)", "✱"])("checks the option when the question in each box's label ends in %s (#1179)", async (mark) => {
    const p = page(asked(`Are you 18 or older? ${mark}`, ["No", "Yes"]));
    const [r] = await p.fill({ steps: [{ prompt: "Are you 18 or older?", kind: "choice", content: "Yes", options: ["No", "Yes"], required: true }] });
    expect(r.ok).toBe(true);
    expect(ticked(p, 2)).toEqual([false, true]);
  });

  it("checks a multi-select option labeled question + option (#1091)", async () => {
    const p = page(asked("Which days can you work?", ["Weekdays", "Weekends"]));
    const [r] = await p.fill({ steps: [{ prompt: "Which days can you work?", kind: "choice", content: "Weekends", options: ["Weekdays", "Weekends"] }] });
    expect(r.ok).toBe(true);
    expect(ticked(p, 2)).toEqual([false, true]);
  });

  // The same boxes with no fieldset or group around them; the worker fills these since #1209 (#1369).
  const loose = (q: string, opts: string[]) =>
    `<span id="q">${q}</span>${opts.map((o, i) => `<input type="checkbox" id="b${i}" aria-labelledby="q l${i}"><span id="l${i}">${o}</span>`).join("")}`;

  it.each([
    ["Yes", [false, true]],
    ["No", [true, false]],
  ])("checks the %s box labeled question + option with no group around it (#1369)", async (answer, want) => {
    const p = page(loose("Are you 18 or older?", ["No", "Yes"]));
    const [r] = await p.fill({ steps: [{ prompt: "Are you 18 or older?", kind: "choice", content: answer, options: ["No", "Yes"], required: true }] });
    expect(r).toMatchObject({ ok: true, how: "checked 1" });
    expect(ticked(p, 2)).toEqual(want);
  });

  it("checks every line of a multi-select answer labeled question + option with no group (#1369)", async () => {
    const p = page(loose("Which days can you work? (required)", ["Weekdays", "Weekends", "Nights"]));
    const [r] = await p.fill({ steps: [{ prompt: "Which days can you work?", kind: "choice", content: "Weekdays\nNights", options: ["Weekdays", "Weekends", "Nights"] }] });
    expect(r).toMatchObject({ ok: true, how: "checked 2" });
    expect(ticked(p, 3)).toEqual([true, false, true]);
  });

  it("reports an answer that is none of the loose boxes' options, and ticks nothing (#1369)", async () => {
    const p = page(loose("Are you 18 or older?", ["No", "Yes"]));
    const [r] = await p.fill({ steps: [{ prompt: "Are you 18 or older?", kind: "choice", content: "Maybe", options: ["No", "Yes"], required: true }] });
    expect(r.ok).toBe(false);
    expect(ticked(p, 2)).toEqual([false, false]);
  });

  it("does not untick a lone checkbox that is already ticked", async () => {
    const p = page(`<label><input type="checkbox" id="t" checked> I agree to the terms</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "I agree to the terms", kind: "text", content: "Yes" }] });
    expect(r).toMatchObject({ ok: true, how: "checked" });
    expect((p.doc.querySelector("#t") as HTMLInputElement).checked).toBe(true);
  });

  it("does not uncheck a box that is already checked", async () => {
    const p = page(`<fieldset><legend>Agree to terms</legend><label><input type="checkbox" id="t" checked> I agree</label></fieldset>`);
    await p.fill({ steps: [{ prompt: "Agree to terms", kind: "choice", content: "I agree", options: ["I agree"] }] });
    expect((p.doc.querySelector("#t") as HTMLInputElement).checked).toBe(true);
  });
});

/** A react-select style picker: the list renders on mousedown; clicking an option sets the visible value. */
function combobox(w: JSDOM["window"], id: string, options: string[], multi = false) {
  const input = w.document.getElementById(id) as HTMLInputElement;
  input.addEventListener("mousedown", () => {
    const list = w.document.createElement("div");
    list.id = `${id}-list`;
    list.setAttribute("role", "listbox");
    if (multi) list.setAttribute("aria-multiselectable", "true");
    for (const o of options) {
      const el = w.document.createElement("div");
      el.setAttribute("role", "option");
      el.textContent = o;
      el.addEventListener("click", () => {
        input.dataset.picked = multi && input.dataset.picked ? `${input.dataset.picked},${o}` : o;
        list.remove();
      });
      list.append(el);
    }
    w.document.body.append(list);
  });
}

describe("extension fill: character limits (#1421)", () => {
  it("reports an answer longer than a textarea's maxlength as not filled", async () => {
    const p = page(`<label for="t">Why us?</label><textarea id="t" maxlength="20"></textarea><span>0/20</span>`);
    const [row] = await p.fill({ steps: [{ prompt: "Why us?", kind: "text", content: "A".repeat(50) }] });
    expect(row).toMatchObject({ ok: false, how: "answer is 50 characters, the field takes 20" });
  });

  it("reports an answer longer than an input's maxlength as not filled", async () => {
    const p = page(`<label for="c">City</label><input id="c" maxlength="5">`);
    const [row] = await p.fill({ steps: [{ prompt: "City", kind: "text", content: "Brooklyn" }] });
    expect(row).toMatchObject({ ok: false, how: "answer is 8 characters, the field takes 5" });
  });

  it("types an answer that fits, and a field with no limit", async () => {
    const p = page(`<label for="t">Why us?</label><textarea id="t" maxlength="20"></textarea><label for="u">Anything else?</label><textarea id="u"></textarea>`);
    const log = await p.fill({ steps: [{ prompt: "Why us?", kind: "text", content: "Short answer" }, { prompt: "Anything else?", kind: "text", content: "B".repeat(500) }] });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    expect(p.value("#t")).toBe("Short answer");
  });
});

describe("extension fill: Lever questions with no fieldset (#1419)", () => {
  const form = `<ul><li class="application-question custom-question"><div class="application-label"><div class="text">Are you authorized to work in the US?<span class="required">✱</span></div></div><div class="application-field"><ul data-qa="multiple-choice"><li><label><input type="radio" id="f0-0" name="cards[a][f0]" value="Yes"><span>Yes</span></label></li><li><label><input type="radio" id="f0-1" name="cards[a][f0]" value="No"><span>No</span></label></li></ul></div></li><li class="application-question custom-question"><div class="application-label"><div class="text">Do you require sponsorship?<span class="required">✱</span></div></div><div class="application-field"><ul data-qa="multiple-choice"><li><label><input type="radio" id="f1-0" name="cards[a][f1]" value="Yes"><span>Yes</span></label></li><li><label><input type="radio" id="f1-1" name="cards[a][f1]" value="No"><span>No</span></label></li></ul></div></li><li class="application-question custom-question"><div class="application-label"><div class="text">Which areas interest you?<span class="required">✱</span></div></div><div class="application-field"><ul data-qa="checkboxes"><li><label><input type="checkbox" id="f2-0" name="cards[a][f2]" value="Research"><span>Research</span></label></li><li><label><input type="checkbox" id="f2-1" name="cards[a][f2]" value="Design systems"><span>Design systems</span></label></li><li><label><input type="checkbox" id="f2-2" name="cards[a][f2]" value="Prototyping"><span>Prototyping</span></label></li></ul></div></li></ul>`;
  const checked = (doc: Document) => [...doc.querySelectorAll("input:checked")].map((e) => e.id);

  it("checks the radio under a plain heading, not the next question's", async () => {
    const p = page(form);
    const log = await p.fill({ steps: [
      { prompt: "Are you authorized to work in the US?", kind: "choice", content: "Yes", options: ["Yes", "No"] },
      { prompt: "Do you require sponsorship?", kind: "choice", content: "No", options: ["Yes", "No"] },
    ] });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    expect(checked(p.doc)).toEqual(["f0-0", "f1-1"]);
  });

  it("ticks the checkboxes the answer means", async () => {
    const p = page(form);
    const [row] = await p.fill({ steps: [{ prompt: "Which areas interest you?", kind: "choice", content: "Research\nPrototyping", options: ["Research", "Design systems", "Prototyping"] }] });
    expect(row).toMatchObject({ ok: true, how: "checked 2" });
    expect(checked(p.doc)).toEqual(["f2-0", "f2-2"]);
    expect(await p.probe({ steps: [{ prompt: "Which areas interest you?", kind: "choice" }] })).toEqual({ score: 1 });
  });

  it("never borrows boxes from further up the form for a heading whose own block has a text field", async () => {
    const p = page(`<div><div class="q"><div class="text">Preferred start date</div><input id="d"></div><div><label><input type="radio" name="x" id="x0">Yes</label></div></div>`);
    const [row] = await p.fill({ steps: [{ prompt: "Preferred start date", kind: "choice", content: "Yes", options: ["Yes"] }] });
    expect(row.ok).toBe(false);
    expect(checked(p.doc)).toEqual([]);
  });
});

describe("extension fill: custom dropdowns", () => {
  it("opens a Workday dropdown, a button with aria-haspopup=listbox, and picks the option (#1420)", async () => {
    const p = page(`<label for="b">Phone Device Type<abbr title="required">*</abbr></label><button type="button" id="b" aria-haspopup="listbox">Select One</button>`);
    combobox(p.w, "b", ["Landline", "Mobile"]);
    const [row] = await p.fill({ steps: [{ prompt: "Phone Device Type", kind: "choice", content: "Mobile", options: ["Landline", "Mobile"] }] });
    expect(row).toMatchObject({ ok: true, how: "picked option" });
    expect((p.doc.getElementById("b") as HTMLElement).dataset.picked).toBe("Mobile");
    expect(await p.probe({ steps: [{ prompt: "Phone Device Type", kind: "choice" }] })).toEqual({ score: 1 });
  });

  it("never types into a Workday dropdown, even for a text step", async () => {
    const p = page(`<label for="b">State</label><button type="button" id="b" aria-haspopup="listbox">Select One</button>`);
    combobox(p.w, "b", ["New Jersey", "New York"]);
    const [row] = await p.fill({ steps: [{ prompt: "State", kind: "text", content: "New York" }] });
    expect(row).toMatchObject({ ok: true, how: "picked option" });
    expect((p.doc.getElementById("b") as HTMLElement).textContent).toBe("Select One");
    expect((p.doc.getElementById("b") as HTMLElement).dataset.picked).toBe("New York");
  });

  it("still leaves a plain button alone", async () => {
    const p = page(`<label for="b">State</label><button type="button" id="b">Upload</button>`);
    const [row] = await p.fill({ steps: [{ prompt: "State", kind: "text", content: "New York" }] });
    expect(row).toMatchObject({ ok: false, how: "field not found" });
  });

  it("opens a combobox with a real-looking click and picks the matching option", async () => {
    const p = page(`<label for="loc">Which office?</label><input id="loc" role="combobox">`);
    combobox(p.w, "loc", ["Austin", "New York", "Remote"]);
    const [r] = await p.fill({ steps: [{ prompt: "Which office?", kind: "choice", content: "New York", options: ["Austin", "New York", "Remote"] }] });
    expect(r).toMatchObject({ ok: true, how: "picked option" });
    expect((p.doc.querySelector("#loc") as HTMLInputElement).dataset.picked).toBe("New York");
  });

  it("picks the option at a word boundary, not a longer word that starts the same (#644)", async () => {
    const p = page(`<label for="vet">Veteran status</label><input id="vet" role="combobox">`);
    combobox(p.w, "vet", ["Not applicable", "No, I am not a protected veteran", "Yes"]);
    const [r] = await p.fill({ steps: [{ prompt: "Veteran status", kind: "choice", content: "No" }] });
    expect(r).toMatchObject({ ok: true, how: "picked option" });
    expect((p.doc.querySelector("#vet") as HTMLInputElement).dataset.picked).toBe("No, I am not a protected veteran");
  });

  it("gives up with a reason when the answer isn't in the list", async () => {
    const p = page(`<label for="loc">Which office?</label><input id="loc" role="combobox">`);
    combobox(p.w, "loc", ["Austin"]);
    const [r] = await p.fill({ steps: [{ prompt: "Which office?", kind: "choice", content: "Denver" }] });
    expect(r).toMatchObject({ ok: false, how: "option not in the list" });
  }, 10_000);

  it("picks every line of the answer on a multi-select dropdown (#1126)", async () => {
    const p = page(`<label for="loc">Which offices?</label><input id="loc" role="combobox">`);
    combobox(p.w, "loc", ["Austin", "Boston", "Remote"], true);
    const [r] = await p.fill({ steps: [{ prompt: "Which offices?", kind: "choice", content: "Boston\nRemote", options: ["Austin", "Boston", "Remote"] }] });
    expect(r).toMatchObject({ ok: true, how: "picked 2 options" });
    expect((p.doc.querySelector("#loc") as HTMLInputElement).dataset.picked).toBe("Boston,Remote");
  });

  it("a one-choice dropdown takes the first line and reports the rest not filled (#1126)", async () => {
    const p = page(`<label for="loc">Which offices?</label><input id="loc" role="combobox">`);
    combobox(p.w, "loc", ["Austin", "Boston", "Remote"]);
    const [r] = await p.fill({ steps: [{ prompt: "Which offices?", kind: "choice", content: "Boston\nRemote" }] });
    expect(r).toMatchObject({ ok: false, how: "one choice only, not filled: Remote" });
    expect((p.doc.querySelector("#loc") as HTMLInputElement).dataset.picked).toBe("Boston");
  });

  it("types one line, never the whole answer, when the list doesn't show it (#1126)", async () => {
    const p = page(`<label for="loc">Which offices?</label><input id="loc" role="combobox">`);
    const typed: string[] = [];
    p.doc.querySelector("#loc")!.addEventListener("input", (e) => typed.push((e.target as HTMLInputElement).value));
    const [r] = await p.fill({ steps: [{ prompt: "Which offices?", kind: "choice", content: "Boston\nRemote" }] });
    expect(r).toMatchObject({ ok: false, how: "list didn't open: Boston" });
    expect(typed).toEqual(["Boston"]);
  }, 10_000);

  it("sets the phone's own country picker to United States, not the Minor Outlying Islands", async () => {
    const p = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><input id="cc" role="combobox">`);
    combobox(p.w, "cc", ["United Kingdom", "United States Minor Outlying Islands", "United States"]);
    const log = await p.fill({ steps: [text("Phone", "555-0100")] });
    expect(log[1]).toEqual({ prompt: "Phone country", ok: true, how: "picked option" });
    expect((p.doc.querySelector("#cc") as HTMLInputElement).dataset.picked).toBe("United States");
  });

  it("sets the phone's picker to the country the packet names (#1794)", async () => {
    const p = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><input id="cc" role="combobox">`);
    combobox(p.w, "cc", ["United States", "United Kingdom +44"]);
    const log = await p.fill({ steps: [text("Phone", "+44 20 7946 0958")], phoneCountry: "United Kingdom" });
    expect(log[1]).toEqual({ prompt: "Phone country", ok: true, how: "picked option" });
    expect((p.doc.querySelector("#cc") as HTMLInputElement).dataset.picked).toBe("United Kingdom +44");
  });

  it("sets the phone's picker when a flag or dial code leads the country (#2741)", async () => {
    const p = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><input id="cc" role="combobox">`);
    combobox(p.w, "cc", ["🇺🇸 United States +1", "🇬🇧 United Kingdom +44"]);
    const log = await p.fill({ steps: [text("Phone", "+44 20 7946 0958")], phoneCountry: "United Kingdom" });
    expect(log[1]).toEqual({ prompt: "Phone country", ok: true, how: "picked option" });
    expect((p.doc.querySelector("#cc") as HTMLInputElement).dataset.picked).toBe("🇬🇧 United Kingdom +44");
    const opts = `<option value="us">+1 United States</option><option value="de">+49 Germany</option>`;
    const q = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><select id="cc">${opts}</select>`);
    const sel = await q.fill({ steps: [text("Phone", "+49 30 123456")], phoneCountry: "Germany" });
    expect(sel[1]).toEqual({ prompt: "Phone country", ok: true, how: "selected" });
    expect(q.value("#cc")).toBe("de");
  });

  it("selects the packet's country in a native <select>, and says so when it isn't there (#1794)", async () => {
    const opts = `<option value="us">United States</option><option value="de">Germany</option>`;
    const p = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><select id="cc">${opts}</select>`);
    const log = await p.fill({ steps: [text("Phone", "+49 30 123456")], phoneCountry: "Germany" });
    expect(log[1]).toEqual({ prompt: "Phone country", ok: true, how: "selected" });
    expect(p.value("#cc")).toBe("de");
    const q = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><select id="cc">${opts}</select>`);
    const miss = await q.fill({ steps: [text("Phone", "+33 1 23 45 67 89")], phoneCountry: "France" });
    expect(miss[1]).toEqual({ prompt: "Phone country", ok: false, how: "France not in the list" });
  });

  it("picks United States from a native country <select> next to the phone", async () => {
    const p = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label>
      <select id="cc"><option value="um">United States Minor Outlying Islands</option><option value="us">United States</option></select>`);
    const log = await p.fill({ steps: [text("Phone", "555-0100")] });
    expect(log[1]).toEqual({ prompt: "Phone country", ok: true, how: "selected" });
    expect(p.value("#cc")).toBe("us");
  });

  it("puts a Country answer in the question, not the phone's picker of the same name (#1498)", async () => {
    const opts = `<option value="">Select</option><option value="us">United States</option><option value="ca">Canada</option>`;
    const p = page(`<label for="ph">Phone</label>
      <label for="pcc">Country</label><select id="pcc">${opts}</select>
      <input id="ph" type="tel">
      <label for="loc">Location (City)</label><input id="loc">
      <label for="q1">Country</label><select id="q1">${opts}</select>`);
    const log = await p.fill({ steps: [text("Phone", "555-0100"), { prompt: "Country", kind: "choice", content: "Canada", options: ["United States", "Canada"], required: true }] });
    expect(p.value("#q1")).toBe("ca");
    expect(p.value("#pcc")).toBe("us");
    expect(log.find((r) => r.prompt === "Phone country")).toEqual({ prompt: "Phone country", ok: true, how: "selected" });
  });

  it("leaves the country alone when the form asks Country as its own question", async () => {
    const p = page(`<label for="ph">Phone</label><input id="ph"><label for="cc">Country</label><input id="cc">`);
    const log = await p.fill({ steps: [text("Phone", "555-0100"), text("Country", "Canada")] });
    expect(log.map((r) => r.prompt)).toEqual(["Phone", "Country"]);
    expect(p.value("#cc")).toBe("Canada");
  });
});

describe("extension fill: uploads", () => {
  const docx = (name: string) => ({ name, base64: Buffer.from("PK fake docx").toString("base64") });

  const both = [
    { prompt: "Resume/CV", kind: "file", itemKind: "resume", file: docx("Pat Lee - Acme Resume.docx") },
    { prompt: "Cover Letter", kind: "file", itemKind: "cover_letter", file: docx("Pat Lee - Acme Cover Letter.docx") },
  ];
  const fileName = (p: ReturnType<typeof page>, id: string) => (p.doc.getElementById(id) as unknown as { files: File[] }).files[0]?.name;

  // One section holds both uploads, so it holds both labels; the nearest label decides (#590).
  for (const [order, body] of [
    ["resume first", `<section><div><div><label>Resume/CV</label><input type="file" id="cv"></div></div><div><div><label>Cover Letter</label><input type="file" id="cl"></div></div></section>`],
    ["cover letter first", `<section><div><div><label>Cover Letter</label><input type="file" id="cl"></div></div><div><div><label>Resume/CV</label><input type="file" id="cv"></div></div></section>`],
  ])
    it(`puts the resume and cover letter in the inputs labeled for them, ${order} (#590)`, async () => {
      const p = page(body);
      const log = await p.fill({ steps: both });
      expect(log.map((r) => r.how)).toEqual(["uploaded .docx", "uploaded .docx"]);
      expect([fileName(p, "cv"), fileName(p, "cl")]).toEqual(["Pat Lee - Acme Resume.docx", "Pat Lee - Acme Cover Letter.docx"]);
    });

  it("never puts the letter over the resume in a combined Resume/Cover Letter upload (#1633)", async () => {
    const p = page(`<form><div><label for="f">Resume/Cover Letter *</label><input type="file" id="f"></div><div><label for="e">Email</label><input id="e"></div></form>`);
    const log = await p.fill({
      steps: [
        { prompt: "Resume/Cover Letter", kind: "file", itemKind: "resume", file: docx("Pat Lee - Acme Resume.docx") },
        { prompt: "Cover letter", kind: "file", itemKind: "cover_letter", content: "Dear team", file: docx("Pat Lee - Acme Cover Letter.docx") },
      ],
    });
    expect(fileName(p, "f")).toBe("Pat Lee - Acme Resume.docx");
    expect(log.map((r) => r.ok)).toEqual([true, false]);
  });

  it("starts each fill with every upload free, so a second fill can replace a file (#1633)", async () => {
    const p = page(`<div><label>Resume/CV</label><input type="file" id="cv"></div>`);
    await p.fill({ steps: [{ prompt: "Resume/CV", kind: "file", itemKind: "resume", file: docx("old.docx") }] });
    await p.fill({ steps: [{ prompt: "Resume/CV", kind: "file", itemKind: "resume", file: docx("new.docx") }] });
    expect(fileName(p, "cv")).toBe("new.docx");
  });

  it("types a cover letter into a one-line box with a space for each line break (#2500)", async () => {
    const p = page(`<form><div><label for="t">Cover Letter</label><input type="text" id="t"></div></form>`);
    const log = await p.fill({ steps: [{ prompt: "Cover Letter", kind: "file", itemKind: "cover_letter", content: "Dear team,\n\nI build design systems.\nThanks,\nAnn", file: docx("Letter.docx") }] });
    expect(p.value("#t")).toBe("Dear team, I build design systems. Thanks, Ann");
    expect(log[0].how).toBe("typed the letter");
  });

  it("types an answer on several lines into a one-line box with spaces, and into a text area as written (#2500)", async () => {
    const p = page(`<label for="a">Preferred locations</label><input id="a" type="text"><label for="b">Anything else</label><textarea id="b"></textarea>`);
    await p.fill({
      steps: [
        { prompt: "Preferred locations", kind: "text", content: "Boston\nRemote", required: true },
        { prompt: "Anything else", kind: "text", content: "Boston\nRemote", required: true },
      ],
    });
    expect(p.value("#a")).toBe("Boston Remote");
    expect(p.value("#b")).toBe("Boston\nRemote");
  });

  it("types a cover letter into its own text box, not a Portfolio upload (#1635)", async () => {
    const p = page(`<form><div><label for="cv">Resume</label><input type="file" id="cv"></div><div><label for="pf">Portfolio</label><input type="file" id="pf"></div><div><label for="t">Cover Letter</label><textarea id="t"></textarea></div></form>`);
    const log = await p.fill({
      steps: [
        { prompt: "Resume", kind: "file", itemKind: "resume", file: docx("Resume.docx") },
        { prompt: "Cover Letter", kind: "file", itemKind: "cover_letter", content: "Dear team,\nI build design systems.", file: docx("Letter.docx") },
      ],
    });
    expect(fileName(p, "pf")).toBeUndefined();
    expect((p.doc.getElementById("t") as unknown as { value: string }).value).toBe("Dear team,\nI build design systems.");
    expect(log[1].how).toBe("typed the letter");
  });

  it("falls back to the first input for the resume and the second for the letter", async () => {
    const p = page(`<input type="file" id="a"><input type="file" id="b">`);
    await p.fill({
      steps: [
        { prompt: "Attach", kind: "file", itemKind: "resume", file: docx("r.docx") },
        { prompt: "Attach another", kind: "file", itemKind: "cover_letter", file: docx("c.docx") },
      ],
    });
    const name = (id: string) => (p.doc.getElementById(id) as unknown as { files: File[] }).files[0]?.name;
    expect([name("a"), name("b")]).toEqual(["r.docx", "c.docx"]);
  });

  it("never puts the letter in a second upload labeled for another document, so that upload keeps its file (#2116)", async () => {
    const p = page(`<form><div><label for="cv">Resume/CV</label><input type="file" id="cv"></div><div><label for="tr">Transcript</label><input type="file" id="tr"></div></form>`);
    const log = await p.fill({
      steps: [
        { prompt: "Resume/CV", kind: "file", itemKind: "resume", required: true, file: docx("Resume.docx") },
        { prompt: "Cover letter", kind: "file", itemKind: "cover_letter", required: false, content: "Dear team", file: docx("Letter.docx") },
        { prompt: "Transcript", kind: "file", itemKind: "answer", required: true, file: docx("Transcript.docx") },
      ],
    });
    expect([fileName(p, "cv"), fileName(p, "tr")]).toEqual(["Resume.docx", "Transcript.docx"]);
    expect(log.map((r) => r.how)).toEqual(["uploaded .docx", "upload field not found", "uploaded .docx"]);
  });

  it("still puts the letter in a second upload with a general label (#2116)", async () => {
    const p = page(`<div><label for="cv">Resume/CV</label><input type="file" id="cv"></div><div><span>Additional documents</span><input type="file" id="ad"></div>`);
    await p.fill({
      steps: [
        { prompt: "Resume/CV", kind: "file", itemKind: "resume", file: docx("Resume.docx") },
        { prompt: "Cover letter", kind: "file", itemKind: "cover_letter", content: "Dear team", file: docx("Letter.docx") },
      ],
    });
    expect(fileName(p, "ad")).toBe("Letter.docx");
  });

  it("never puts another upload in the resume's input when its own label isn't found (#1030)", async () => {
    const p = page(`<div><label>Resume/CV</label><input type="file" id="cv"></div><div><span>Attach a file</span><input type="file" id="pf"></div>`);
    const log = await p.fill({
      steps: [
        { prompt: "Resume/CV", kind: "file", itemKind: "resume", file: docx("Resume.docx") },
        { prompt: "Writing sample", kind: "file", itemKind: "answer", file: docx("Writing sample.docx") },
      ],
    });
    expect(fileName(p, "cv")).toBe("Resume.docx");
    expect(log.map((r) => r.how)).toEqual(["uploaded .docx", "upload field not found"]);
  });

  it("types a cover letter into a text box when the form has no letter upload (#1292)", async () => {
    const p = page(`<div><label for="cv">Resume</label><input type="file" id="cv"></div><div><label for="t">Cover Letter</label><textarea id="t"></textarea></div>`);
    const log = await p.fill({
      steps: [
        { prompt: "Resume", kind: "file", itemKind: "resume", file: docx("Resume.docx") },
        { prompt: "Cover Letter", kind: "file", itemKind: "cover_letter", content: "Dear team,\nI build design systems.", file: docx("Letter.docx") },
      ],
    });
    expect(log.map((r) => r.how)).toEqual(["uploaded .docx", "typed the letter"]);
    expect((p.doc.getElementById("t") as HTMLTextAreaElement).value).toBe("Dear team,\nI build design systems.");
    expect(fileName(p, "cv")).toBe("Resume.docx");
  });

  it("says a typed letter is too long for a text box with a character limit (#2104)", async () => {
    const p = page(`<div><label for="cv">Resume</label><input type="file" id="cv"></div><div><label for="t">Cover Letter</label><textarea id="t" maxlength="2000"></textarea></div>`);
    const letter = "Dear team, ".repeat(220).trim();
    const fits = "Dear team,\nI build design systems.";
    const steps = (content: string) => [
      { prompt: "Resume", kind: "file", itemKind: "resume", file: docx("Resume.docx") },
      { prompt: "Cover Letter", kind: "file", itemKind: "cover_letter", content, file: docx("Letter.docx") },
    ];
    expect((await p.fill({ steps: steps(letter) }))[1]).toMatchObject({ ok: false, how: `answer is ${letter.length} characters, the field takes 2000` });
    expect((await p.fill({ steps: steps(fits) }))[1]).toMatchObject({ ok: true, how: "typed the letter" });
  });

  it("reports a missing file or a page with no upload field", async () => {
    const none = page(`<p>No uploads here</p>`);
    const [a] = await none.fill({ steps: [{ prompt: "Resume", kind: "file", itemKind: "resume", file: docx("r.docx") }] });
    expect(a.how).toBe("upload field not found");
    const some = page(`<input type="file">`);
    const [b] = await some.fill({ steps: [{ prompt: "Resume", kind: "file", itemKind: "resume" }] });
    expect(b.how).toBe("no file");
  });

  it("does not take the resume input when cover letter text is in the same wrapper (#913)", async () => {
    // A shared wrapper: the resume file input and "A cover letter is optional." text in the same section.
    const p = page(`<section><div><label>Resume/CV</label><input type="file" id="cv"></div><p>A cover letter is optional.</p></section>`);
    const log = await p.fill({
      steps: [
        { prompt: "Resume/CV", kind: "file", itemKind: "resume", file: docx("Pat Lee - Acme Resume.docx") },
        { prompt: "Cover Letter", kind: "file", itemKind: "cover_letter", file: docx("Pat Lee - Acme Cover Letter.docx") },
      ],
    });
    // The cover letter should not take the resume input. It has no upload box of its own and no text box
    // labeled "Cover Letter", so it reports not found.
    expect(log.find((r) => r.prompt === "Cover Letter")).toMatchObject({ ok: false, how: "upload field not found" });
    expect(log[0]).toMatchObject({ ok: true, how: "uploaded .docx" });
  });

  // The label sits beside the input's wrapper, not next to the input itself (#1067).
  const field = (label: string, id: string) => `<div class="field"><label>${label}</label><div class="up"><input type="file" id="${id}"></div></div>`;

  it("puts the cover letter in its own box when the label is beside the box's wrapper (#1067)", async () => {
    const p = page(field("Resume/CV", "cv") + field("Portfolio", "pf") + field("Cover Letter", "cl"));
    const log = await p.fill({
      steps: [both[0], { prompt: "Portfolio", kind: "file", itemKind: "answer", file: docx("Pat Lee - Portfolio.docx") }, both[1]],
    });
    expect(log.map((r) => r.how)).toEqual(["uploaded .docx", "uploaded .docx", "uploaded .docx"]);
    expect([fileName(p, "cv"), fileName(p, "pf"), fileName(p, "cl")]).toEqual(["Pat Lee - Acme Resume.docx", "Pat Lee - Portfolio.docx", "Pat Lee - Acme Cover Letter.docx"]);
  });

  // One box's input right under its label, another's two wrappers deeper (#1085).
  const deep = (label: string, id: string) => `<div class="field"><label>${label}</label><div><div><input type="file" id="${id}"></div></div></div>`;
  const shallow = (label: string, id: string) => `<div class="field"><label>${label}</label><input type="file" id="${id}"></div>`;

  it("puts the resume in its own deeper box, not a shallower cover letter box (#1085)", async () => {
    const p = page(`<div class="section">${shallow("Cover Letter", "cl")}${deep("Resume", "cv")}</div>`);
    const log = await p.fill({ steps: [{ ...both[0], prompt: "Resume" }, both[1]] });
    expect(log.map((r) => r.how)).toEqual(["uploaded .docx", "uploaded .docx"]);
    expect([fileName(p, "cv"), fileName(p, "cl")]).toEqual(["Pat Lee - Acme Resume.docx", "Pat Lee - Acme Cover Letter.docx"]);
  });

  it("puts a portfolio in its own deeper box, not the resume's (#1085)", async () => {
    const p = page(`<div class="section">${shallow("Resume", "cv")}${deep("Portfolio", "pf")}</div>`);
    await p.fill({ steps: [{ ...both[0], prompt: "Resume" }, { prompt: "Portfolio", kind: "file", itemKind: "answer", file: docx("Pat Lee - Portfolio.docx") }] });
    expect([fileName(p, "cv"), fileName(p, "pf")]).toEqual(["Pat Lee - Acme Resume.docx", "Pat Lee - Portfolio.docx"]);
  });

  it("still finds a box named by a sentence beside its wrapper (#1085)", async () => {
    const p = page(`<div><p>Please attach your portfolio here.</p><div><input type="file" id="pf"></div></div>`);
    const [r] = await p.fill({ steps: [{ prompt: "Portfolio", kind: "file", itemKind: "answer", file: docx("Pat Lee - Portfolio.docx") }] });
    expect(r).toMatchObject({ ok: true, how: "uploaded .docx" });
  });

  it("finds a lone cover letter box labeled beside its wrapper (#1067)", async () => {
    const p = page(field("Cover Letter", "cl"));
    const [r] = await p.fill({ steps: [both[1]] });
    expect(r).toMatchObject({ ok: true, how: "uploaded .docx" });
    expect(fileName(p, "cl")).toBe("Pat Lee - Acme Cover Letter.docx");
  });
});

describe("extension probe and submit watch", () => {
  it("scores a frame by how many steps it has a place for", async () => {
    const p = page(`<label for="fn">First Name</label><input id="fn"><input type="file">`);
    const steps = [text("First Name", "Pat"), text("Email", "x"), { prompt: "Resume", kind: "file", itemKind: "resume" }];
    expect(await p.probe({ steps })).toEqual({ score: 2 });
  });

  it("after Fill, a Submit click arms the watcher and the thank-you text is reported", async () => {
    const p = page(`<form><label for="fn">First Name</label><input id="fn"><button type="button" id="go">Submit application</button></form>`);
    await p.fill({ steps: [text("First Name", "Pat")] });
    (p.doc.getElementById("go") as HTMLButtonElement).click();
    expect(p.sent).toEqual([{ type: "lookout-armed", appId: "app-1" }]);
    const done = p.doc.createElement("p");
    done.textContent = "Thank you for applying to Acme!";
    p.doc.body.append(done);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.sent[1]).toMatchObject({ type: "lookout-thanks", appId: "app-1", text: "Thank you for applying" });
  });

  it("thank-you text already on the page doesn't count; a new one after Submit does (#784)", async () => {
    const p = page(`<p>Once your application has been received, a recruiter will reach out.</p><form><label for="fn">First Name</label><input id="fn"><button type="button" id="go">Submit application</button></form>`);
    await p.fill({ steps: [text("First Name", "Pat")] });
    (p.doc.getElementById("go") as HTMLButtonElement).click();
    const err = p.doc.createElement("p");
    err.textContent = "Please fix the errors above.";
    p.doc.body.append(err);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.sent).toEqual([{ type: "lookout-armed", appId: "app-1" }]);
    const done = p.doc.createElement("p");
    done.textContent = "Your application has been submitted.";
    p.doc.body.append(done);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.sent[1]).toMatchObject({ type: "lookout-thanks", appId: "app-1", text: "application has been submitted" });
  });

  it("a thank-you that replaces the page content is reported, even with posting text gone (#1290)", async () => {
    const p = page(`<div id="root"><p>Your application was submitted to the hiring team weekly.</p><form><label for="fn">First Name</label><input id="fn"><button type="button" id="go">Submit application</button></form></div>`);
    await p.fill({ steps: [text("First Name", "Pat")] });
    (p.doc.getElementById("go") as HTMLButtonElement).click();
    p.doc.getElementById("root")!.innerHTML = "<h1>Thank you for applying!</h1>";
    await new Promise((r) => setTimeout(r, 20));
    expect(p.sent[1]).toMatchObject({ type: "lookout-thanks", appId: "app-1", text: "Thank you for applying" });
  });

  it("a dollar answer in a number field fills its number (#1140)", async () => {
    const p = page(`<label for="s">Desired salary</label><input id="s" type="number">`);
    const log = await p.fill({ steps: [{ prompt: "Desired salary", kind: "text", content: "$165,000", required: true }] });
    expect(p.value("#s")).toBe("165000");
    expect(log[0]).toMatchObject({ ok: true, how: "typed" });
  });

  it("a number field reads a range's k on its first end, like the worker (#1254)", async () => {
    const p = page(`<label for="s">Desired salary</label><input id="s" type="number">`);
    const log = await p.fill({ steps: [{ prompt: "Desired salary", kind: "text", content: "$120-150k", required: true }] });
    expect(p.value("#s")).toBe("120000");
    expect(log[0]).toMatchObject({ ok: true, how: "typed" });
  });

  it("a number field reads the k of a range with £ on both ends, like the worker (#1771)", async () => {
    const p = page(`<label for="s">Desired salary</label><input id="s" type="number">`);
    const log = await p.fill({ steps: [{ prompt: "Desired salary", kind: "text", content: "£60 - £70k", required: true }] });
    expect(p.value("#s")).toBe("60000");
    expect(log[0]).toMatchObject({ ok: true, how: "typed" });
  });

  it("a number field reads a k after the number, like the worker (#1168)", async () => {
    const p = page(`<label for="s">Desired salary</label><input id="s" type="number">`);
    const log = await p.fill({ steps: [{ prompt: "Desired salary", kind: "text", content: "$165k", required: true }] });
    expect(p.value("#s")).toBe("165000");
    expect(log[0]).toMatchObject({ ok: true, how: "typed" });
  });

  for (const [content, want] of [
    ["7,5", "7.5"],
    ["1,5 years", "1.5"],
    ["$85,50 per hour", "85.50"],
    ["$150,000", "150000"],
  ])
    it(`a decimal comma is a decimal point: "${content}" goes in as ${want} (#2118)`, async () => {
      const p = page(`<label for="y">Years of experience</label><input id="y" type="number">`);
      await p.fill({ steps: [{ prompt: "Years of experience", kind: "text", content, required: true }] });
      expect(p.value("#y")).toBe(want);
    });

  it('a years field answered "18 months" gets 1.5, not 18 (#2311)', async () => {
    const p = page(`<label for="y">Years of experience</label><input id="y" type="number" step="any">`);
    await p.fill({ steps: [{ prompt: "Years of experience", kind: "text", content: "18 months", required: true }] });
    expect(p.value("#y")).toBe("1.5");
  });

  it('a years field answered "Since 2016" never gets 2016 (#2315)', async () => {
    const p = page(`<label for="y">Years of experience</label><input id="y" type="number" step="any">`);
    await p.fill({ steps: [{ prompt: "Years of experience", kind: "text", content: "Since 2016", required: true }] });
    expect(p.value("#y")).toBe(String(new Date().getFullYear() - 2016));
  });

  it("a graduation year field gets the year itself (#2427)", async () => {
    const p = page(`<label for="g">Expected graduation year</label><input id="g" type="number">`);
    await p.fill({ steps: [{ prompt: "Expected graduation year", kind: "text", content: "2027", required: true }] });
    expect(p.value("#g")).toBe("2027");
  });

  it('a years field answered "8 years and 6 months" gets 8.5, and "A year and a half" 1.5 (#2314)', async () => {
    for (const [content, want] of [["8 years and 6 months", "8.5"], ["A year and a half", "1.5"]]) {
      const p = page(`<label for="y">Years of experience</label><input id="y" type="number" step="any">`);
      await p.fill({ steps: [{ prompt: "Years of experience", kind: "text", content, required: true }] });
      expect(p.value("#y")).toBe(want);
    }
  });

  it("a number field with no number in the answer is not filled (#1140)", async () => {
    const p = page(`<label for="y">Years of experience</label><input id="y" type="number">`);
    const log = await p.fill({ steps: [{ prompt: "Years of experience", kind: "text", content: "Open to discuss", required: true }] });
    expect(p.value("#y")).toBe("");
    expect(log[0]).toMatchObject({ ok: false, how: "number field, answer has no number" });
  });

  for (const [content, want] of [
    ["12/01/2026", "2026-12-01"],
    ["December 1, 2026", "2026-12-01"],
    ["1 Dec 2026", "2026-12-01"],
    ["2026-12-01", "2026-12-01"],
    ["2026/12/01", "2026-12-01"],
    ["12/15/26", "2026-12-15"],
  ])
    it(`a date field gets "${content}" as yyyy-mm-dd (#1242)`, async () => {
      const p = page(`<label for="d">Earliest start date</label><input id="d" type="date">`);
      const log = await p.fill({ steps: [{ prompt: "Earliest start date", kind: "text", content, required: true }] });
      expect(p.value("#d")).toBe(want);
      expect(log[0]).toMatchObject({ ok: true, how: "typed" });
    });

  it("a date field with a day past the month's end gets the month's last day (#2021)", async () => {
    const p = page(`<label for="d">Earliest start date</label><input id="d" type="date">`);
    const log = await p.fill({ steps: [{ prompt: "Earliest start date", kind: "text", content: "2026-02-30", required: true }] });
    expect(p.value("#d")).toBe("2026-02-28");
    expect(log[0]).toMatchObject({ ok: true, how: "typed" });
  });

  it.each([
    ["month", "Graduation date", "May 2025", "2025-05"],
    ["month", "Available from", "2027-01-15", "2027-01"],
    ["datetime-local", "Earliest start", "January 15, 2027", "2027-01-15T00:00"],
  ])("a %s field labeled %s gets %s in its own format (#2498)", async (type, label, content, want) => {
    const p = page(`<label for="d">${label}</label><input id="d" type="${type}">`);
    const log = await p.fill({ steps: [{ prompt: label, kind: "text", content, required: true }] });
    expect(p.value("#d")).toBe(want);
    expect(log[0]).toMatchObject({ ok: true, how: "typed" });
  });

  it("a month field with no date in the answer is not filled (#2498)", async () => {
    const p = page(`<label for="d">Graduation date</label><input id="d" type="month">`);
    const log = await p.fill({ steps: [{ prompt: "Graduation date", kind: "text", content: "Open to discuss", required: true }] });
    expect(p.value("#d")).toBe("");
    expect(log[0]).toMatchObject({ ok: false, how: "date field, answer is not a date" });
  });

  it("a date field with no time in the answer is not filled (#1242, #2021)", async () => {
    const p = page(`<label for="d">Earliest start date</label><input id="d" type="date">`);
    const log = await p.fill({ steps: [{ prompt: "Earliest start date", kind: "text", content: "Open to discuss", required: true }] });
    expect(p.value("#d")).toBe("");
    expect(log[0]).toMatchObject({ ok: false, how: "date field, answer is not a date" });
  });

  it("a slider gets the answer's number, and one it can't hold is not filled (#2499)", async () => {
    const p = page(
      `<label for="a">Years of experience</label><input id="a" type="range" min="0" max="20"><label for="b">Years managing people</label><input id="b" type="range" min="0" max="20"><label for="c">How would you rate your SQL? (1-10)</label><input id="c" type="range" min="1" max="10" value="1">`,
    );
    const log = await p.fill({
      steps: [
        { prompt: "Years of experience", kind: "text", content: "7 years", required: true },
        { prompt: "Years managing people", kind: "text", content: "25", required: true },
        { prompt: "How would you rate your SQL? (1-10)", kind: "text", content: "8 out of 10", required: true },
      ],
    });
    expect(p.value("#a")).toBe("7");
    expect(log.map((l) => [l.ok, l.how])).toEqual([
      [true, "typed"],
      [false, "field rejected the answer"],
      [true, "typed"],
    ]);
    expect(p.value("#c")).toBe("8");
  });

  it("a colour field that changes the answer is not filled (#2499)", async () => {
    const p = page(`<label for="a">Favourite colour</label><input id="a" type="color"><label for="b">Brand colour</label><input id="b" type="color">`);
    const log = await p.fill({
      steps: [
        { prompt: "Favourite colour", kind: "text", content: "Blue", required: true },
        { prompt: "Brand colour", kind: "text", content: "#1A2B3C", required: true },
      ],
    });
    expect(log.map((l) => [l.ok, l.how])).toEqual([
      [false, "field rejected the answer"],
      [true, "typed"],
    ]);
  });

  it("a field that drops what was typed is never called typed (#1242)", async () => {
    const p = page(`<label for="t">Start time</label><input id="t" type="time">`);
    const log = await p.fill({ steps: [{ prompt: "Start time", kind: "text", content: "9am", required: true }] });
    expect(p.value("#t")).toBe("");
    expect(log[0]).toMatchObject({ ok: false, how: "field rejected the answer" });
  });

  it("a select inside its label is labeled by the label's words, not its options (#1398)", async () => {
    const p = page(`<label for="cc">Country code</label><input id="cc">
      <label>Country <select id="c"><option value="">Select</option><option value="ca">Canada</option><option value="us">United States</option></select></label>`);
    const log = await p.fill({ steps: [{ prompt: "Country", kind: "text", content: "Canada", required: true }] });
    expect(log[0]).toMatchObject({ ok: true });
    expect(p.value("#c")).toBe("ca");
    expect(p.value("#cc")).toBe("");
  });

  it("finds a phone Country select wrapped in its label (#1398)", async () => {
    const p = page(`<label for="ph">Phone</label><input id="ph" type="tel">
      <label>Country <select id="c"><option value="">Select</option><option value="ca">Canada</option><option value="us">United States</option></select></label>`);
    const log = await p.fill({ steps: [{ prompt: "Phone", kind: "text", content: "555 123 4567", required: true }] });
    expect(log.find((r) => r.prompt === "Phone country")).toMatchObject({ ok: true, how: "selected" });
    expect(p.value("#c")).toBe("us");
  });

  for (const legend of ["How did you hear about us? (required)", "How did you hear about us?✱", "How did you hear about us? (optional)"])
    it(`radio group "${legend}" beats the "If other" text box (#1150)`, async () => {
      const p = page(`<fieldset><legend>${legend}</legend>
          <label><input type="radio" name="src" id="li"> LinkedIn</label><label><input type="radio" name="src" id="ot"> Other</label></fieldset>
          <label for="o">If other, how did you hear about us?</label><input id="o">`);
      const log = await p.fill({ steps: [{ prompt: "How did you hear about us?", kind: "choice", content: "LinkedIn", options: ["LinkedIn", "Other"], required: true }] });
      expect(log[0]).toMatchObject({ ok: true, how: "checked 1" });
      expect((p.doc.getElementById("li") as HTMLInputElement).checked).toBe(true);
      expect(p.value("#o")).toBe("");
    });

  it('radio group "... (optional)" beats an "If other" text box placed before it (#2120)', async () => {
    const p = page(`<label for="o">If other, how did you hear about us?</label><input id="o">
        <fieldset><legend>How did you hear about us? (optional)</legend>
        <label><input type="radio" name="src" id="li"> LinkedIn</label><label><input type="radio" name="src" id="rf"> Referral</label></fieldset>`);
    await p.fill({ steps: [{ prompt: "How did you hear about us?", kind: "choice", content: "LinkedIn", options: ["LinkedIn", "Referral"], required: false }] });
    expect([(p.doc.getElementById("li") as HTMLInputElement).checked, p.value("#o")]).toEqual([true, ""]);
  });
});

describe("extension fill: button inputs are not fields (#1399)", () => {
  it.each(["button", "submit"])("never types into an input of type %s", async (type) => {
    const p = page(`<input type="${type}" id="b" value="Apply with LinkedIn" aria-label="Apply with LinkedIn">
      <label for="li">LinkedIn Profile URL</label><input id="li">`);
    await p.fill({ steps: [text("LinkedIn", "https://linkedin.com/in/pat")] });
    expect(p.value("#b")).toBe("Apply with LinkedIn");
    expect(p.value("#li")).toBe("https://linkedin.com/in/pat");
  });
});

describe("extension fill: a label made of separate elements (#1397)", () => {
  it("reads a label whose parts have no whitespace between them", async () => {
    const p = page(`<label><span>Website</span><span class="hint">Include https://</span><input id="w"></label>`);
    const [r] = await p.fill({ steps: [text("Website", "https://pat.dev")] });
    expect(r.ok).toBe(true);
    expect(p.value("#w")).toBe("https://pat.dev");
  });

  it("checks a question + option box whose label parts have no whitespace", async () => {
    const box = (id: string, o: string) => `<label><input type="checkbox" id="${id}"><span>Are you 18 or older?</span><span>${o}</span></label>`;
    const p = page(box("y", "Yes") + box("n", "No"));
    const [r] = await p.fill({ steps: [{ prompt: "Are you 18 or older?", kind: "choice", content: "Yes", options: ["Yes", "No"], required: true }] });
    expect(r.ok).toBe(true);
    expect((p.doc.querySelector("#y") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#n") as HTMLInputElement).checked).toBe(false);
  });
});

describe("extension fill: a checkbox that only mentions the question (#1407)", () => {
  it("answers the radio group named by the question, not the consent box beside it", async () => {
    const p = page(`<fieldset><legend>Gender</legend><label><input type="radio" name="g" id="m">Male</label><label><input type="radio" name="g" id="f">Female</label></fieldset>
      <label><input type="checkbox" id="c">I agree to share my gender for EEO reporting</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "Gender", kind: "choice", content: "Female", options: ["Male", "Female"], required: true }] });
    expect(r.ok).toBe(true);
    expect((p.doc.querySelector("#f") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#c") as HTMLInputElement).checked).toBe(false);
  });

  it("still ticks the box when no group asks the question", async () => {
    const p = page(`<label><input type="checkbox" id="c">I agree to share my gender for EEO reporting</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "Gender", kind: "choice", content: "Yes", options: ["Yes", "No"], required: true }] });
    expect(r.ok).toBe(true);
    expect((p.doc.querySelector("#c") as HTMLInputElement).checked).toBe(true);
  });
});

describe("extension fill: aria-labelledby and <label for> on the same radio (#1408)", () => {
  it("reads the question from aria-labelledby first and checks the option the answer means", async () => {
    const p = page(`<span id="q">Can you work onsite?</span>
      <input type="radio" name="o" id="y" aria-labelledby="q ly"><label id="ly" for="y">Yes</label>
      <input type="radio" name="o" id="n" aria-labelledby="q ln"><label id="ln" for="n">No</label>`);
    const [r] = await p.fill({ steps: [{ prompt: "Can you work onsite?", kind: "choice", content: "No", options: ["Yes", "No"], required: true }] });
    expect(r.ok).toBe(true);
    expect((p.doc.querySelector("#n") as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector("#y") as HTMLInputElement).checked).toBe(false);
  });
});

describe("extension fill: legend-less groups whose questions start the same (#1409)", () => {
  it("answers the group whose own question is the step, not the later one that extends it", async () => {
    const a = "Please confirm that you have read our policy about relocation";
    const p = page(`<fieldset><div>${a}</div><label><input type="radio" name="a" id="ay">Yes</label><label><input type="radio" name="a" id="an">No</label></fieldset>
      <fieldset><div>${a} benefits too *</div><label><input type="radio" name="b" id="by">Yes</label><label><input type="radio" name="b" id="bn">No</label></fieldset>`);
    const log = await p.fill({
      steps: [
        { prompt: a, kind: "choice", content: "Yes", options: ["Yes", "No"], required: true },
        { prompt: `${a} benefits too`, kind: "choice", content: "No", options: ["Yes", "No"], required: true },
      ],
    });
    expect(log.map((r) => r.ok)).toEqual([true, true]);
    const checked = (s: string) => (p.doc.querySelector(s) as HTMLInputElement).checked;
    expect([checked("#ay"), checked("#an"), checked("#by"), checked("#bn")]).toEqual([true, false, false, true]);
  });

  it("picks the group with the shortest question text that holds the step, even with a number before it", async () => {
    const a = "Please confirm that you have read our policy about relocation";
    const p = page(`<fieldset><div>1. ${a}</div><label><input type="radio" name="a" id="ay">Yes</label><label><input type="radio" name="a" id="an">No</label></fieldset>
      <fieldset><div>2. ${a} benefits too</div><label><input type="radio" name="b" id="by">Yes</label><label><input type="radio" name="b" id="bn">No</label></fieldset>`);
    const log = await p.fill({ steps: [{ prompt: a, kind: "choice", content: "Yes", options: ["Yes", "No"], required: true }] });
    expect(log.map((r) => r.ok)).toEqual([true]);
    const checked = (s: string) => (p.doc.querySelector(s) as HTMLInputElement).checked;
    expect([checked("#ay"), checked("#by")]).toEqual([true, false]);
  });
});
