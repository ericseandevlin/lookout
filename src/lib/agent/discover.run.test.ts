import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import type { Usage } from "@/lib/ai/llm";
import type { SearchHit } from "@/lib/ai/search";

// A whole discovery run (#379): queries, search, picks, reading, scoring, saving and the run row.
// In-process Postgres with the real migrations; the web, the search backend and the model are stubbed.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));

let provider = "openrouter";
vi.mock("@/lib/config", () => ({ getAiConfig: async () => ({ provider, model: "test-model" }) }));
const assertBudget = vi.fn(async (userId: string) => void userId);
// The cap check is stubbed; the run itself is still written (#1038 moved the check into startBudgetedRun).
vi.mock("@/lib/ai/runs", async (orig) => {
  const m = await orig<typeof import("@/lib/ai/runs")>();
  const startBudgetedRun: typeof m.startBudgetedRun = async (userId, trigger, opts) => (await assertBudget(userId), m.startRun(userId, trigger, opts));
  return { ...m, assertBudget, startBudgetedRun };
});
let searchProfile: schema.SearchProfile | null = null;
vi.mock("./searchProfile", async (orig) => ({ ...(await orig<typeof import("./searchProfile")>()), ensureSearchProfile: async () => ({ profile: searchProfile, rebuilt: false }) }));
const autoQueue = vi.fn(async () => {});
vi.mock("@/lib/apply", () => ({ autoQueue }));
vi.mock("./linkCheck", () => ({ closeGonePostings: async () => 0 }));
vi.mock("./networking", () => ({ findEventsIfDue: async () => null }));
vi.mock("@/lib/features", () => ({ featureOn: () => false }));
const discoverRfp = vi.fn(async () => ({ found: 0, added: 0 }));
vi.mock("./rfp", () => ({ discoverRfp }));

