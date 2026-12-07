// The pages a search read, one per address and none already on the board (#1475, #2040).
import { describe, expect, it, vi } from "vitest";

// No database: uniquePages is pure, but discover builds SQL from the schema when it loads.
vi.mock("@/lib/db", async () => ({ db: {}, schema: await import("@/lib/db/schema") }));
const { uniquePages } = await import("./discover");

const page = (url: string, text = url) => ({ url, text });

describe("uniquePages (#2040)", () => {
  it("keeps every page when none repeat and none are on the board", () => {
    const pages = [page("https://jobs.lever.co/acme/0b3c2a1e-1111-2222-3333-444455556666"), page("https://careers.example.com/jobs/designer")];
    expect(uniquePages(pages, [])).toEqual({ pages, onBoard: 0 });
  });

  it("keeps the first of two pages a redirect sent to one address, in order", () => {
    const a = page("https://careers.example.com/jobs", "first");
    const b = page("https://careers.example.com/jobs/designer");
    const c = page("https://careers.example.com/jobs", "second");
    const r = uniquePages([a, b, c], []);
    expect(r.pages).toEqual([a, b]);
    expect(r.onBoard).toBe(0);
  });

  it("treats one ATS job under two URLs as one page", () => {
    const board = page("https://boards.greenhouse.io/acme/jobs/4012345");
    const embed = page("https://www.acme.com/careers?gh_jid=4012345");
    expect(uniquePages([board, embed], []).pages).toEqual([board]);
  });

  it("drops a page that landed on a find already on the board and counts it once", () => {
    const known = ["https://job-boards.greenhouse.io/acme/jobs/4012345"];
    const fresh = page("https://careers.example.com/jobs/designer");
    const r = uniquePages([page("https://boards.greenhouse.io/acme/jobs/4012345"), fresh, page("https://www.acme.com/careers?gh_jid=4012345")], known);
    expect(r.pages).toEqual([fresh]);
    expect(r.onBoard).toBe(1);
  });

  it("matches a known find by its URL text when the host has no ATS key", () => {
    const r = uniquePages([page("https://careers.example.com/jobs/designer")], ["https://careers.example.com/jobs/designer"]);
    expect(r).toEqual({ pages: [], onBoard: 1 });
  });

  it("handles no pages", () => {
    expect(uniquePages([], ["https://careers.example.com/jobs/designer"])).toEqual({ pages: [], onBoard: 0 });
  });
});
