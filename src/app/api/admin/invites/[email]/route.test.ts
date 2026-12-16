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
  process.env.ADMIN_EMAILS = "";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
type User = typeof schema.users.$inferSelect;
let me: User | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => me, refreshSession: async () => {} }));

const { DELETE } = await import("./route");

const revoke = (email: string) =>
  DELETE(new Request(`https://lookout.test/api/admin/invites/${email}`, { method: "DELETE" }), {
    params: Promise.resolve({ email }),
  });
const user = async (email: string, isAdmin = false) => (await db.insert(schema.users).values({ email, isAdmin }).returning())[0];
const later = () => new Date(Date.now() + 15 * 60_000);
const link = (tokenHash: string, email: string, usedAt: Date | null = null) =>
  db.insert(schema.loginTokens).values({ tokenHash, email, expiresAt: later(), usedAt });
const invite = (email: string) => db.insert(schema.invites).values({ email, invitedBy: admin.id });
const revokedOf = async (email: string) =>
  (await db.select().from(schema.invites)).find((r) => r.email === email)?.revokedAt ?? null;
const linkHashes = async () => (await db.select().from(schema.loginTokens)).map((r) => r.tokenHash).sort();

let admin: User, bob: User;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.loginTokens);
  await db.delete(schema.invites);
  await db.delete(schema.users);
  admin = await user("admin@example.com", true);
  bob = await user("bob@example.com");
  me = admin;
});

describe("DELETE /api/admin/invites/[email] (#2556)", () => {
  it("needs a session, then an admin, and changes nothing otherwise", async () => {
    await invite("maya@example.com");
    await link("h1", "maya@example.com");
    me = null;
    expect((await revoke("maya@example.com")).status).toBe(401);
    me = bob;
    expect((await revoke("maya@example.com")).status).toBe(403);
    expect(await revokedOf("maya@example.com")).toBeNull();
    expect(await linkHashes()).toEqual(["h1"]);
  });

  it("revokes the invite and drops only that address's unused links", async () => {
    await invite("maya@example.com");
    await invite("sam@example.com");
    await link("maya-unused-1", "maya@example.com");
    await link("maya-unused-2", "maya@example.com");
    await link("maya-used", "maya@example.com", new Date());
    await link("sam-unused", "sam@example.com");

    const res = await revoke("maya@example.com");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await revokedOf("maya@example.com")).toBeInstanceOf(Date);
    expect(await revokedOf("sam@example.com")).toBeNull();
    expect(await linkHashes()).toEqual(["maya-used", "sam-unused"]);
  });

  it("decodes and normalizes the address from the path", async () => {
    await invite("maya@example.com");
    await link("h1", "maya@example.com");
    expect((await revoke(encodeURIComponent(" Maya@Example.COM "))).status).toBe(200);
    expect(await revokedOf("maya@example.com")).toBeInstanceOf(Date);
    expect(await linkHashes()).toEqual([]);
  });

  it("leaves an existing account alone and is fine with no invite at all", async () => {
    await link("bob-unused", "bob@example.com");
    const res = await revoke("bob@example.com");
    expect(res.status).toBe(200);
    expect(await db.select().from(schema.invites)).toEqual([]);
    expect(await linkHashes()).toEqual([]);
    expect((await db.select().from(schema.users)).map((u) => u.email).sort()).toEqual(["admin@example.com", "bob@example.com"]);
  });
});
