import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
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

const { GET } = await import("./route");
const { PATCH, DELETE } = await import("./[id]/route");

const url = (id = "") => `https://lookout.test/api/facts${id && `/${id}`}`;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const list = () => GET(new Request(url()), {});
const patch = (id: string, b: unknown) =>
  PATCH(new Request(url(id), { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), ctx(id));
const del = (id: string) => DELETE(new Request(url(id), { method: "DELETE" }), ctx(id));

const user = async (email: string) => (await db.insert(schema.users).values({ email }).returning())[0];
type NewFact = Partial<typeof schema.profileFacts.$inferInsert> & { text: string };
const fact = async (u: User, v: NewFact) =>
  (await db.insert(schema.profileFacts).values({ userId: u.id, kind: "result", source: "interview", ...v }).returning())[0];
const stored = async (id: string) => (await db.select().from(schema.profileFacts).where(eq(schema.profileFacts.id, id)))[0];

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
  await db.delete(schema.users);
  alice = await user("alice@example.com");
  bob = await user("bob@example.com");
  me = alice;
});

describe("FEATURE_INTERVIEW off", () => {
  it("hides every facts route with a 404 and changes nothing", async () => {
    vi.stubEnv("FEATURE_INTERVIEW", "");
    const f = await fact(alice, { text: "Led a team of 6" });
    expect((await list()).status).toBe(404);
    expect((await patch(f.id, { text: "Changed" })).status).toBe(404);
    expect((await del(f.id)).status).toBe(404);
    expect((await stored(f.id)).text).toBe("Led a team of 6");
  });
});

describe("without a session", () => {
  it("gives 401 and changes nothing", async () => {
    me = null;
    const f = await fact(alice, { text: "Led a team of 6" });
    expect((await list()).status).toBe(401);
    expect((await patch(f.id, { text: "Changed" })).status).toBe(401);
    expect((await del(f.id)).status).toBe(401);
    expect(await stored(f.id)).toBeDefined();
  });
});

describe("GET /api/facts (#1449)", () => {
  it("lists only your own facts, private ones too, with the fields the page reads", async () => {
    await fact(alice, { text: "Wants 150k", kind: "pay", shareable: false, lockReason: "pay" });
    await fact(bob, { text: "Bob's fact" });
    const res = await list();
    expect(res.status).toBe(200);
    const { facts } = await res.json();
    expect(facts).toHaveLength(1);
    expect(facts[0]).toEqual({
      id: expect.any(String),
      text: "Wants 150k",
      kind: "pay",
      source: "interview",
      quote: "",
      turnId: null,
      shareable: false,
      lockReason: "pay",
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
  });

  it("gives an empty list to a person with no facts and no search", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ facts: [] });
  });
});

describe("PATCH /api/facts/[id] (#1449)", () => {
  it("edits the words of your fact", async () => {
    const f = await fact(alice, { text: "Led a team of 6" });
    const res = await patch(f.id, { text: "  Led a team of 8  " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fact: { id: f.id, text: "Led a team of 8", shareable: true, lockReason: null } });
    expect((await stored(f.id)).text).toBe("Led a team of 8");
  });

  it("makes a locked fact shareable when you choose, and clears the lock reason", async () => {
    const f = await fact(alice, { text: "My old boss was awful", shareable: false, lockReason: "a complaint about a person" });
    const res = await patch(f.id, { shareable: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ fact: { shareable: true, lockReason: null } });
  });

  it("refuses to make pay shareable", async () => {
    const f = await fact(alice, { text: "Wants 150k", kind: "pay", shareable: false });
    const res = await patch(f.id, { shareable: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Pay always stays private." });
    expect((await stored(f.id)).shareable).toBe(false);
  });

  it("refuses empty or too long text", async () => {
    const f = await fact(alice, { text: "Led a team of 6" });
    expect((await patch(f.id, { text: "   " })).status).toBe(400);
    expect((await patch(f.id, { text: "x".repeat(1001) })).status).toBe(400);
    expect((await stored(f.id)).text).toBe("Led a team of 6");
  });

  it("gives 404 for another person's fact and leaves it as it was", async () => {
    const f = await fact(bob, { text: "Bob's fact", shareable: false });
    expect((await patch(f.id, { text: "Mine now", shareable: true })).status).toBe(404);
    expect(await stored(f.id)).toMatchObject({ text: "Bob's fact", shareable: false });
  });

  it("gives 404 for an id that is not a uuid", async () => {
    expect((await patch("not-a-uuid", { text: "x" })).status).toBe(404);
  });
});

describe("DELETE /api/facts/[id] (#1449)", () => {
  it("deletes your fact for good", async () => {
    const f = await fact(alice, { text: "Led a team of 6" });
    const res = await del(f.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await stored(f.id)).toBeUndefined();
  });

  it("gives 404 for another person's fact and keeps it", async () => {
    const f = await fact(bob, { text: "Bob's fact" });
    expect((await del(f.id)).status).toBe(404);
    expect(await stored(f.id)).toBeDefined();
  });

  it("gives 404 for an id that is not a uuid", async () => {
    expect((await del("1")).status).toBe(404);
  });
});
