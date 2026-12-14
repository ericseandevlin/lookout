import { describe, expect, it } from "vitest";
import { choose, notesBlock, refactNotes, removeNote, upsertNote } from "./skills";

describe("experience notes", () => {
  it("adds, replaces and removes by skill, case-insensitive", () => {
    let l = upsertNote([], "AI fluency", "Built Claude agents for my job search");
    l = upsertNote(l, "ai fluency", "Daily Claude Code user; built a VPS code worker");
    expect(l).toHaveLength(1);
    expect(l[0].story).toMatch(/VPS/);
    expect(removeNote(l, "AI Fluency")).toEqual([]);
  });

  it("renders notes as facts for the model", () => {
    expect(notesBlock([])).toBe("");
    expect(notesBlock(upsertNote([], "SQL", ""))).toContain("SQL (they say they have this; no details given)");
  });
});

describe("keyword choices", () => {
  it("toggles include, exclude and reset", () => {
    let c = choose(undefined, "AI fluency", "include");
    c = choose(c, "KPIs", "exclude");
    expect(c).toEqual({ include: ["AI fluency"], exclude: ["KPIs"] });
    c = choose(c, "kpis", "include");
    expect(c).toEqual({ include: ["AI fluency", "kpis"], exclude: [] });
    expect(choose(c, "AI Fluency", "reset").include).toEqual(["kpis"]);
  });
});

describe("refactNotes", () => {
  const n = (story: string) => [{ skill: "X", story, updatedAt: "t" }];
  it("matches a fact with or without its stop, and keeps the stop", () => {
    expect(refactNotes(n("Led a team of 6. Cut costs 10%"), "Led a team of 6", "Led a team of 8")[0].story).toBe("Led a team of 8. Cut costs 10%");
    expect(refactNotes(n("Led a team of 6. Cut costs 10%"), "Cut costs 10%.", null)[0].story).toBe("Led a team of 6.");
  });
  it("does not touch a longer fact that starts the same way, or regex characters", () => {
    expect(refactNotes(n("Led a team of 60"), "Led a team of 6", null)[0].story).toBe("Led a team of 60");
    expect(refactNotes(n("Grew ARR (net) 40%+"), "Grew ARR (net) 40%+", "Grew ARR 40%")[0].story).toBe("Grew ARR 40%");
  });
});
