// A Word resume's text as the master rebuild reads it: one line per paragraph, "• " per list item (#1263, #2040).
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
const { docxHtmlToText } = await import("./resume");

describe("docxHtmlToText (#2040)", () => {
  it("puts each paragraph and heading on its own line, a blank line apart", () => {
    expect(docxHtmlToText("<h1>Sam Lee</h1><p>Product Designer</p><p>sam@example.com</p>")).toBe("Sam Lee\n\nProduct Designer\n\nsam@example.com\n");
  });

  it("starts each list item with a bullet", () => {
    expect(docxHtmlToText("<p><strong>Acme</strong> | Lead Designer</p><ul><li>Shipped the design system</li><li>Grew the team to 8</li></ul>")).toBe(
      "Acme | Lead Designer\n\n• Shipped the design system\n\n• Grew the team to 8\n",
    );
  });

  it("drops the empty item a nested list opens for its parent", () => {
    expect(docxHtmlToText("<ul><li>Parent<ul><li>Child one</li><li>Child two</li></ul></li></ul>")).toBe("• Parent\n\n• Child one\n\n• Child two\n");
  });

  it("keeps a table row on one line and breaks lines at <br>", () => {
    expect(docxHtmlToText("<table><tr><td>Acme</td><td>2019 – 2023</td></tr></table><p>New York<br/>Remote</p>")).toBe("Acme 2019 – 2023\n\nNew York\n\nRemote\n");
  });

  it("decodes entities and squeezes runs of spaces", () => {
    expect(docxHtmlToText("<p>R&amp;D   lead&nbsp;&nbsp;at  O&#39;Brien &amp; Co</p>")).toBe("R&D lead at O'Brien & Co\n");
  });
});
