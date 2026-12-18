import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
vi.mock("server-only", () => ({}));
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
let origin = "https://lookout.test";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin }) }));
type User = typeof schema.users.$inferSelect;
let me: User | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => me, refreshSession: async () => {} }));

const { PATCH } = await import("./route");

const save = (body: unknown) =>
  PATCH(
    new Request("https://lookout.test/api/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    {},
  );
const nameOf = async (id: string) => (await db.select().from(schema.users)).find((u) => u.id === id)?.name ?? null;

let maya: User, sam: User;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.users);
  maya = (await db.insert(schema.users).values({ email: "maya@example.com", name: "Maya" }).returning())[0];
  sam = (await db.insert(schema.users).values({ email: "sam@example.com", name: "Sam" }).returning())[0];
  me = maya;
  origin = "https://lookout.test";
});

describe("PATCH /api/me (#2693)", () => {
  it("needs a session and a same-site origin, and saves nothing otherwise", async () => {
    me = null;
    expect((await save({ name: "Someone" })).status).toBe(401);
    me = maya;
    origin = "https://evil.test";
    expect((await save({ name: "Someone" })).status).toBe(403);
    expect(await nameOf(maya.id)).toBe("Maya");
  });

  it("saves the name for the session's person only", async () => {
    const res = await save({ name: "Maya Lin" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await nameOf(maya.id)).toBe("Maya Lin");
    expect(await nameOf(sam.id)).toBe("Sam");
  });

  it("takes up to 120 characters, including an empty name", async () => {
    expect((await save({ name: "a".repeat(120) })).status).toBe(200);
    expect(await nameOf(maya.id)).toBe("a".repeat(120));
    expect((await save({ name: "" })).status).toBe(200);
    expect(await nameOf(maya.id)).toBe("");
  });

  it("refuses bad input with 400 and saves nothing", async () => {
    for (const body of [{ name: "a".repeat(121) }, {}, { name: 42 }, { name: null }, "{not json"]) {
      const res = await save(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await nameOf(maya.id)).toBe("Maya");
  });
});