/** Search results by query; a query with no entry fails like a search backend outage. */
const results = new Map<string, SearchHit[]>();
/** Queries the search backend answers from its Brave fallback (#987). */
const viaBrave = new Set<string>();
const webSearch = vi.fn(async (q: string, _u?: unknown, _c?: unknown, o?: { onFallback?: () => void }) => {
  if (viaBrave.has(q)) o?.onFallback?.();
  const r = results.get(q);
  if (!r) throw new Error("Search backend down");
  return r;
});
vi.mock("@/lib/ai/search", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/search")>()), webSearch }));

const pages = new Map<string, string>();
/** Where a URL redirects; the page is read and returned under the address it lands on. */
const redirects = new Map<string, string>();
const fetchPage = vi.fn(async (asked: string) => {
  const url = redirects.get(asked) ?? asked;
  const html = pages.get(url);
  if (html === undefined) throw new Error("Page answered 403");
  return { url, html };
});
vi.mock("@/lib/ai/fetchPage", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/fetchPage")>()), fetchPage }));

type Call = { name: string; user: string; usage: Usage };
const replies: Record<string, (c: Call) => unknown> = {};
const completeJSON = vi.fn(async (c: Call) => {
  c.usage.usd += 0.01;
  const reply = replies[c.name];
  if (!reply) throw new Error(`No stub for ${c.name}`);
  return reply(c);
});
vi.mock("@/lib/ai/llm", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/llm")>()), completeJSON }));

const { discover, addByUrl, isRunning, replacements, topUpPicks } = await import("./discover");
const { FetchError } = await import("@/lib/ai/fetchPage");

/** Per URL, what the scorer says about the page; unlisted pages score as a good open posting. */
const verdicts = new Map<string, Record<string, unknown>>();
const scoreReply = (c: Call) => ({
  finds: [...c.user.matchAll(/^\[(\d+)\] URL: (\S+)/gm)].map(([, i, url]) => ({
    index: Number(i),
    is_open_job_posting: true,
    company: `Co ${url.split("/").pop()}`,
    title: "Design Systems Lead",
    location: "New York, NY (hybrid)",
    work_mode: "Hybrid",
    comp_min: 200000,
    comp_max: 240000,
    posted_at: "2026-11-01",
    description: "Lead the design system.",
    score: 5,
    reasons_match: ["You built one for 40 teams"],
    reasons_gap: [],
    location_fit: true,
    dealbreaker: false,
    ...verdicts.get(url),
  })),
});

const posting = (body = "") => `<html><body><h1>Design Systems Lead</h1><p>${"Own the component library and its tokens. ".repeat(12)}</p>${body}</body></html>`;
const hit = (url: string): SearchHit => ({ title: url, url, snippet: "Open role" });

let userId = "";
let searchId = "";
const runRow = async () => (await db.select().from(schema.runs).where(eq(schema.runs.searchId, searchId)))[0];
const board = () =>
  db
    .select({ url: schema.opportunities.sourceUrl, company: schema.opportunities.company, compMin: schema.opportunities.compMin, via: schema.userOpportunities.addedVia })
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .where(eq(schema.userOpportunities.searchId, searchId));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.users);
  await db.delete(schema.opportunities);
  const [u] = await db.insert(schema.users).values({ email: "a@example.com" }).returning();
  const [s] = await db.insert(schema.searches).values({ userId: u.id, name: "Job search", answers: { floor: "$180k" } }).returning();
  userId = u.id;
  searchId = s.id;
  provider = "openrouter";
  searchProfile = null;
  results.clear();
  viaBrave.clear();
  pages.clear();
  redirects.clear();
  verdicts.clear();
  for (const k of Object.keys(replies)) delete replies[k];
  replies.queries = () => ({ queries: ["design systems lead", "design systems lead site:greenhouse.io"] });
  replies.score = scoreReply;
  for (const m of [webSearch, fetchPage, completeJSON, autoQueue, discoverRfp]) m.mockClear();
  assertBudget.mockReset();
  assertBudget.mockResolvedValue(undefined);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("discover (#379)", () => {
  it("reads other results in place of picks that would not open, and says how many did not (#1662)", async () => {
    // 3 picks on one site that answers "gone" for all of them; 14 results nobody picked on a site that opens.
    const dead = [1, 2, 3].map((n) => hit(`https://gone.example.com/job/${n}`));
    const open = Array.from({ length: 14 }, (_, n) => hit(`https://jobs.example.com/p${n}`));
    results.set("design systems lead", [...dead, ...open]);
    results.set("design systems lead site:greenhouse.io", []);
    for (const h of open) pages.set(h.url, posting());
    replies.picks = () => ({ picks: [0, 1, 2] });

    const r = await discover(searchId, "manual");

    // The 3 dead picks topped up to 8, then the next 3 unpicked results in search order: as many as failed, no more.
    const jobs = (ns: number[]) => ns.map((n) => `https://jobs.example.com/p${n}`);
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([...dead.map((h) => h.url), ...jobs([0, 1, 2, 3, 4]), ...jobs([5, 6, 7])]);
    expect(r).toMatchObject({ found: 8, added: 8 });
    expect((await runRow()).report).toMatchObject({ picked: 8, read: 8, unopened: 3 });
  });

  it("fills a short pick list from the results nobody picked, other sites first (#1662)", () => {
    const hits = ["https://agg.example.com/1", "https://agg.example.com/2", "https://agg.example.com/3", "https://agg.example.com/4", "https://a.example.com/1", "https://agg.example.com/5", "https://b.example.com/1", "https://c.example.com/1", "https://a.example.com/2", "https://d.example.com/1"].map((url) => ({ url }));
    const picked = hits.slice(0, 4);
    const out = topUpPicks(hits, picked).map((h) => h.url);
    expect(out).toHaveLength(8);
    expect(out.slice(0, 4)).toEqual(picked.map((h) => h.url));
    expect(out.slice(4)).toEqual(["https://a.example.com/1", "https://b.example.com/1", "https://c.example.com/1", "https://a.example.com/2"]);
    // Enough picks stay as they are.
    expect(topUpPicks(hits, hits.slice(0, 9))).toHaveLength(9);
  });

  it("does not read a second result from a site where every pick failed (#1662)", () => {
    const hits = ["https://gone.example.com/1", "https://ok.example.com/1", "https://gone.example.com/2", "https://gone.example.com/3", "https://ok.example.com/2", "https://other.example.com/9"].map((url) => ({ url }));
    // gone.example.com failed its only pick: /2 and /3 are skipped. ok.example.com opened one pick and failed another: it may be tried again.
    expect(replacements(hits, ["https://gone.example.com/1", "https://ok.example.com/1", "https://ok.example.com/3"], ["https://gone.example.com/1", "https://ok.example.com/3"])).toEqual(["https://ok.example.com/2", "https://other.example.com/9"]);
    expect(replacements(hits, ["https://ok.example.com/1"], [])).toEqual([]);
  });

  it("searches, dedupes, reads, scores and saves, then closes the run with a report", async () => {
    // Already on the board: found again, skipped before reading.
    const [old] = await db.insert(schema.opportunities).values({ company: "Old Co", title: "Lead", fingerprint: "old", sourceUrl: "https://jobs.example.com/old" }).returning();
    await db.insert(schema.userOpportunities).values({ userId, searchId, opportunityId: old.id, score: 4, addedVia: "agent" });
    results.set("design systems lead", [hit("https://jobs.example.com/a"), hit("https://www.linkedin.com/jobs/search?q=x"), hit("https://jobs.example.com/old?utm_source=x")]);
    results.set("design systems lead site:greenhouse.io", [hit("https://jobs.example.com/a"), hit("https://jobs.example.com/b"), hit("https://jobs.example.com/c"), hit("https://jobs.example.com/d")]);
    pages.set("https://jobs.example.com/a", posting());
    pages.set("https://jobs.example.com/b", posting());
    pages.set("https://jobs.example.com/c", "<p>Too short to be a posting</p>");
    // d won't load.
    verdicts.set("https://jobs.example.com/b", { is_open_job_posting: false });

    const r = await discover(searchId, "manual");

    expect(r).toMatchObject({ found: 1, added: 1, runId: expect.any(String) });
    // The aggregator list page and the URL already on the board are never read.
    expect(fetchPage.mock.calls.map((c) => c[0]).sort()).toEqual(["https://jobs.example.com/a", "https://jobs.example.com/b", "https://jobs.example.com/c", "https://jobs.example.com/d"]);
    expect((await board()).map((f) => f.url).sort()).toEqual(["https://jobs.example.com/a", "https://jobs.example.com/old"]);
    expect(autoQueue).toHaveBeenCalledWith(userId, [{ id: expect.any(String), score: 5 }]);

    const run = await runRow();
    expect(run).toMatchObject({ trigger: "manual", status: "done", found: 1, added: 1, error: null });
    expect(run.progress).toMatchObject({ pct: 100, step: "Added 1 new find" });
    // The result already on the board counts as a result and as known (#1125).
    expect(run.report).toMatchObject({ queries: ["design systems lead", "design systems lead site:greenhouse.io"], results: 5, picked: 4, read: 2 });
    expect(run.report?.tally).toMatchObject({ postings: 1, notPostings: 1, known: 1, added: 1 });
    // queries + one scoring batch
    expect(Number(run.costUsd)).toBeCloseTo(0.02);
  });

  it("a run that only finds postings already on the board says so, with no advice to widen the profile (#1125)", async () => {
    const [old] = await db.insert(schema.opportunities).values({ company: "Old Co", title: "Lead", fingerprint: "old", sourceUrl: "https://jobs.example.com/old" }).returning();
    await db.insert(schema.userOpportunities).values({ userId, searchId, opportunityId: old.id, score: 4, addedVia: "agent" });
    results.set("design systems lead", [hit("https://jobs.example.com/old?utm_source=x")]);
    results.set("design systems lead site:greenhouse.io", [hit("https://jobs.example.com/old")]);

    await discover(searchId, "manual");

    expect(fetchPage).not.toHaveBeenCalled();
    const run = await runRow();
    expect(run.progress).toMatchObject({ pct: 100, step: "No new finds this time. Everything matching is already on your board" });
    expect(run.report).toMatchObject({ results: 1, read: 0 });
    expect(run.report?.tally).toMatchObject({ postings: 0, known: 1, added: 0 });
    expect(run.report?.tips.map((t) => t.text).join(" ")).not.toMatch(/came back empty/);
  });

  it("skips a known posting found under another URL for the same job, and reads one job once (#670)", async () => {
    // Saved under the address Greenhouse redirected to; search returns the old one.
    const [old] = await db.insert(schema.opportunities).values({ company: "Acme", title: "Lead", fingerprint: "acme", sourceUrl: "https://job-boards.greenhouse.io/acme/jobs/123" }).returning();
    await db.insert(schema.userOpportunities).values({ userId, searchId, opportunityId: old.id, score: 4, addedVia: "agent" });
    results.set("design systems lead", [hit("https://boards.greenhouse.io/acme/jobs/123?gh_src=x"), hit("https://jobs.lever.co/beta/0f4c3a2e-1b2c-4d5e-8f90-123456789abc")]);
    results.set("design systems lead site:greenhouse.io", [hit("https://jobs.lever.co/beta/0f4c3a2e-1b2c-4d5e-8f90-123456789abc/apply"), hit("https://jobs.example.com/a?id=1"), hit("https://jobs.example.com/a?id=2")]);
    for (const u of ["https://jobs.lever.co/beta/0f4c3a2e-1b2c-4d5e-8f90-123456789abc", "https://jobs.example.com/a?id=1", "https://jobs.example.com/a?id=2"]) pages.set(u, posting());

    await discover(searchId);

    // Other sites still match on the exact URL, so the two example.com jobs are both read.
    expect(fetchPage.mock.calls.map((c) => c[0]).sort()).toEqual(["https://jobs.example.com/a?id=1", "https://jobs.example.com/a?id=2", "https://jobs.lever.co/beta/0f4c3a2e-1b2c-4d5e-8f90-123456789abc"]);
  });

  it("scores a page two results redirect to once, and doesn't score one that lands on a find on the board (#1475)", async () => {
    const [old] = await db.insert(schema.opportunities).values({ company: "Old Co", title: "Lead", fingerprint: "old", sourceUrl: "https://jobs.example.com/old" }).returning();
    await db.insert(schema.userOpportunities).values({ userId, searchId, opportunityId: old.id, score: 4, addedVia: "agent" });
    results.set("design systems lead", [hit("https://jobs.example.com/x1"), hit("https://jobs.example.com/x2"), hit("https://go.example.com/old")]);
    results.set("design systems lead site:greenhouse.io", [hit("https://jobs.example.com/b")]);
    redirects.set("https://jobs.example.com/x1", "https://jobs.example.com/role");
    redirects.set("https://jobs.example.com/x2", "https://jobs.example.com/role/");
    redirects.set("https://go.example.com/old", "https://jobs.example.com/old");
    for (const u of ["https://jobs.example.com/role", "https://jobs.example.com/role/", "https://jobs.example.com/old", "https://jobs.example.com/b"]) pages.set(u, posting());

    await expect(discover(searchId)).resolves.toMatchObject({ found: 2, added: 2 });

    const scored = completeJSON.mock.calls.map((c) => c[0] as Call).filter((c) => c.name === "score");
    const sent = scored.flatMap((c) => [...c.user.matchAll(/^\[\d+\] URL: (\S+)/gm)].map((m) => m[1].replace(/\/$/, ""))).sort();
    expect(sent).toEqual(["https://jobs.example.com/b", "https://jobs.example.com/role"]);
    // Employer-page queries point at where the field posts, not only company ATS sites (walkthrough 12-04, #1662).
    const planned = completeJSON.mock.calls.map((c) => c[0] as Call).find((c) => c.name === "queries");
    expect(planned?.user).toContain("site:schoolspring.com");
    expect(planned?.user).toContain("site:governmentjobs.com");
    // Hotels and restaurant groups post on hospitality boards, not company ATS sites (walkthrough 12-05).
    expect(planned?.user).toContain("site:harri.com");
    expect(planned?.user).toContain("site:culinaryagents.com");
    const run = await runRow();
    // Three different pages opened: two scored, one on the board (#1649).
    expect(run.report).toMatchObject({ read: 3 });
    expect(run.report?.tally).toMatchObject({ postings: 2, known: 1, added: 2, unscored: 0 });
  });

  it("counts a page that opens onto a find on the board as read, so the report doesn't say no page opened (#1649)", async () => {
    const [old] = await db.insert(schema.opportunities).values({ company: "Old Co", title: "Lead", fingerprint: "old", sourceUrl: "https://jobs.example.com/old" }).returning();
    await db.insert(schema.userOpportunities).values({ userId, searchId, opportunityId: old.id, score: 4, addedVia: "agent" });
    results.set("design systems lead", [hit("https://go.example.com/old"), hit("https://careers.example.com/role?gh_jid=1")]);
    redirects.set("https://go.example.com/old", "https://jobs.example.com/old");
    redirects.set("https://careers.example.com/role?gh_jid=1", "https://jobs.example.com/old");
    pages.set("https://jobs.example.com/old", posting());

    await discover(searchId);

    const run = await runRow();
    expect(run.report).toMatchObject({ picked: 2, read: 1 });
    expect(run.report?.tally).toMatchObject({ postings: 0, known: 1, added: 0 });
    expect(run.report?.tips.map((t) => t.text).join(" ")).not.toMatch(/couldn't open/);
  });

  it("fills pay from the page when the model misses it", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>Base salary: $190,000 to $230,000 per year.</p>"));
    verdicts.set("https://jobs.example.com/a", { comp_min: null, comp_max: null });
    await discover(searchId);
    expect((await board())[0].compMin).toBe(190000);
  });

  it("takes the page's full range when the model reads only one end, so the find isn't cut as below the floor (#851)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>Base salary: $150,000 to $200,000 per year.</p>"));
    verdicts.set("https://jobs.example.com/a", { comp_min: 150000, comp_max: null });
    await discover(searchId);
    const rows = await db.select({ min: schema.opportunities.compMin, max: schema.opportunities.compMax }).from(schema.opportunities);
    expect(rows).toEqual([{ min: 150000, max: 200000 }]);
  });

  it("keeps pay posted in another currency in that currency, and doesn't cut it against the USD floor (#1095)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>Salary: CA$120,000 - CA$150,000 per year.</p>"));
    verdicts.set("https://jobs.example.com/a", { comp_min: 120000, comp_max: 150000 });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 1 });
    const rows = await db.select({ min: schema.opportunities.compMin, max: schema.opportunities.compMax, currency: schema.opportunities.currency }).from(schema.opportunities);
    expect(rows).toEqual([{ min: 120000, max: 150000, currency: "CAD" }]);
  });

  it("keeps no pay, not dollars, when the page's pay is in a currency the reader can't parse (#1709)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>연봉 ₩90,000,000 - ₩120,000,000</p>"));
    verdicts.set("https://jobs.example.com/a", { comp_min: 90000000, comp_max: 120000000 });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 1 });
    const rows = await db.select({ min: schema.opportunities.compMin, max: schema.opportunities.compMax }).from(schema.opportunities);
    expect(rows).toEqual([{ min: null, max: null }]);
  });

  it("saves euro pay after a k range in euros, and the USD floor leaves it alone (#1709)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>Gehalt: 70-90k € brutto pro Jahr.</p>"));
    verdicts.set("https://jobs.example.com/a", { comp_min: 70000, comp_max: 90000 });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 1 });
    const rows = await db
      .select({ min: schema.opportunities.compMin, max: schema.opportunities.compMax, currency: schema.opportunities.currency })
      .from(schema.opportunities);
    expect(rows).toEqual([{ min: 70000, max: 90000, currency: "EUR" }]);
  });

  it("still saves US dollar pay as USD and cuts it under the floor (#1095)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>Salary: $120,000 - $150,000 per year.</p>"));
    verdicts.set("https://jobs.example.com/a", { comp_min: 120000, comp_max: 150000 });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 0 });
  });

  it("cuts a lone starting pay under the floor, like \"$150,000+\" against $180k (#877)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting());
    verdicts.set("https://jobs.example.com/a", { comp_min: 150000, comp_max: null });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 0 });
  });

  it("says a posting under the floor was left off, not that it is already on the board (#862)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting());
    verdicts.set("https://jobs.example.com/a", { comp_min: 120000, comp_max: 150000 });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 0 });
    expect((await runRow()).progress).toMatchObject({ step: "No new finds this time: 1 under your pay floor" });
  });

  it("reads an hourly rate from the model as no annual pay, and takes the page's annualized range (#702)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a"), hit("https://jobs.example.com/b")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting("<p>Pay: $95 to $110 per hour.</p>"));
    pages.set("https://jobs.example.com/b", posting());
    verdicts.set("https://jobs.example.com/a", { comp_min: 95, comp_max: 110 });
    verdicts.set("https://jobs.example.com/b", { comp_min: 65, comp_max: 85 });
    await discover(searchId);
    const rows = await board();
    expect(rows.find((r) => r.url === "https://jobs.example.com/a")?.compMin).toBe(197600);
    expect(rows.find((r) => r.url === "https://jobs.example.com/b")?.compMin).toBeNull();
    const gaps = await db.select({ score: schema.userOpportunities.score, gap: schema.userOpportunities.reasonsGap }).from(schema.userOpportunities).where(eq(schema.userOpportunities.searchId, searchId));
    expect(gaps.every((g) => !g.gap.some((x) => /below your floor/.test(x)))).toBe(true);
    expect(gaps.map((g) => g.score)).toEqual([5, 5]);
  });

  it("tells the scorer today's date, not the date the server started (#608)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting());
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2031-03-14T12:00:00Z"));
      await discover(searchId);
    } finally {
      vi.useRealTimers();
    }
    const score = completeJSON.mock.calls.map((c) => c[0] as Call & { system: string }).find((c) => c.name === "score");
    expect(score?.system).toContain("Today is 2031-03-14.");
  });

  it("counts a page once when the scorer repeats its index (#612)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting());
    replies.score = (c) => {
      const [first] = scoreReply(c).finds;
      return { finds: [first, { ...first, is_open_job_posting: false }] };
    };
    await expect(discover(searchId)).resolves.toMatchObject({ found: 1, added: 1 });
    expect((await runRow()).report?.tally).toMatchObject({ postings: 1, notPostings: 0, known: 0, added: 1 });
  });

  it("puts each score on its own posting when the scorer numbers its reply from 1 (#1477)", async () => {
    const urls = ["a", "b", "c"].map((x) => `https://jobs.example.com/${x}`);
    results.set("design systems lead", urls.map(hit));
    results.set("design systems lead site:greenhouse.io", []);
    for (const u of urls) pages.set(u, posting());
    replies.score = (c) => ({ finds: scoreReply(c).finds.map((f) => ({ ...f, index: f.index + 1 })) });
    await expect(discover(searchId)).resolves.toMatchObject({ found: 3, added: 3 });
    expect((await board()).map((f) => [f.url, f.company]).sort()).toEqual(urls.map((u) => [u, `Co ${u.split("/").pop()}`]));
  });

  it("reads a reply that counts from 0 as written, even when it skips the first page (#1477)", async () => {
    const urls = ["a", "b", "c"].map((x) => `https://jobs.example.com/${x}`);
    results.set("design systems lead", urls.map(hit));
    results.set("design systems lead site:greenhouse.io", []);
    for (const u of urls) pages.set(u, posting());
    replies.score = (c) => ({ finds: scoreReply(c).finds.slice(1) });
    await discover(searchId);
    expect((await board()).map((f) => [f.url, f.company]).sort()).toEqual(urls.slice(1).map((u) => [u, `Co ${u.split("/").pop()}`]));
  });

  it("counts the queries that fell back to Brave in the run report, and leaves the count off when none did (#987)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    pages.set("https://jobs.example.com/a", posting());
    await discover(searchId);
    expect((await runRow()).report).not.toHaveProperty("fallbacks");

    await db.delete(schema.runs);
    viaBrave.add("design systems lead");
    viaBrave.add("design systems lead site:greenhouse.io");
    await discover(searchId);
    expect((await runRow()).report?.fallbacks).toBe(2);
  });

  it("keeps going when one search fails, and fails the run only when every search does", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    pages.set("https://jobs.example.com/a", posting());
    await expect(discover(searchId)).resolves.toMatchObject({ added: 1 });

    await db.delete(schema.runs);
    results.clear();
    await expect(discover(searchId)).rejects.toThrow("Search backend down");
    expect(await runRow()).toMatchObject({ status: "failed", error: "Search backend down" });
  });

  it("searches the profile's target titles when the model writes no usable queries (#609)", async () => {
    replies.queries = () => ({ queries: ["  ", ""] });
    searchProfile = { summary: "", targetTitles: ["Design Systems Lead", " "], seniority: "", industries: [], strengths: [], proof: [], where: "", pay: "", avoid: [], searchTerms: [] };
    results.set("Design Systems Lead jobs", [hit("https://jobs.example.com/a")]);
    pages.set("https://jobs.example.com/a", posting());
    await expect(discover(searchId)).resolves.toMatchObject({ added: 1 });
    expect(webSearch.mock.calls.map((c) => c[0])).toEqual(["Design Systems Lead jobs"]);
  });

  it("runs a query the model wrote twice once, and the repeat doesn't take a real query's slot (#1476)", async () => {
    const qs = ["Design Systems Lead jobs", "design systems  lead JOBS", " Design Systems Lead jobs ", "a", "b", "c", "d", "e"];
    replies.queries = () => ({ queries: qs });
    for (const q of ["Design Systems Lead jobs", "a", "b", "c", "d", "e"]) results.set(q, []);
    await discover(searchId);
    expect(webSearch.mock.calls.map((c) => c[0])).toEqual(["Design Systems Lead jobs", "a", "b", "c", "d", "e"]);
  });

  it("searches a target title listed twice once (#1476)", async () => {
    replies.queries = () => ({ queries: [] });
    searchProfile = { summary: "", targetTitles: ["Design Systems Lead", "design systems lead"], seniority: "", industries: [], strengths: [], proof: [], where: "", pay: "", avoid: [], searchTerms: [] };
    results.set("Design Systems Lead jobs", []);
    await discover(searchId);
    expect(webSearch.mock.calls.map((c) => c[0])).toEqual(["Design Systems Lead jobs"]);
  });

  it("fails with a plain message when there are no queries and no target titles (#609)", async () => {
    replies.queries = () => ({ queries: [] });
    await expect(discover(searchId)).rejects.toThrow("Couldn't plan any searches from your profile");
    expect(webSearch).not.toHaveBeenCalled();
    expect(await runRow()).toMatchObject({ status: "failed", error: expect.stringContaining("Couldn't plan any searches") });
  });

  it("asks the model to pick when there are more than 15 results, and falls back to the top 15 if that fails", async () => {
    const many = Array.from({ length: 20 }, (_, i) => hit(`https://jobs.example.com/p${i}`));
    results.set("design systems lead", many);
    results.set("design systems lead site:greenhouse.io", []);
    replies.picks = () => ({ picks: [3, 3, 7, 99] });
    await discover(searchId);
    // The model's 2 picks first, then the top results up to 8 (#1662).
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([3, 7, 0, 1, 2, 4, 5, 6].map((n) => `https://jobs.example.com/p${n}`));

    fetchPage.mockClear();
    await db.delete(schema.runs);
    replies.picks = () => {
      throw new Error("Bad JSON");
    };
    await discover(searchId);
    expect(fetchPage).toHaveBeenCalledTimes(15);
  });

  it("fails the run when every scoring call fails, so it retries instead of reporting no matches (#920)", async () => {
    results.set("design systems lead", [hit("https://jobs.example.com/a")]);
    results.set("design systems lead site:greenhouse.io", []);
    pages.set("https://jobs.example.com/a", posting());
    replies.score = () => {
      throw new Error("Model timed out");
    };
    await expect(discover(searchId)).rejects.toThrow("couldn't score any of them");
    expect(await runRow()).toMatchObject({ status: "failed" });
  });

  it("queues the run for the search agent instead of calling a model", async () => {
    provider = "agent";
    await expect(discover(searchId)).resolves.toEqual({ found: 0, added: 0, queued: true });
    expect(await runRow()).toMatchObject({ status: "queued", request: { type: "discover", searchId } });
    expect(completeJSON).not.toHaveBeenCalled();
    expect(await isRunning(userId)).toBe(true);
  });

  it("hands RFP searches to the SAM.gov reader", async () => {
    await db.update(schema.searches).set({ kind: "rfp" }).where(eq(schema.searches.id, searchId));
    await discover(searchId, "manual");
    expect(discoverRfp).toHaveBeenCalledWith(searchId, userId, "manual");
    expect(completeJSON).not.toHaveBeenCalled();
  });

  it("refuses to start over the spend cap, without a run row", async () => {
    assertBudget.mockRejectedValue(new Error("Daily AI budget reached"));
    await expect(discover(searchId)).rejects.toThrow("Daily AI budget reached");
    expect(await runRow()).toBeUndefined();
  });

  it("throws for a search that doesn't exist", async () => {
    await expect(discover("00000000-0000-0000-0000-000000000000")).rejects.toThrow("Search not found");
  });
});

