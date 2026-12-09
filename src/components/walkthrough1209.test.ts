import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

/** Walkthrough 12-09 (#1662): what a screen reader hears on the board and in Settings. */
describe("walkthrough 12-09", () => {
  it("names the find on every row's stage button, on desktop and phone", () => {
    const finds = read("./Finds.tsx");
    expect(finds.split("aria-label={`Stage: ${f.stage}, ${f.role} at ${f.company}`}").length - 1).toBe(2);
    expect(finds).toContain('aria-expanded={stageMenu === f.id && menuSurface === "desk"}');
    expect(finds).toContain('aria-expanded={stageMenu === f.id && menuSurface === "mob"}');
  });

  it("names the device on each Sign out button, so it is not a second plain Sign out", () => {
    expect(read("./Settings.tsx")).toContain('aria-label={`Sign out ${d.device}${d.current ? ", this device" : ""}`}');
  });

  it("counts private facts inside the saved count, so 8 saved, 1 private does not read as 9", () => {
    const iv = read("./Interview.tsx");
    expect(iv).not.toContain("kept private");
    expect(iv).toContain("`${data.sitting.private} of them private`");
    expect(iv).toContain("`, ${kept} of them private`");
  });

  it("a find's Not a match reason counts against the fit", () => {
    // Seen: "Perioperative or procedural experience is not required here, but the unit focus is not stated".
    expect(read("../lib/agent/discover.ts")).toContain("Each one counts against the fit; never something the posting does not ask for");
  });
});
