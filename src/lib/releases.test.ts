import { describe, expect, it } from "vitest";
import { allReleases, parseRelease } from "./releases";

const file = (body: string, head = "version: 0.7.1\nname: Cleaner drafts\ndate: 2026-12-04\nkind: minor") => `---\n${head}\n---\n${body}\n`;

describe("parseRelease (#1950)", () => {
  it("reads the fields, the lines and one Show me link", () => {
    const r = parseRelease("0.7.1.md", file("- Cover letters stop repeating your opening line.\n- Re-running a draft keeps your edits. [Show me](/apply)"));
    expect(r).toEqual({
      version: "0.7.1", name: "Cleaner drafts", date: "2026-12-04", kind: "minor",
      items: [{ text: "Cover letters stop repeating your opening line." }, { text: "Re-running a draft keeps your edits.", show: "/apply" }],
    });
  });

  it("refuses more than 3 lines", () => {
    expect(() => parseRelease("0.7.1.md", file("- a\n- b\n- c\n- d"))).toThrow(/more than 3 lines/);
  });

  it("refuses more than one Show me", () => {
    expect(() => parseRelease("0.7.1.md", file("- a [Show me](/apply)\n- b [Show me](/finds)"))).toThrow(/more than one Show me/);
  });

  it("refuses a name over 4 words", () => {
    expect(() => parseRelease("0.7.1.md", file("- a", "version: 0.7.1\nname: A much better cover letter\ndate: 2026-12-04\nkind: minor"))).toThrow(/over 4 words/);
  });

  it("refuses a version that does not match the file name, a bad date and a bad kind", () => {
    expect(() => parseRelease("0.7.2.md", file("- a"))).toThrow(/does not match/);
    expect(() => parseRelease("0.7.1.md", file("- a", "version: 0.7.1\nname: X\ndate: Dec 4\nkind: minor"))).toThrow(/date/);
    expect(() => parseRelease("0.7.1.md", file("- a", "version: 0.7.1\nname: X\ndate: 2026-12-04\nkind: patch"))).toThrow(/kind/);
  });

  it("only follows a Show me link to a page in the app", () => {
    const r = parseRelease("0.7.1.md", file("- a [Show me](https://example.com)"));
    expect(r.items[0].show).toBeUndefined();
  });
});

describe("the release files in /releases", () => {
  it("all pass the rules, newest first", () => {
    const all = allReleases();
    expect(all.length).toBeGreaterThan(0);
    expect(all.map((r) => r.version)).toEqual([...all.map((r) => r.version)].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })));
  });

  it("use no dash characters and no internal words", () => {
    for (const r of allReleases()) for (const it of r.items) expect(`${r.name} ${it.text}`).not.toMatch(/[—–]|\b(refactor|PR|pipeline)\b/);
  });
});
