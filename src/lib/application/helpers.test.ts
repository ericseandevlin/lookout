import { describe, expect, it } from "vitest";
import type { ApplicationReport } from "@/lib/db/schema";
import { safeDecode } from "@/lib/extension/match";
import { askedAs } from "./draft";
import { cleanPostingText, planOf } from "./evidence";
import { isWriting, WRITING_MS, type LetterSet } from "./letterStrategy";
import { confirmedMaster } from "./masterCheck";
import { postingBody, postingTitle } from "./posting";
import { sameOptions } from "./saved";

// Exported helpers with no test of their own until #2136.

describe("postingBody", () => {
  it("drops fact lines, page markers, button noise and the role repeated as a line", () => {
    const text = ["Role: Product Designer", "Company: Acme", "Location: New York, NY", "TEXT:", "Product Designer", "Apply now", "You will design the checkout.", "Share", "We use Figma."].join("\n");
    expect(postingBody(text)).toBe("You will design the checkout.\nWe use Figma.");
  });
  it("drops the structured data block before TEXT", () => {
    const text = 'STRUCTURED DATA:\n{"title":"Designer","salary":"$150k"}\nTEXT:\nYou will lead research.';
    expect(postingBody(text)).toBe("You will lead research.");
  });
  it("keeps a long line that only starts like a fact", () => {
    const long = `Pay: ${"base salary plus equity and a yearly bonus, reviewed every year against the market, ".repeat(2)}`;
    expect(postingBody(long)).toBe(long.trim());
  });
});

describe("cleanPostingText", () => {
  it("passes plain text through", () => {
    expect(cleanPostingText("Figma & prototyping\nRemote")).toBe("Figma & prototyping\nRemote");
  });
  it("decodes JSON-escaped HTML into lines (#2038)", () => {
    const raw = String.raw`<ul><li>We value \"ownership\"</li><li>Figma &amp; prototyping</li></ul>\n<p>Remote \u0026 hybrid</p>`;
    expect(cleanPostingText(raw).split("\n").filter(Boolean)).toEqual(['We value "ownership"', "Figma & prototyping", "Remote & hybrid"]);
  });
});

describe("sameOptions", () => {
  const options = ["SQL", "Python", "Go"];
  it("returns each line in the form's spelling and order", () => {
    expect(sameOptions("python\nsql", options)).toBe("SQL\nPython");
  });
  it("is null when a line is not on the form's list", () => {
    expect(sameOptions("Python\nRust", options)).toBeNull();
  });
  it("is null for a one-line answer, which the single-option match handles", () => {
    expect(sameOptions("Python", options)).toBeNull();
  });
});

describe("confirmedMaster", () => {
  const base = { md: "# Ann", fromHash: "h1", at: "2026-11-01T00:00:00.000Z", uncertain: [] };
  it("is none with no master", () => {
    expect(confirmedMaster(null)).toBeUndefined();
    expect(confirmedMaster(undefined)).toBeUndefined();
  });
  it("is the confirmed version when there is one", () => {
    const confirmed = { md: "# Ann B", at: "2026-11-02T00:00:00.000Z", fromHash: "h0" };
    expect(confirmedMaster({ ...base, edited: true, confirmed })).toEqual(confirmed);
  });
  it("counts a master fixed by hand before confirming", () => {
    expect(confirmedMaster({ ...base, edited: true })).toEqual({ md: "# Ann", at: base.at, fromHash: "h1" });
  });
  it("is none for an unedited rebuild nobody confirmed", () => {
    expect(confirmedMaster({ ...base, edited: false })).toBeUndefined();
  });
});

// More exported helpers with no test of their own until #2151.

describe("postingTitle", () => {
  it("reads the Role fact Lookout puts on top", () => {
    expect(postingTitle("Role: Senior Product Designer\nCompany: Acme\n\nTEXT:\nYou will design.")).toBe("Senior Product Designer");
  });
  it("reads Title and Job Title facts in any case, trimmed", () => {
    expect(postingTitle("job title :   Design Lead  \nCompany: Acme")).toBe("Design Lead");
    expect(postingTitle("Company: Acme\nTitle: UX Researcher")).toBe("UX Researcher");
  });
  it("is empty when no fact names the job", () => {
    expect(postingTitle("You will design the checkout. The role: lead it.")).toBe("");
    expect(postingTitle("")).toBe("");
  });
});

describe("askedAs (#2084)", () => {
  it("names the question a repeated follow-up belongs to", () => {
    expect(askedAs({ prompt: "If yes, please explain", follows: "Have you worked in fintech?" })).toBe('If yes, please explain (after "Have you worked in fintech?")');
  });
  it("leaves a question that follows nothing as written", () => {
    expect(askedAs({ prompt: "Why Acme?" })).toBe("Why Acme?");
    expect(askedAs({ prompt: "Why Acme?", follows: null })).toBe("Why Acme?");
    expect(askedAs({ prompt: "Why Acme?", follows: "" })).toBe("Why Acme?");
  });
});

describe("planOf", () => {
  it("uses the keyword plan when the draft has one", () => {
    const plan = [{ term: "Figma", cite: "We use Figma" }, { term: "research" }];
    expect(planOf({ keywordPlan: plan, keywords: [{ term: "SQL", before: false, after: true }] } as ApplicationReport)).toEqual(plan);
  });
  it("falls back to the keyword report's terms on an older draft", () => {
    expect(planOf({ keywords: [{ term: "SQL", before: false, after: true }, { term: "A/B testing", before: true, after: true }] } as ApplicationReport)).toEqual([{ term: "SQL" }, { term: "A/B testing" }]);
  });
  it("is empty with neither", () => {
    expect(planOf({} as ApplicationReport)).toEqual([]);
  });
  it("keeps an empty plan instead of falling back", () => {
    expect(planOf({ keywordPlan: [], keywords: [{ term: "SQL", before: false, after: true }] } as ApplicationReport)).toEqual([]);
  });
});

describe("isWriting", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const set = (writing?: string): LetterSet => ({ current: "proof", gen: "g1", drafts: {}, writing });
  it("is true while the other letters started less than five minutes ago", () => {
    expect(isWriting(set(new Date(now - 60_000).toISOString()), now)).toBe(true);
    expect(isWriting(set(new Date(now - WRITING_MS + 1).toISOString()), now)).toBe(true);
  });
  it("counts a draft five minutes old or more as failed", () => {
    expect(isWriting(set(new Date(now - WRITING_MS).toISOString()), now)).toBe(false);
    expect(isWriting(set(new Date(now - 60 * 60_000).toISOString()), now)).toBe(false);
  });
  it("is false with no set, nothing writing, or an unreadable time", () => {
    expect(isWriting(undefined, now)).toBe(false);
    expect(isWriting(set(), now)).toBe(false);
    expect(isWriting(set("not a date"), now)).toBe(false);
  });
});

describe("safeDecode (#1162)", () => {
  it("decodes a good escape", () => {
    expect(safeDecode("Caf%C3%A9%20Acme")).toBe("Café Acme");
    expect(safeDecode("plain")).toBe("plain");
  });
  it("keeps a bad escape as written instead of throwing", () => {
    expect(safeDecode("100%-Commission")).toBe("100%-Commission");
    expect(safeDecode("%E9")).toBe("%E9");
    expect(safeDecode("%")).toBe("%");
  });
});
