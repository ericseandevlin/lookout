import { describe, expect, it } from "vitest";
import { emptyEventsText } from "./Events";

describe("Events empty line (walkthrough 12-03 and 12-04, #1662)", () => {
  it("asks for an interest when there is none", () => {
    expect(emptyEventsText("", false)).toMatch(/^Pick an interest/);
  });
  it("says a finished search found none, instead of asking to press Search now again", () => {
    expect(emptyEventsText("instructional coaching", true)).toBe("No new events this time.");
    expect(emptyEventsText("instructional coaching", false)).toMatch(/press Search now/);
  });
});
