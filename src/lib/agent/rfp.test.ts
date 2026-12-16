import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));

type Req = { name: string; system: string; user: string };
type Find = { index: number; score: number; reasons_match: string[]; reasons_gap: string[]; location_fit: boolean; dealbreaker: boolean };
const fit = (index: number, over: Partial<Find> = {}): Find => ({ index, score: 4, reasons_match: ["Event work you do"], reasons_gap: [], location_fit: true, dealbreaker: false, ...over });
// The model: by default every notice in a batch scores 4.
const completeJSON = vi.fn(async (req: Req) => ({ finds: [...req.user.matchAll(/^\[(\d+)\]$/gm)].map((m) => fit(Number(m[1]))) }));
vi.mock("@/lib/ai/llm", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/llm")>()), completeJSON }));
// The search profile is built by its own tests; here there isn't one.
vi.mock("./searchProfile", async (orig) => ({ ...(await orig<typeof import("./searchProfile")>()), ensureSearchProfile: vi.fn(async () => ({ profile: null, rebuilt: false })) }));

const { discoverRfp } = await import("./rfp");

const ymd = (days: number) => new Date(Date.now() + days * 24 * 3600_000).toISOString().slice(0, 10);

/** One SAM.gov record, open and due in two weeks. */
const notice = (id: string, over: Record<string, unknown> = {}) => ({
  noticeId: id,
  title: `Event Production ${id}`,
  fullParentPathName: "GENERAL SERVICES ADMINISTRATION.PUBLIC BUILDINGS SERVICE",
  postedDate: ymd(-3),
  type: "Solicitation",
  typeOfSetAside: null,
  typeOfSetAsideDescription: null,
  responseDeadLine: `${ymd(14)}T17:00:00-05:00`,
  naicsCode: "561920",
  active: "Yes",
  award: null,
  placeOfPerformance: { city: { name: "New York" }, state: { code: "NY" } },
  uiLink: `https://sam.gov/opp/${id}/view`,
  ...over,
});

let sam: (url: URL) => Response;
let cityRecord: (url: URL) => Response;
let laRamp: (url: URL) => Response;
let delaware: (url: URL) => Response;
const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const url = new URL(String(input));
  if (url.hostname === "data.cityofnewyork.us") return cityRecord(url);
  if (url.hostname === "data.lacity.org") return laRamp(url);
  if (url.hostname === "data.delaware.gov") return delaware(url);
  return sam(url);
});
/** One LA RAMP row, open and closing in two weeks (2pm in Los Angeles). */
const rampRow = (id: string, over: Record<string, unknown> = {}) => ({
  rampid: id,
  title: `Park Security Services ${id} - Closing: 1/26/2027 2:00 PM`,
  stagename: "Open",
  category: "Personal Services",
  type: "RFP - Request For Proposal",
  bidpost: `${ymd(-2)}T18:00:00.000`,
  closedate: `${ymd(14)}T22:00:00.000`,
  department: "Recreation and Parks",
  url: { url: `https://www.rampla.org/s/opportunity-details?id=${id}` },
  ...over,
});
/** One NYC City Record row, open and due in two weeks. */
const cityRow = (id: string, over: Record<string, unknown> = {}) => ({
  request_id: id,
  short_title: `Website Redesign ${id}`,
  agency_name: "Design and Construction",
  start_date: `${ymd(-2)}T00:00:00.000`,
  due_date: `${ymd(14)}T15:00:00.000`,
  selection_method_description: "Competitive Sealed Proposals",
  category_description: "Services (other than human services)",
  ...over,
});
let userId: string;
let searchId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  completeJSON.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("SAM_API_KEY", "k".repeat(40));
  sam = () => Response.json({ totalRecords: 2, opportunitiesData: [notice("n1"), notice("n2")] });
  cityRecord = () => Response.json([cityRow("c1")]);
  laRamp = () => Response.json([rampRow("r1")]);
  delaware = () =>
    Response.json([{ contractnumber: "AOA27-CFPA01-ACFR", contracttitle: "State of Delaware ACFR and Related Audits", opendate: `${ymd(-5)}T00:00:00.000`, deadlinedate: `${ymd(20)}T00:00:00.000`, agencycode: "AOA", unspsc: "8411;9315", bidurl: { url: "https://mmp.delaware.gov/Bids/Details/9406" } }]);
  await db.delete(schema.runs);
  await db.delete(schema.opportunities);
  await db.delete(schema.users);
  [{ id: userId }] = await db.insert(schema.users).values({ email: "me@example.com", name: "Pat Lee" }).returning();
  [{ id: searchId }] = await db.insert(schema.searches).values({ userId, name: "Bids", kind: "rfp", answers: { naics: "561920" } }).returning();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const board = () =>
  db
    .select()
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .where(eq(schema.userOpportunities.searchId, searchId));
const runs = () => db.select().from(schema.runs).where(eq(schema.runs.userId, userId));

