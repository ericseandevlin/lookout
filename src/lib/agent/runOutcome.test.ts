import { describe, expect, it } from "vitest";
import { doneStep, dropLine, linkFailure, noNewBody, noPostingsBody, whyNoneAdded, addedCopy } from "./runOutcome";

const tally = (t: Partial<{ postings: number; known: number; dealbreaker: number; belowFloor: number; added: number; unscored: number }>) => ({ postings: 0, known: 0, dealbreaker: 0, belowFloor: 0, added: 0, ...t });

describe("doneStep (#862)", () => {
  it("counts what was added", () => {
    expect(doneStep(tally({ postings: 3, added: 1 }))).toBe("Added 1 new find");
    expect(doneStep(tally({ postings: 3, added: 2, known: 1 }))).toBe("Added 2 new finds");
  });

  it("says nothing matched when no postings were read", () => {
    expect(doneStep(tally({}))).toBe("No matching open roles this time");
    // Every result already on the board, skipped before reading (#1125).
    expect(doneStep(tally({ known: 2 }))).toBe("No new finds this time. Everything matching is already on your board");
  });

  it("says already on your board only when they all are", () => {
    expect(doneStep(tally({ postings: 2, known: 2 }))).toBe("No new finds this time. Everything matching is already on your board");
  });

  it("names the floor and dealbreakers when those kept postings off", () => {
    expect(doneStep(tally({ postings: 3, belowFloor: 3 }))).toBe("No new finds this time: 3 under your pay floor");
    expect(doneStep(tally({ postings: 4, known: 1, dealbreaker: 1, belowFloor: 2 }))).toBe("No new finds this time: 1 already on your board, 1 hit a dealbreaker, 2 under your pay floor");
  });
});

describe("noNewBody for a pasted link already on the board (walkthrough 12-08)", () => {
  const t = { postings: 1, known: 1, dealbreaker: 0, belowFloor: 0, unscored: 0 };
  it("points at the list, with no promise to look again", () => {
    expect(noNewBody(1, t, true)).toBe("It's in the list below.");
    expect(noNewBody(1, null, true)).toBe("It's in the list below.");
  });
  it("still gives the reason when the link was cut, and the search line for a search", () => {
    expect(noNewBody(1, { ...t, known: 0, dealbreaker: 1 }, true)).toMatch(/added none/);
    expect(noNewBody(1, t)).toMatch(/look again on your schedule/);
  });
});

describe("noNewBody (#862)", () => {
  it("keeps the old line for runs without a tally, or where every posting is known", () => {
    expect(noNewBody(2, null)).toBe("Lookout read 2 matching postings, and they're already on your board. It'll look again on your schedule.");
    expect(noNewBody(1, tally({ postings: 1, known: 1 }))).toBe("Lookout read 1 matching posting, and it's already on your board. It'll look again on your schedule.");
  });

  it("says why when postings were left off", () => {
    expect(noNewBody(3, tally({ postings: 3, dealbreaker: 1, belowFloor: 2 }))).toBe("Lookout read 3 matching postings and added none: 1 hit a dealbreaker, 2 under your pay floor. It'll look again on your schedule.");
  });

  it("lists nothing for empty counts", () => {
    expect(whyNoneAdded(tally({}))).toEqual([]);
  });
});

describe("noNewBody with nothing read (#1125)", () => {
  it("says everything the search turned up is already on the board", () => {
    expect(noNewBody(0, tally({ known: 3 }))).toBe("Everything the search turned up is already on your board. It'll look again on your schedule.");
  });
});

describe("board results skipped before reading don't hide cuts (#1138)", () => {
  // 3 results already on the board were skipped, 2 pages read, both hit a dealbreaker.
  const t = tally({ postings: 2, known: 3, dealbreaker: 2 });
  it("doneStep names the dealbreakers", () => {
    expect(doneStep(t)).toBe("No new finds this time: 3 already on your board, 2 hit a dealbreaker");
  });
  it("noNewBody names the dealbreakers", () => {
    expect(noNewBody(2, t)).toBe("Lookout read 2 matching postings and added none: 3 already on your board, 2 hit a dealbreaker. It'll look again on your schedule.");
  });
  it("all known with nothing cut keeps the short line", () => {
    expect(doneStep(tally({ postings: 2, known: 5 }))).toBe("No new finds this time. Everything matching is already on your board");
  });
});

