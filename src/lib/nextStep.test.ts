import { describe, expect, it } from "vitest";
import { nextStep } from "./nextStep";

const base = { answered: 5, total: 5, resume: "done", finds: 0, running: false, searched: false, here: "finds" as const };

describe("nextStep", () => {
  it("asks for a first search before any search ran", () => {
    expect(nextStep({ ...base, here: "materials" })?.text).toMatch(/Run your first search/);
  });
  it("leaves the first search to the board's own panel on Finds, so it is not offered twice (#1662)", () => {
    expect(nextStep(base)).toBeNull();
  });
  it("does not call it a first search after a search that added nothing (#1662)", () => {
    const s = nextStep({ ...base, searched: true });
    expect(s?.text).not.toMatch(/first search/);
    expect(s?.kind).toBe("search");
  });
  it("shows nothing once the board has finds", () => {
    expect(nextStep({ ...base, finds: 3, searched: true })).toBeNull();
  });
  it("does not promise how long the resume read takes", () => {
    expect(nextStep({ ...base, resume: "scanning" })?.text).toBe("Reading your resume.");
  });
  it("sends a person with open questions to the answers first", () => {
    expect(nextStep({ ...base, answered: 3 })?.kind).toBe("answers");
  });
});
