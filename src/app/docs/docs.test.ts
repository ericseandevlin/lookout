import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { docPages, docPath, menu, searchIndex } from "@/lib/help/pages";
import { links, parse, render } from "@/lib/help/markdown";
import { searchDocs } from "@/components/docs/search";
import { copyProblems } from "../../../scripts/vibe-lint-rules.mjs";
import { generateMetadata } from "./[[...slug]]/page";

// The help pages (#1330): every page renders, every help link lands on a page, search finds the answers.
const pages = docPages();
const paths = new Set(pages.map((p) => p.path));
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
const target = (href: string) => href.split("#")[0];

describe("help pages", () => {
  it("has the first slice", () => {
    for (const p of ["/docs", "/docs/get-set-up", "/docs/finds-table", "/docs/faq", "/docs/search-schedule", "/docs/auto-apply", "/docs/finds-email"]) expect(paths).toContain(p);
  });

  it.each(pages.map((p) => [p.slug, p] as const))("%s has a title, a description and a date, and renders", (_, p) => {
    expect(p.title).toBeTruthy();
    expect(p.description.length).toBeGreaterThan(20);
    expect(p.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p.blocks.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(render(p.blocks));
    expect(html.length).toBeGreaterThan(100);
    expect(html).not.toContain("{brand}");
  });

  it("keeps the copy plain: no em dashes or stock phrases", () => {
    for (const p of pages) expect([p.slug, copyProblems(p.md)]).toEqual([p.slug, []]);
  });

  it("links only to pages that exist, inside the docs", () => {
    for (const p of pages) for (const href of links(p.md).filter((h) => h.startsWith("/docs"))) expect([p.slug, target(href)]).toEqual([p.slug, expect.toSatisfy((t: string) => paths.has(t))]);
  });

  it("links from the app only to pages that exist", () => {
    const hrefs = files(join(process.cwd(), "src")).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/["`](\/docs(?:\/[a-z0-9-]+)?)(?:#[^"`]*)?["`]/g)].map((m) => [f, m[1]]));
    expect(hrefs.length).toBeGreaterThan(1);
    for (const [f, href] of hrefs) expect([f, paths.has(href)]).toEqual([f, true]);
  });

  it("puts every page in the menu once", () => {
    const inMenu = menu().flatMap((s) => s.entries.flatMap((e) => ("group" in e ? e.pages.map((x) => x.path) : [e.path])));
    expect(inMenu.sort()).toEqual([...paths].sort());
  });

  it("maps the introduction to /docs", () => {
    expect(docPath("introduction")).toBe("/docs");
    expect(docPath("faq")).toBe("/docs/faq");
  });
});

describe("help search", () => {
  const index = searchIndex();
  it.each([
    ["change how often it searches", "/docs/search-schedule"],
    ["unsubscribe", "/docs/finds-email"],
    ["auto-apply", "/docs/auto-apply"],
    ["self host docker", "/docs/run-your-own-copy"],
  ])("finds %s", (q, path) => {
    expect(searchDocs(index, q).map((h) => h.path)).toContain(path);
  });

  it("shows nothing for words no page has", () => {
    expect(searchDocs(index, "zebra crossing")).toEqual([]);
  });
});

describe("markdown", () => {
  it("reads headings, lists, code and links", () => {
    const html = renderToStaticMarkup(render(parse("## Two words\n\nA [link](/docs/faq) and **bold**.\n\n- one\n- two\n\n1. first\n\n```\nnpm i\n```")));
    expect(html).toContain('<h2 id="two-words">Two words</h2>');
    expect(html).toContain('href="/docs/faq"');
    expect(html).toMatch(/<strong[^>]*>bold<\/strong>/);
    expect(html).toContain("<ul>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<pre>");
  });
});

describe("page metadata", () => {
  it("indexes a page with its own title and canonical address", async () => {
    const m = await generateMetadata({ params: Promise.resolve({ slug: ["auto-apply"] }) });
    expect(m.robots).toEqual({ index: true, follow: true });
    expect(m.alternates?.canonical).toBe("/docs/auto-apply");
    expect(String(m.title)).toContain("Auto-apply");
  });

  it("has no page for unknown or nested addresses, or a second copy of the introduction", async () => {
    for (const slug of [["nope"], ["faq", "more"], ["introduction"]]) expect(await generateMetadata({ params: Promise.resolve({ slug }) })).toEqual({});
  });
});