describe("addByUrl (#379)", () => {
  const URL_A = "https://jobs.example.com/a";

  it("adds the posting even when the model calls it a dealbreaker", async () => {
    pages.set(URL_A, posting());
    verdicts.set(URL_A, { dealbreaker: true });
    await expect(addByUrl(searchId, URL_A)).resolves.toEqual({ added: 1 });
    expect(await board()).toMatchObject([{ url: URL_A, via: "manual" }]);
    expect(await runRow()).toMatchObject({ trigger: "url", status: "done", found: 1, added: 1, progress: { step: `Added Design Systems Lead at Co a` } });
  });

  it("says so when the posting is already on the board", async () => {
    pages.set(URL_A, posting());
    await addByUrl(searchId, URL_A);
    await db.delete(schema.runs);
    await expect(addByUrl(searchId, URL_A)).resolves.toEqual({ added: 0 });
    expect((await runRow()).progress).toMatchObject({ step: "That posting is already on your board" });
  });

  it("fails the run with a plain reason when the page won't load", async () => {
    await expect(addByUrl(searchId, URL_A)).rejects.toThrow("Couldn't load that page");
    expect(await runRow()).toMatchObject({ status: "failed", error: "Couldn't load that page" });

    await db.delete(schema.runs);
    fetchPage.mockRejectedValueOnce(new FetchError("That address isn't allowed"));
    await expect(addByUrl(searchId, URL_A)).rejects.toThrow("That address isn't allowed");
  });

  it("says the posting is gone when a closed job lands on the board's list with ?error=true (walkthrough 12-19)", async () => {
    const board = "https://job-boards.greenhouse.io/acme?error=true";
    redirects.set(URL_A, board);
    pages.set(board, posting());
    await expect(addByUrl(searchId, URL_A)).rejects.toThrow("That page is gone. The posting may have closed.");
    expect(await runRow()).toMatchObject({ status: "failed", error: "That page is gone. The posting may have closed." });
    expect(completeJSON).not.toHaveBeenCalledWith(expect.objectContaining({ name: "score" }));
  });

  it("records an error when the page isn't a posting", async () => {
    pages.set(URL_A, posting());
    replies.score = () => ({ finds: [] });
    await expect(addByUrl(searchId, URL_A)).resolves.toEqual({ added: 0 });
    expect(await runRow()).toMatchObject({ status: "failed", error: "That page didn't look like a job posting" });
  });

  it("records an error when the scorer says the page is not a job at all, even with a title (#1662)", async () => {
    pages.set(URL_A, posting());
    verdicts.set(URL_A, { company: "Wikipedia", title: "Warehouse - Wikipedia", is_open_job_posting: false, is_job_posting: false });
    await expect(addByUrl(searchId, URL_A)).resolves.toEqual({ added: 0 });
    expect(await runRow()).toMatchObject({ status: "failed", found: 0, error: "That page didn't look like a job posting" });
    expect(await board()).toEqual([]);
  });

  it("records an error, not 'already on your board', when the scorer finds no company or title (#668)", async () => {
    pages.set(URL_A, posting());
    for (const v of [{ company: "" }, { title: "", is_open_job_posting: false }]) {
      await db.delete(schema.runs);
      verdicts.set(URL_A, v);
      await expect(addByUrl(searchId, URL_A)).resolves.toEqual({ added: 0 });
      const run = await runRow();
      expect(run).toMatchObject({ status: "failed", found: 0, error: "That page didn't look like a job posting" });
      expect(run.progress).not.toMatchObject({ step: "That posting is already on your board" });
    }
    expect(await board()).toEqual([]);
  });

  it("says scoring failed, not that the page isn't a posting, when the model call fails (#628)", async () => {
    pages.set(URL_A, posting());
    replies.score = () => {
      throw new Error("Model timed out");
    };
    const msg = "Lookout couldn't score that posting just now. Try adding it again.";
    await expect(addByUrl(searchId, URL_A)).rejects.toThrow(msg);
    expect(await runRow()).toMatchObject({ status: "failed", error: msg });
  });

  it("queues for the search agent when one is set", async () => {
    provider = "agent";
    await expect(addByUrl(searchId, URL_A)).resolves.toEqual({ added: 0, queued: true });
    expect(await runRow()).toMatchObject({ status: "queued", request: { type: "url", url: URL_A } });
  });
});

describe("isRunning (#379)", () => {
  it("is true only while a run is queued or running", async () => {
    expect(await isRunning(userId)).toBe(false);
    const [run] = await db.insert(schema.runs).values({ userId, searchId, trigger: "manual", status: "running" }).returning();
    expect(await isRunning(userId)).toBe(true);
    await db.update(schema.runs).set({ status: "done" }).where(eq(schema.runs.id, run.id));
    expect(await isRunning(userId)).toBe(false);
  });
});
