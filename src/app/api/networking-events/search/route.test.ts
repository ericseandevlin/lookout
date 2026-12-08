import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
let current: typeof schema.users.$inferSelect | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => current, refreshSession: async () => {} }));
// The search itself calls the model; a stand-in records that it started. Prefs and "running" stay real.
const searchEventsNow = vi.fn<(userId: string) => Promise<number>>(async () => 0);
vi.mock("@/lib/agent/networking", async (real) => ({ ...(await real<typeof import("@/lib/agent/networking")>()), searchEventsNow }));
const assertBudget = vi.fn<(userId: string) => Promise<void>>(async () => {});
vi.mock("@/lib/ai/runs", async (real) => ({ ...(await real<typeof import("@/lib/ai/runs")>()), assertBudget }));
let ai: { provider: string; model: string } = { provider: "openai", model: "some/model" };
vi.mock("@/lib/config", async (real) => ({ ...(await real<typeof import("@/lib/config")>()), getAiConfig: async () => ai }));

const { POST } = await import("./route");
const { BudgetError } = await import("@/lib/ai/runs");

const search = () => POST(new Request("https://lookout.test/api/networking-events/search", { method: "POST" }), {});
const error = async (res: Response) => ((await res.json()) as { error: string }).error;
const user = async (email: string, interests = "design systems") => {
  const [u] = await db.insert(schema.users).values({ email }).returning();
  await db.insert(schema.profiles).values({ userId: u.id, eventInterests: interests });
  return u;
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  process.env.FEATURE_EVENTS = "on";
  ai = { provider: "openai", model: "some/model" };
  searchEventsNow.mockClear();
  assertBudget.mockReset();
  assertBudget.mockImplementation(async () => {});
  await db.delete(schema.rateLimits);
  await db.delete(schema.users);
  current = await user("a@example.com");
});
afterEach(() => {
  delete process.env.FEATURE_EVENTS;
});

describe("POST /api/networking-events/search (#265, #2191)", () => {
  it("is not found with the EVENTS feature off, and needs a session", async () => {
    delete process.env.FEATURE_EVENTS;
    expect((await search()).status).toBe(404);
    process.env.FEATURE_EVENTS = "on";
    current = null;
    expect((await search()).status).toBe(401);
    expect(searchEventsNow).not.toHaveBeenCalled();
  });

  it("starts the search for the session's person in the background and answers 202", async () => {
    const res = await search();
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ started: true });
    expect(assertBudget).toHaveBeenCalledWith(current!.id);
    expect(searchEventsNow).toHaveBeenCalledTimes(1);
    expect(searchEventsNow).toHaveBeenCalledWith(current!.id);
  });

  it("asks for an interest first, with no profile or an empty one", async () => {
    await db.update(schema.profiles).set({ eventInterests: "" });
    const res = await search();
    expect(res.status).toBe(409);
    expect(await error(res)).toMatch(/Pick an interest first/);
    await db.delete(schema.profiles);
    expect((await search()).status).toBe(409);
    expect(searchEventsNow).not.toHaveBeenCalled();
  });

  it("refuses a second search while one is running, but not after it finished or for someone else", async () => {
    await db.insert(schema.runs).values({ userId: current!.id, trigger: "events", status: "running" });
    const res = await search();
    expect(res.status).toBe(409);
    expect(await error(res)).toMatch(/already running/);
    const me = current;
    current = await user("b@example.com");
    expect((await search()).status).toBe(202);
    current = me;
    await db.update(schema.runs).set({ status: "done" });
    expect((await search()).status).toBe(202);
    expect(searchEventsNow).toHaveBeenCalledTimes(2);
  });

  it("gives 429 with the budget message when the cap is hit, and any other error stays a 500", async () => {
    assertBudget.mockRejectedValueOnce(new BudgetError("Daily AI budget reached."));
    const res = await search();
    expect(res.status).toBe(429);
    expect(await error(res)).toBe("Daily AI budget reached.");
    assertBudget.mockRejectedValueOnce(new Error("db down"));
    const other = await search();
    expect(other.status).toBe(500);
    expect(await error(other)).toBe("Something went wrong");
    expect(searchEventsNow).not.toHaveBeenCalled();
  });

  it("needs an AI model: 503 with no model or the agent provider", async () => {
    ai = { provider: "openai", model: "" };
    const res = await search();
    expect(res.status).toBe(503);
    expect(await error(res)).toMatch(/needs an AI model/);
    ai = { provider: "agent", model: "some/model" };
    expect((await search()).status).toBe(503);
    expect(searchEventsNow).not.toHaveBeenCalled();
  });

  it("allows 3 on-demand searches a day per person, then 429", async () => {
    for (let i = 0; i < 3; i++) expect((await search()).status).toBe(202);
    const res = await search();
    expect(res.status).toBe(429);
    expect(await error(res)).toMatch(/3 times a day/);
    expect(searchEventsNow).toHaveBeenCalledTimes(3);
    current = await user("b@example.com");
    expect((await search()).status).toBe(202);
  });
});