describe("postings that couldn't be scored (#1456)", () => {
  it("doneStep doesn't call them already on the board or no match", () => {
    expect(doneStep(tally({ postings: 2, known: 2, unscored: 4 }))).toBe("No new finds this time: 2 already on your board, 4 couldn't be scored this time");
    expect(doneStep(tally({ unscored: 3 }))).toBe("No new finds this time: 3 couldn't be scored this time");
    expect(doneStep(tally({ postings: 2, added: 1, unscored: 4 }))).toBe("Added 1 new find");
  });
  it("noNewBody names them", () => {
    expect(noNewBody(2, tally({ postings: 2, known: 2, unscored: 1 }))).toBe(
      "Lookout read 2 matching postings and added none: 2 already on your board, 1 couldn't be scored this time. It'll look again on your schedule.",
    );
    expect(noNewBody(0, tally({ unscored: 5 }))).toBe("Lookout couldn't score 5 postings this time. It'll read them again on your schedule.");
    expect(noNewBody(0, tally({ known: 1, unscored: 1 }))).toBe("Lookout couldn't score 1 posting this time, and 1 is already on your board. It'll read it again on your schedule.");
    // One posting is "it", not "them" (#1982).
    expect(noNewBody(0, tally({ unscored: 1 }))).toBe("Lookout couldn't score 1 posting this time. It'll read it again on your schedule.");
  });
  it("a tally from before #1456 reads as before", () => {
    expect(doneStep(tally({ postings: 2, known: 2 }))).toBe("No new finds this time. Everything matching is already on your board");
  });
});

describe("dropLine (#1662)", () => {
  const none = { known: 0, dealbreaker: 0, belowFloor: 0, offLocation: 0 };
  it("is empty when nothing dropped out", () => expect(dropLine(none)).toBe(""));
  it("never says pay only marks a role down: under the floor is cut", () => {
    expect(dropLine({ ...none, belowFloor: 2 })).toBe("Of the job posts: 2 under your pay floor.");
  });
  it("says off on location stays on the board, one or more (2026-12-10 walkthrough)", () => {
    expect(dropLine({ ...none, offLocation: 3 })).toBe("Of the job posts: 3 off on location, on your board marked down.");
    expect(dropLine({ ...none, offLocation: 1 })).toBe("Of the job posts: 1 off on location, on your board marked down.");
  });
  it("never counts results skipped as on the board among the job posts read (2026-12-18 walkthrough)", () => {
    expect(dropLine({ ...none, known: 2 })).toBe("2 already on your board.");
    expect(dropLine({ ...none, known: 2 })).not.toContain("Of the job posts");
  });
  it("leaves out what a tip under it already says (2026-11-27 walkthrough)", () => {
    const tips = [{ href: "/profile#q-q5" }, { href: "/profile#q-comp" }];
    expect(dropLine({ ...none, dealbreaker: 2, belowFloor: 2 }, tips)).toBe("");
    expect(dropLine({ ...none, known: 1, dealbreaker: 2, belowFloor: 2 }, [tips[1]])).toBe("1 already on your board. Of the job posts: 2 hit a dealbreaker.");
    expect(dropLine({ ...none, offLocation: 3 }, [{ href: "/profile#q-where" }])).toBe("");
  });
});

describe("the card after an add (#1662)", () => {
  it("says Search complete only for a search", () => {
    expect(addedCopy(5, false)).toMatchObject({ eyebrow: "Search complete", title: "5 new finds on your board" });
    expect(addedCopy(1, false).title).toBe("1 new find on your board");
    // One find is "It", not "They" (#1662).
    expect(addedCopy(1, false).body).toBe("It's marked with a green dot. Open it to see why it matched.");
    expect(addedCopy(5, false).body).toBe("They're marked with a green dot. Open one to see why it matched.");
    expect(addedCopy(1, true)).toEqual({ eyebrow: "Added", title: "Posting added to your board", body: "It's marked with a green dot. Open it to see why it matched." });
  });
});

describe("noPostingsBody (#2349)", () => {
  it("says no page read was a job post, not that nothing matched the profile", () => {
    expect(noPostingsBody(8, { postings: 0, notPostings: 8 })).toBe("None of the 8 pages it read was a job post. It'll look again on your schedule.");
    expect(noPostingsBody(1, { postings: 0, notPostings: 1 })).toBe("The page it read wasn't a job post. It'll look again on your schedule.");
  });
  it("keeps the old line when nothing was read, or for runs from before the tally", () => {
    expect(noPostingsBody(0, { postings: 0, notPostings: 0 })).toMatch(/^Nothing new matched your profile/);
    expect(noPostingsBody(undefined, null)).toMatch(/^Nothing new matched your profile/);
  });
});

describe("linkFailure (walkthrough 12-17)", () => {
  it.each([
    ["The page answered 404", /gone/],
    ["The page answered 410", /gone/],
    ["The page answered 403", /doesn't let .* read/],
    ["The page answered 429", /doesn't let .* read/],
    ["The page answered 503", /didn't answer/],
  ])("says %s in words", (error, want) => {
    expect(linkFailure(error)).toMatch(want);
    expect(linkFailure(error)).not.toMatch(/\d{3}/);
  });

  it("passes other errors through", () => {
    expect(linkFailure("That address isn't allowed")).toBe("That address isn't allowed");
    expect(linkFailure(null)).toBe("Something went wrong.");
  });
});
