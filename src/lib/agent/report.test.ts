import { describe, expect, it } from "vitest";
import { buildTips, emptyTally } from "./report";

const longQ1 = "Director of Digital Product or Head of Design Engineering at an AI-first product company in New York";
const profile = { answers: { q1: longQ1, q5: "No agencies, no crypto", floor: "$220K" }, hasResume: true, floor: "$220K" };
const run = (tally: Partial<ReturnType<typeof emptyTally>>, extra: { results?: number; picked?: number; read?: number } = {}) => ({
  results: 40,
  picked: 12,
  read: 10,
  ...extra,
  tally: { ...emptyTally(), ...tally },
});

describe("buildTips", () => {
  it("blames the reader, not the profile, when no page could be opened", () => {
    const tips = buildTips(run({}, { read: 0 }), profile);
    expect(tips).toHaveLength(1);
    expect(tips[0].text).toMatch(/on our end/);
    expect(tips[0].href).toBeUndefined();
  });

  it("says when postings it read couldn't be scored, without blaming the profile (#1456)", () => {
    const tips = buildTips(run({ postings: 4, known: 1, unscored: 3 }), profile);
    expect(tips[0].text).toBe("Lookout couldn't score 3 postings it read. That's on our end, not your profile. It'll read them again next search.");
    expect(tips[0].href).toBeUndefined();
    expect(buildTips(run({ postings: 4, added: 4 }), profile).some((t) => /couldn't score/.test(t.text))).toBe(false);
  });

  it("says 'it' for one role under the floor and 'them' for more (#1943)", () => {
    const one = buildTips(run({ postings: 4, belowFloor: 1 }), profile).find((t) => t.href === "/profile#q-comp");
    expect(one?.text).toBe("1 role pays under your $220K floor and was left off. Lower the floor if you'd take it.");
    const many = buildTips(run({ postings: 4, belowFloor: 3 }), profile).find((t) => t.href === "/profile#q-comp");
    expect(many?.text).toMatch(/take them\.$/);
    const rfp = buildTips(run({ postings: 4, belowFloor: 1 }), { ...profile, kind: "rfp" }).find((t) => t.href === "/profile#q-comp");
    expect(rfp?.text).toMatch(/bid on it\.$/);
  });

  it("points empty searches at the first answer", () => {
    const tips = buildTips(run({}, { results: 0, picked: 0, read: 0 }), profile);
    expect(tips[0].href).toBe("/profile#q-q1");
  });

  it("names dealbreaker and floor cuts with links to those fields", () => {
    const tips = buildTips(run({ postings: 8, dealbreaker: 2, belowFloor: 3 }), profile);
    expect(tips.map((t) => t.href)).toEqual(["/profile#q-q5", "/profile#q-comp"]);
    expect(tips[0].text).toContain("No agencies, no crypto");
    expect(tips[1].text).toContain("$220K");
    expect(tips[1].text).toContain("were left off");
    expect(tips[1].text).not.toContain("marked down");
  });

  it("quotes a dealbreaker answer on several lines with a separator between them (#1662)", () => {
    const answers = { ...profile.answers, q5: "No relocation\nNo contract roles.\n\nNo small firms" };
    const tip = buildTips(run({ postings: 6, dealbreaker: 1 }), { ...profile, answers }).find((t) => t.href === "/profile#q-q5");
    expect(tip?.text).toContain("“No relocation; No contract roles; No small firms”");
  });

  it("cuts a long dealbreaker quote at a word (walkthrough 12-17)", () => {
    const answers = { ...profile.answers, q5: "No more than 40% overnight travel. No capital equipment sales." };
    const tip = buildTips(run({ postings: 6, dealbreaker: 1 }), { ...profile, answers }).find((t) => t.href === "/profile#q-q5");
    expect(tip?.text).toContain("“No more than 40% overnight travel. No capital equipment…”");
  });

  it("caps at two tips and never links the same field twice", () => {
    const tips = buildTips(run({ postings: 9, belowFloor: 3, offLocation: 3 }, { results: 0 }), { ...profile, answers: { q1: "PM" }, hasResume: false });
    expect(tips).toHaveLength(2);
    expect(new Set(tips.map((t) => t.href)).size).toBe(2);
  });

  it("says nothing when the search went fine", () => {
    expect(buildTips(run({ postings: 6, added: 5, known: 1 }), profile)).toEqual([]);
  });

  it("doesn't say most were on the board when most were added (#1261)", () => {
    // known also counts results skipped before reading (#1125), so it can't be compared with pages read alone.
    expect(buildTips(run({ postings: 10, added: 10, known: 6 }), profile)).toEqual([]);
  });

  it("still says so when most of what matched was already on the board", () => {
    const tips = buildTips(run({ postings: 3, added: 2, known: 7 }), profile);
    expect(tips.map((t) => t.text).join(" ")).toMatch(/already on your board/);
  });

  describe("on rfp searches (#300)", () => {
    const rfp = { answers: { q1: "PM", naics: "561920", floor: "$50K" }, hasResume: false, floor: "$50K", kind: "rfp" };
    const rfpHrefs = new Set(["/profile#q-q1", "/profile#q-naics", "/profile#q-comp", "/profile#q-geo"]);
    const jobWords = /job|title|salary|resume|role/i;

    it("never talks about jobs, and only links fields on the rfp profile", () => {
      const cases = [
        run({}, { results: 0, picked: 0, read: 0 }),
        run({ postings: 8, dealbreaker: 3, belowFloor: 3 }),
        run({ postings: 8, offLocation: 3 }),
        run({ postings: 4, known: 4 }),
        run({}, { read: 0 }),
      ];
      for (const c of cases) {
        const tips = buildTips(c, rfp);
        expect(tips.length).toBeGreaterThan(0);
        for (const t of tips) {
          expect(t.text).not.toMatch(jobWords);
          if (t.href) expect(rfpHrefs).toContain(t.href);
        }
      }
    });

    it("points empty searches at NAICS codes and skips the resume tip", () => {
      const tips = buildTips(run({}, { results: 0, picked: 0, read: 0 }), { ...rfp, answers: { ...rfp.answers, q1: longQ1 } });
      expect(tips.map((t) => t.href)).toEqual(["/profile#q-naics"]);
    });

    it("names the contract floor and links where you can do the work", () => {
      const tips = buildTips(run({ postings: 8, belowFloor: 3, offLocation: 2 }), { ...rfp, answers: { ...rfp.answers, q1: longQ1 } });
      expect(tips.map((t) => t.href)).toEqual(["/profile#q-comp", "/profile#q-geo"]);
      expect(tips[0].text).toContain("3 opportunities");
      expect(tips[0].text).toContain("$50K");
    });
  });
});
