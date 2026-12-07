import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, so the real rate limit counts in it.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
type User = typeof schema.users.$inferSelect;
let me: User | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => me, refreshSession: async () => {} }));

// The interview itself makes model calls; this file tests only what the route adds around it (#2174).
const session = vi.hoisted(() => ({
  act: vi.fn(async () => ({ note: "Saved." })),
  earlierTurns: vi.fn(async () => ({ turns: [], more: false })),
  interviewView: vi.fn(async (_userId: string, note: string | null = null) => ({ view: true, note })),
  openInterview: vi.fn(async () => ({ open: true })),
}));
vi.mock("@/lib/interview/session", () => session);

const { GET, POST } = await import("./route");

const url = (q = "") => `https://lookout.test/api/interview${q}`;
const get = (q = "") => GET(new Request(url(q)), {});
const post = (b: unknown) =>
  POST(new Request(url(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), {});

const TURN = "11111111-1111-4111-8111-111111111111";
const APP = "22222222-2222-4222-8222-222222222222";

let alice: User, bob: User;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv("FEATURE_INTERVIEW", "on");
  vi.clearAllMocks();
  await db.delete(schema.rateLimits);
  await db.delete(schema.users);
  alice = (await db.insert(schema.users).values({ email: "alice@example.com" }).returning())[0];
  bob = (await db.insert(schema.users).values({ email: "bob@example.com" }).returning())[0];
  me = alice;
});

describe("FEATURE_INTERVIEW off", () => {
  it("hides GET and POST with a 404 and never opens or saves a turn", async () => {
    vi.stubEnv("FEATURE_INTERVIEW", "");
    expect((await get()).status).toBe(404);
    expect((await get("?earlier=1")).status).toBe(404);
    expect((await post({ turnId: TURN, action: "answer", text: "Hi" })).status).toBe(404);
    expect(session.openInterview).not.toHaveBeenCalled();
    expect(session.earlierTurns).not.toHaveBeenCalled();
    expect(session.act).not.toHaveBeenCalled();
  });
});

describe("signed out", () => {
  it("gets a 401 on GET and POST", async () => {
    me = null;
    expect((await get()).status).toBe(401);
    expect((await post({ turnId: TURN, action: "answer", text: "Hi" })).status).toBe(401);
    expect(session.act).not.toHaveBeenCalled();
  });
});

describe("GET /api/interview", () => {
  it("opens the interview for the signed-in person", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ open: true });
    expect(session.openInterview).toHaveBeenCalledWith(alice.id, undefined);
  });

  it("passes ?app= on when it is a uuid, and drops it when it is not", async () => {
    await get(`?app=${APP}`);
    expect(session.openInterview).toHaveBeenLastCalledWith(alice.id, APP);
    await get("?app=not-a-uuid");
    expect(session.openInterview).toHaveBeenLastCalledWith(alice.id, undefined);
  });

  it("?earlier=1 returns a page of earlier answers, from the newest or before a turn", async () => {
    const res = await get("?earlier=1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ turns: [], more: false });
    expect(session.earlierTurns).toHaveBeenLastCalledWith(alice.id, null);
    await get(`?earlier=1&before=${TURN}`);
    expect(session.earlierTurns).toHaveBeenLastCalledWith(alice.id, TURN);
    expect(session.openInterview).not.toHaveBeenCalled();
  });

  it("refuses a before= that is not a turn id with a 400", async () => {
    const res = await get("?earlier=1&before=abc");
    expect(res.status).toBe(400);
    expect(session.earlierTurns).not.toHaveBeenCalled();
  });
});

describe("POST /api/interview", () => {
  it("saves an answer and returns the next view with its note", async () => {
    const res = await post({ turnId: TURN, action: "answer", text: "Led a team of 6", app: APP });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ view: true, note: "Saved." });
    expect(session.act).toHaveBeenCalledWith(alice.id, TURN, "answer", "Led a team of 6", APP);
    expect(session.interviewView).toHaveBeenCalledWith(alice.id, "Saved.");
  });

  it("saves the old not_applicable action as a skip, with empty text by default", async () => {
    await post({ turnId: TURN, action: "not_applicable" });
    expect(session.act).toHaveBeenCalledWith(alice.id, TURN, "skip", "", undefined);
  });

  it("refuses a bad turn id, an unknown action, or text over 4000 characters with a 400", async () => {
    expect((await post({ turnId: "abc", action: "answer", text: "Hi" })).status).toBe(400);
    expect((await post({ turnId: TURN, action: "delete", text: "Hi" })).status).toBe(400);
    expect((await post({ turnId: TURN, action: "answer", text: "x".repeat(4001) })).status).toBe(400);
    expect((await post({ turnId: TURN, action: "answer", text: "Hi", app: "not-a-uuid" })).status).toBe(400);
    expect(session.act).not.toHaveBeenCalled();
  });

  it("allows 30 answers in 10 minutes per person, then a 429 without saving", async () => {
    for (let i = 0; i < 30; i++) expect((await post({ turnId: TURN, action: "skip" })).status).toBe(200);
    const res = await post({ turnId: TURN, action: "answer", text: "One more" });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/short break/);
    expect(session.act).toHaveBeenCalledTimes(30);
    // The limit is per person: Bob is not held back by Alice's answers.
    me = bob;
    expect((await post({ turnId: TURN, action: "answer", text: "Hi" })).status).toBe(200);
  });
});
