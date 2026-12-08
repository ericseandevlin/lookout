import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

/** Walkthrough 12-08 (#1662): what a screen reader hears, and text that runs lines together. */
describe("walkthrough 12-08", () => {
  it("names the find on every row's Pin and Archive button", () => {
    const finds = read("./Finds.tsx");
    expect(finds).toContain('label={`${f.pinned ? "Unpin" : "Pin"}: ${f.role} at ${f.company}`}');
    expect(finds).toContain('label={`${f.archived ? "Restore" : "Archive"}: ${f.role} at ${f.company}`}');
    expect(read("./finds/Controls.tsx")).toContain("aria-label={label ?? tip}");
  });

  it("keeps the sidebar's profile pages as links, not list items", () => {
    const shell = read("./Shell.tsx");
    expect(shell).not.toContain('role="listitem"');
    expect(shell).toContain('<div id="rail-profile-pages" role="group" aria-label="Search profile pages"');
  });

  it("shows a fact written on several lines as several lines", () => {
    expect(read("./Knows.tsx")).toContain('whiteSpace: "pre-line" }}>{f.text}</div>');
  });

  it("the sign-in page says searches run on the days you pick, like the landing page", () => {
    const login = read("./Login.tsx");
    expect(login).not.toContain("Each week it searches");
    expect(login).toContain("On the days you pick");
  });
});
