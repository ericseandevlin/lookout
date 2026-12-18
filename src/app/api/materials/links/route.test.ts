import { PGlite } from "@electric-sql/pglite";
import { and, asc, eq } from "drizzle-orm";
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
let me: typeof schema.users.$inferSelect | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => me, refreshSession: async () => {} }));
// Reading the page goes to the network; only check that a read starts.
const readLink = vi.fn(async () => {});
vi.mock("@/lib/agent/links", () => ({ readLink }));

const { POST } = await import("./route");

type User = typeof schema.users.$inferSelect;
let alice: User, bob: User;

const add = (url: unknown) =>
  POST(new Request("https://lookout.test/api/materials/links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }), {});
const user = async (email: string) => (await db.insert(schema.users).values({ email }).returning())[0];
const material = async (u: User, over: Partial<typeof schema.materials.$inferInsert> = {}) =>
  (await db.insert(schema.materials).values({ userId: u.id, kind: "link", url: "https://alice.design", ...over }).returning())[0];
// In the order the search profile reads them (#966).
const links = (u: User) =>
  db
    .select()
    .from(schema.materials)
    .where(and(eq(schema.materials.userId, u.id), eq(schema.materials.kind, "link")))
    .orderBy(asc(schema.materials.position), asc(schema.materials.createdAt), asc(schema.materials.id));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  readLink.mockClear();
  await db.delete(schema.users);
  alice = await user("alice@example.com");
  bob = await user("bob@example.com");
  me = alice;
});

describe("POST /api/materials/links (#2701)", () => {
  it("needs a session", async () => {
    me = null;
    expect((await add("https://alice.design")).status).toBe(401);
    expect(await links(alice)).toHaveLength(0);
  });

  it("refuses an unsafe URL, a sentence and a missing URL", async () => {
    for (const url of ["javascript:alert(1)", "data:text/html,hi", "my portfolio is great", "", undefined]) {
      expect((await add(url)).status, String(url)).toBe(400);
    }
    expect(await links(alice)).toHaveLength(0);
    expect(readLink).not.toHaveBeenCalled();
  });

  it("saves the link, answers that it is being read, and starts the read", async () => {
    const res = await add("https://alice.design/work");
    expect(res.status).toBe(200);
    const { link } = await res.json();
    expect(link).toMatchObject({ url: "https://alice.design/work", kind: null, status: "scanning", note: null });
    const [row] = await links(alice);
    expect(row).toMatchObject({ id: link.id, userId: alice.id, kind: "link", url: "https://alice.design/work" });
    expect(readLink).toHaveBeenCalledWith(link.id, "https://alice.design/work");
    const events = await db.select().from(schema.events).where(eq(schema.events.userId, alice.id));
    expect(events.map((e) => [e.type, e.target])).toEqual([["material_upload", "link"]]);
  });

  it("refuses the 31st link and keeps the 30", async () => {
    for (let i = 0; i < 30; i++) await material(alice, { url: `https://alice.design/${i}`, position: i });
    const res = await add("https://alice.design/more");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/most links/);
    expect(await links(alice)).toHaveLength(30);
    expect(readLink).not.toHaveBeenCalled();
  });

  it("counts only your own links toward the 30", async () => {
    for (let i = 0; i < 30; i++) await material(bob, { url: `https://bob.design/${i}`, position: i });
    for (let i = 0; i < 5; i++) await material(alice, { kind: "resume", url: null });
    expect((await add("https://alice.design")).status).toBe(200);
    expect(await links(alice)).toHaveLength(1);
  });

  it("puts a new link after the ones already there, also after a delete", async () => {
    for (const url of ["https://a.example", "https://b.example", "https://c.example"]) expect((await add(url)).status).toBe(200);
    expect((await links(alice)).map((l) => l.url)).toEqual(["https://a.example", "https://b.example", "https://c.example"]);
    const [first] = await links(alice);
    await db.delete(schema.materials).where(eq(schema.materials.id, first.id));
    expect((await add("https://d.example")).status).toBe(200);
    expect((await links(alice)).map((l) => l.url)).toEqual(["https://b.example", "https://c.example", "https://d.example"]);
  });

  it("puts a new link last after two are deleted", async () => {
    for (const url of ["https://a.example", "https://b.example", "https://c.example"]) await add(url);
    const [a, b] = await links(alice);
    for (const l of [a, b]) await db.delete(schema.materials).where(eq(schema.materials.id, l.id));
    await add("https://d.example");
    expect((await links(alice)).map((l) => l.url)).toEqual(["https://c.example", "https://d.example"]);
  });
});