describe("discoverRfp (#272)", () => {
  it("needs a SAM.gov key and starts no run without one", async () => {
    vi.stubEnv("SAM_API_KEY", "");
    await expect(discoverRfp(searchId, userId, "manual")).rejects.toThrow("SAM_API_KEY");
    expect(await runs()).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("scores open notices and saves them as rfp finds on the search", async () => {
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out).toMatchObject({ found: 2, added: 2 });

    const rows = await board();
    expect(rows.map((r) => r.opportunities.fingerprint).sort()).toEqual(["sam:n1", "sam:n2"]);
    const [r] = rows;
    expect(r.opportunities.type).toBe("rfp");
    expect(r.opportunities.company).toBe("Public Buildings Service");
    expect(r.opportunities.attributes).toMatchObject({ due: ymd(14), source: "sam.gov" });
    expect(r.user_opportunities).toMatchObject({ userId, score: 4, addedVia: "agent" });

    const [run] = await runs();
    expect(run).toMatchObject({ id: out.runId, status: "done", found: 2, added: 2, searchId });
    // The key goes to SAM.gov and only there.
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get("api_key")).toBe("k".repeat(40));
    expect(url.searchParams.get("ncode")).toBe("561920");
  });

  it("tells the model today's date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2031-03-04T15:00:00Z"));
      sam = () => Response.json({ opportunitiesData: [notice("n1")] });
      await discoverRfp(searchId, userId, "manual");
      expect(completeJSON.mock.calls[0][0].system).toContain("Today is 2031-03-04.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the model the app's local date, not UTC's (#2444)", async () => {
    vi.stubEnv("APP_TZ", "America/New_York");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2031-03-05T02:00:00Z")); // 9pm on Mar 4 in New York
      sam = () => Response.json({ opportunitiesData: [notice("n1")] });
      await discoverRfp(searchId, userId, "manual");
      expect(completeJSON.mock.calls[0][0].system).toContain("Today is 2031-03-04.");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("doesn't score a notice already on the board again", async () => {
    await discoverRfp(searchId, userId, "scheduled");
    completeJSON.mockClear();
    sam = () => Response.json({ opportunitiesData: [notice("n1"), notice("n2"), notice("n3")] });
    const out = await discoverRfp(searchId, userId, "scheduled");
    expect(out).toMatchObject({ found: 1, added: 1 });
    const user = completeJSON.mock.calls[0][0].user;
    expect(user).toContain("Event Production n3");
    expect(user).not.toContain("Event Production n1");
  });

  it("drops notices outside the states the geo answer names (#272)", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "New York and New Jersey only" } }).where(eq(schema.searches.id, searchId));
    cityRecord = () => Response.json([]);
    sam = () =>
      Response.json({ opportunitiesData: [notice("n1"), notice("n2", { placeOfPerformance: { city: { name: "San Diego" }, state: { code: "CA" } } }), notice("n3", { placeOfPerformance: null })] });
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out).toMatchObject({ found: 2, added: 2 });
    // The out-of-state notice is never scored; the one with no place of performance still is.
    const user = completeJSON.mock.calls[0][0].user;
    expect(user).toContain("Event Production n1");
    expect(user).toContain("Event Production n3");
    expect(user).not.toContain("Event Production n2");
    expect((await board()).map((r) => r.opportunities.fingerprint).sort()).toEqual(["sam:n1", "sam:n3"]);
  });

  it("reads NYC City Record too when the geo answer names New York (#272)", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "NYC" } }).where(eq(schema.searches.id, searchId));
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out).toMatchObject({ found: 3, added: 3 });
    const rows = await board();
    expect(rows.map((r) => r.opportunities.fingerprint).sort()).toEqual(["nycr:c1", "sam:n1", "sam:n2"]);
    const city = rows.find((r) => r.opportunities.fingerprint === "nycr:c1")!;
    expect(city.opportunities).toMatchObject({ company: "Design and Construction", sourceUrl: "https://a856-cityrecord.nyc.gov/RequestDetail/c1", location: "New York, NY" });
    expect(city.opportunities.attributes).toMatchObject({ due: ymd(14), source: "nyc-city-record" });
    // City Record gets no key.
    const cityUrl = fetchMock.mock.calls.map((c) => new URL(String(c[0]))).find((u) => u.hostname === "data.cityofnewyork.us")!;
    expect(cityUrl.searchParams.get("api_key")).toBeNull();

    // A second run doesn't score the City Record notice again.
    completeJSON.mockClear();
    cityRecord = () => Response.json([cityRow("c1"), cityRow("c2")]);
    expect(await discoverRfp(searchId, userId, "manual")).toMatchObject({ found: 1, added: 1 });
    expect(completeJSON.mock.calls[0][0].user).not.toContain("Website Redesign c1");
  });

  it("reads LA RAMP when the geo answer names Los Angeles, and keeps California notices (#272)", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "Los Angeles and New York" } }).where(eq(schema.searches.id, searchId));
    sam = () => Response.json({ opportunitiesData: [notice("n1"), notice("n2", { placeOfPerformance: { city: { name: "Los Angeles" }, state: { code: "CA" } } })] });
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out).toMatchObject({ found: 4, added: 4 });
    const rows = await board();
    expect(rows.map((r) => r.opportunities.fingerprint).sort()).toEqual(["nycr:c1", "ramp:r1", "sam:n1", "sam:n2"]);
    const la = rows.find((r) => r.opportunities.fingerprint === "ramp:r1")!;
    expect(la.opportunities).toMatchObject({ company: "Recreation and Parks", title: "Park Security Services r1", location: "Los Angeles, CA", sourceUrl: "https://www.rampla.org/s/opportunity-details?id=r1" });
    expect(la.opportunities.attributes).toMatchObject({ due: ymd(14), source: "la-ramp" });
    expect((await runs())[0].report?.queries).toContain("LA RAMP open solicitations");
  });

  it("keeps a named city's state when the rest of the geo answer names other states", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "Long Beach and Nevada" } }).where(eq(schema.searches.id, searchId));
    sam = () => Response.json({ opportunitiesData: [] });
    expect(await discoverRfp(searchId, userId, "manual")).toMatchObject({ added: 1 });
    expect((await board()).map((r) => r.opportunities.fingerprint)).toEqual(["ramp:r1"]);
  });

  it("fails only when SAM.gov and every portal it read are down", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "NYC and LA County" } }).where(eq(schema.searches.id, searchId));
    sam = () => new Response("forbidden", { status: 403 });
    cityRecord = () => new Response("down", { status: 500 });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await discoverRfp(searchId, userId, "manual")).toMatchObject({ added: 1 });
    laRamp = () => new Response("down", { status: 503 });
    await expect(discoverRfp(searchId, userId, "manual")).rejects.toThrow("couldn't reach SAM.gov, NYC City Record or LA RAMP");
    err.mockRestore();
  });

  it("reads Delaware Bids when the geo answer names Delaware (#272)", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "Delaware and Maryland" } }).where(eq(schema.searches.id, searchId));
    sam = () => Response.json({ opportunitiesData: [] });
    expect(await discoverRfp(searchId, userId, "manual")).toMatchObject({ added: 1 });
    const [de] = await board();
    expect(de.opportunities).toMatchObject({ fingerprint: "de:AOA27-CFPA01-ACFR", company: "Delaware Auditor of Accounts", location: "Delaware", sourceUrl: "https://mmp.delaware.gov/Bids/Details/9406" });
    expect(de.opportunities.attributes).toMatchObject({ due: ymd(20), source: "delaware-bids" });
    expect(fetchMock.mock.calls.some((c) => new URL(String(c[0])).hostname === "data.lacity.org")).toBe(false);
  });

  it("doesn't read City Record when the geo answer is elsewhere", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "Texas" } }).where(eq(schema.searches.id, searchId));
    sam = () => Response.json({ opportunitiesData: [] });
    await discoverRfp(searchId, userId, "manual");
    expect(fetchMock.mock.calls.every((c) => new URL(String(c[0])).hostname === "api.sam.gov")).toBe(true);
  });

  it("keeps going with City Record when SAM.gov fails, and fails only when both do", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", geo: "New York" } }).where(eq(schema.searches.id, searchId));
    sam = () => new Response("forbidden", { status: 403 });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await discoverRfp(searchId, userId, "manual")).toMatchObject({ added: 1 });
    cityRecord = () => new Response("down", { status: 500 });
    await expect(discoverRfp(searchId, userId, "manual")).rejects.toThrow("couldn't reach SAM.gov or NYC City Record");
    err.mockRestore();
  });

  it("leaves out dealbreakers", async () => {
    completeJSON.mockImplementationOnce(async () => ({ finds: [fit(0), fit(1, { dealbreaker: true, score: 1 })] }));
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out.added).toBe(1);
    expect((await board()).map((r) => r.opportunities.fingerprint)).toEqual(["sam:n1"]);
  });

  it("counts a notice the model scores twice once, and not as already on the board (#1284)", async () => {
    completeJSON.mockImplementationOnce(async () => ({ finds: [fit(0), fit(0, { score: 2 }), fit(1)] }));
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out).toMatchObject({ found: 2, added: 2 });
    expect((await board()).map((r) => r.user_opportunities.score).sort()).toEqual([4, 4]);
    expect((await runs())[0].report?.tally.known ?? 0).toBe(0);
  });

  it("reads a reply counted from 1 as the notices it means (#2506)", async () => {
    completeJSON.mockImplementationOnce(async () => ({ finds: [fit(1, { score: 5 }), fit(2, { score: 2 })] }));
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out).toMatchObject({ found: 2, added: 2 });
    const rows = (await board()).map((r) => [r.opportunities.fingerprint, r.user_opportunities.score]);
    expect(rows.sort()).toEqual([
      ["sam:n1", 5],
      ["sam:n2", 2],
    ]);
  });

  it("keeps a reply counted from 0 that skips the first notice as written (#2506)", async () => {
    completeJSON.mockImplementationOnce(async () => ({ finds: [fit(1, { score: 3 })] }));
    await discoverRfp(searchId, userId, "manual");
    expect((await board()).map((r) => [r.opportunities.fingerprint, r.user_opportunities.score])).toEqual([["sam:n2", 3]]);
    expect((await runs())[0].report?.tally.unscored).toBe(1);
  });

  it("reports nothing unscored when every notice gets a score (#2506)", async () => {
    await discoverRfp(searchId, userId, "manual");
    expect((await runs())[0].report?.tally.unscored).toBe(0);
  });

  it("leaves out a notice valued under the floor (#740)", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920", floor: "$500k" } }).where(eq(schema.searches.id, searchId));
    sam = () => Response.json({ totalRecords: 2, opportunitiesData: [notice("n1"), notice("n2", { award: { amount: "100000" } })] });
    const out = await discoverRfp(searchId, userId, "manual");
    expect(out.added).toBe(1);
    expect((await runs())[0].report?.tally.belowFloor).toBe(1);
    expect((await board()).map((r) => r.opportunities.fingerprint)).toEqual(["sam:n1"]);
  });

  it("keeps going when SAM.gov fails one query", async () => {
    await db.update(schema.searches).set({ answers: { naics: "561920, 711310" } }).where(eq(schema.searches.id, searchId));
    sam = (url) => (url.searchParams.get("ncode") === "711310" ? new Response("busy", { status: 503 }) : Response.json({ opportunitiesData: [notice("n1")] }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await discoverRfp(searchId, userId, "manual");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out.added).toBe(1);
    // The logged error never carries the URL, since it holds the key.
    expect(JSON.stringify(err.mock.calls)).not.toContain("k".repeat(40));
    err.mockRestore();
  });

  it("fails the run when every SAM.gov query fails, instead of 'no new solicitations' (#1359)", async () => {
    sam = () => new Response("forbidden", { status: 403 });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(discoverRfp(searchId, userId, "manual")).rejects.toThrow("couldn't reach SAM.gov");
    err.mockRestore();
    expect(completeJSON).not.toHaveBeenCalled();
    const [run] = await runs();
    expect(run.status).toBe("failed");
    expect(run.error).toContain("couldn't reach SAM.gov");
  });

  it("skips a batch the model fails on and saves the rest", async () => {
    // Seven notices are two batches of six and one.
    sam = () => Response.json({ opportunitiesData: Array.from({ length: 7 }, (_, i) => notice(`n${i}`)) });
    completeJSON.mockRejectedValueOnce(new Error("model down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await discoverRfp(searchId, userId, "manual");
    err.mockRestore();
    expect(completeJSON).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ found: 1, added: 1 });
    expect((await runs())[0].status).toBe("done");
  });

  it("fails the run when every scoring batch fails, so an outage isn't today's search (#1359)", async () => {
    completeJSON.mockRejectedValueOnce(new Error("model down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(discoverRfp(searchId, userId, "manual")).rejects.toThrow("couldn't score any of them");
    err.mockRestore();
    expect(await board()).toEqual([]);
    const [run] = await runs();
    expect(run.status).toBe("failed");
    expect(run.error).toBe("Lookout found 2 notices but couldn't score any of them. It will try again later.");
  });

  it("finishes with nothing found when SAM.gov has no open notices", async () => {
    sam = () => Response.json({ totalRecords: 0, opportunitiesData: [] });
    const out = await discoverRfp(searchId, userId, "manual");
    expect(completeJSON).not.toHaveBeenCalled();
    expect(out).toMatchObject({ found: 0, added: 0 });
    expect((await runs())[0].status).toBe("done");
  });
});
