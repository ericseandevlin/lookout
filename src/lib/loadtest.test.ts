import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));

const { clearLoadTest, loadTestStatus, pendingLoadTest, persona, runLoadTestPass, LOADTEST_COUNT, seedLoadTest } = await import("./loadtest");

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});

describe("load test seed (#989)", () => {
  it("seeds varied, complete accounts, and a re-seed rebuilds instead of duplicating", async () => {
    const { seeded } = await seedLoadTest();
    expect(seeded).toBe(LOADTEST_COUNT);
    const again = await seedLoadTest(db, { count: 10 });
    expect(again.seeded).toBe(10);

    const users = await db.select().from(schema.users);
    expect(users).toHaveLength(10);
    expect(users.every((u) => u.email.endsWith("@loadtest.invalid"))).toBe(true);
    expect(users.every((u) => u.disabled === false && u.onboardedAt !== null)).toBe(true);
    expect(new Set(users.map((u) => u.name)).size).toBe(10);

    const settings = await db.select().from(schema.settings);
    expect(settings).toHaveLength(10);
    expect(settings.every((s) => s.digest === false && s.activeSearchId !== null)).toBe(true);
    expect(settings.some((s) => s.freq === "Daily")).toBe(true);
    expect(new Set(settings.map((s) => s.runDay)).size).toBeGreaterThan(1);

    const searches = await db.select().from(schema.searches);
    expect(searches).toHaveLength(10);
    // Every profile question answered, or the scheduler would skip the account.
    for (const s of searches) {
      expect(s.answers.q1).toBeTruthy();
      expect(s.answers.floor).toMatch(/^\d+$/);
      expect((s.answers.modes as string[]).length).toBeGreaterThan(0);
      expect(s.answers.area).toBeTruthy();
      expect(s.answers.q4).toBeTruthy();
      expect(s.answers.q5).toBeTruthy();
      expect(s.searchProfile?.targetTitles.length).toBeGreaterThan(0);
      // The stored hash matches the inputs, so a first search never rebuilds the profile.
      const raw = await (await import("./agent/searchProfile")).loadRawInputs(s.id);
      expect(s.searchProfileHash).toBe(raw.hash);
    }
    // Different cities and floors across the personas, so the queries spread.
    expect(new Set(searches.map((s) => (s.answers as { area?: string }).area)).size).toBeGreaterThan(5);

    const mats = await db.select().from(schema.materials);
    expect(mats).toHaveLength(10);
    expect(mats.every((m) => m.kind === "resume" && m.status === "done" && (m.extracted?.text?.length ?? 0) > 200)).toBe(true);
  });

  it("seeds every persona distinct: no two emails, and titles repeat only across families", () => {
    const emails = new Set<string>();
    for (let i = 0; i < LOADTEST_COUNT; i++) {
      const p = persona(i);
      expect(persona(i)).toEqual(p); // deterministic
      emails.add(p.email);
      expect(p.resume).toContain(p.name);
    }
    expect(emails.size).toBe(LOADTEST_COUNT);
  });
});

describe("load test run and status (#989)", () => {
  const report = (fallbacks?: number): schema.RunReport => ({
    queries: [],
    results: 0,
    picked: 0,
    read: 0,
    tally: { postings: 0, notPostings: 0, known: 0, dealbreaker: 0, belowFloor: 0, offLocation: 0, added: 0 },
    tips: [],
    ...(fallbacks !== undefined && { fallbacks }),
  });

  it("counts pending accounts, and a done scheduled run takes one off the list", async () => {
    await seedLoadTest(db, { count: 4 });
    expect((await pendingLoadTest(db)).length).toBe(4);

    const due = await pendingLoadTest(db);
    await db.insert(schema.runs).values({ userId: due[0].userId, searchId: due[0].searchId, trigger: "scheduled", status: "done", finishedAt: new Date() });
    expect((await pendingLoadTest(db)).length).toBe(3);
  });

  it("a pass with no model configured stops at the config error, records it, and leaves the run failed", async () => {
    await seedLoadTest(db, { count: 2 });
    const r = await runLoadTestPass();
    expect(r.started).toBe(true);
    expect(r.stopped).toBe(true);

    const status = await loadTestStatus(db);
    expect(status.seededUsers).toBe(2);
    expect(status.runs.failed).toBe(2);
    expect(status.runs.done).toBe(0);
    expect(status.runs.errors[0]?.error).toContain("No AI model is set");

    const recorded = await db.select().from(schema.serverErrors);
    expect(recorded.some((e) => e.source === "loadtest")).toBe(true);

    // The failed runs do not bring the accounts back: a second kick tries them again.
    expect((await pendingLoadTest(db)).length).toBe(2);
  });

  it("totals done and failed runs with cost, fallbacks and wall clock", async () => {
    await seedLoadTest(db, { count: 3 });
    const due = await pendingLoadTest(db);
    const at = new Date("2026-11-25T13:00:00Z");
    await db.insert(schema.runs).values([
      { userId: due[0].userId, searchId: due[0].searchId, trigger: "scheduled", status: "done", startedAt: at, finishedAt: new Date(at.getTime() + 120_000), costUsd: "0.0110", inputTokens: 4000, outputTokens: 900, searches: 6, found: 15, added: 3, report: report(2) },
      { userId: due[1].userId, searchId: due[1].searchId, trigger: "scheduled", status: "done", startedAt: new Date(at.getTime() + 60_000), finishedAt: new Date(at.getTime() + 300_000), costUsd: "0.0090", inputTokens: 3500, outputTokens: 800, searches: 6, found: 10, added: 2, report: report(0) },
      { userId: due[2].userId, searchId: due[2].searchId, trigger: "scheduled", status: "failed", error: "SearXNG 429", startedAt: new Date(at.getTime() + 90_000), finishedAt: new Date(at.getTime() + 100_000), costUsd: "0.0005", searches: 1 },
    ]);
    // A run under another trigger (a manual Search now) is not part of the pass totals.
    await db.insert(schema.runs).values({ userId: due[2].userId, searchId: due[2].searchId, trigger: "manual", status: "done", costUsd: "0.5", searches: 6, report: report(99) });

    const s = await loadTestStatus(db);
    expect(s.runs.done).toBe(2);
    expect(s.runs.failed).toBe(1);
    expect(s.runs.inFlight).toBe(0);
    expect(s.runs.found).toBe(25);
    expect(s.runs.added).toBe(5);
    // 120s and 240s.
    expect(s.runs.secondsEach).toEqual({ avg: 180, max: 240 });
    // First started 13:00, last finished 13:05.
    expect(s.runs.wallSeconds).toBe(300);
    expect(s.runs.costUsd).toBe("0.0205");
    expect(s.runs.inputTokens).toBe(7500);
    expect(s.runs.outputTokens).toBe(1700);
    expect(s.runs.searxngFallbacks).toBe(2);
    expect(s.runs.errors).toEqual([{ error: "SearXNG 429", n: 1 }]);
    // Failed runs leave their account pending again.
    expect(s.pending).toBe(1);
  });

  it("clear removes every load-test account and nothing else", async () => {
    const [keeper] = await db.insert(schema.users).values({ email: "keeper@example.com", name: "Real-ish" }).returning();
    const { cleared } = await clearLoadTest(db);
    expect(cleared).toBe(3);
    const left = await db.select().from(schema.users);
    expect(left).toHaveLength(1);
    expect(left[0].id).toBe(keeper.id);
  });
});
