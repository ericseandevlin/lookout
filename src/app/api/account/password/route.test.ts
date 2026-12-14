import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
let user: typeof schema.users.$inferSelect | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => user, refreshSession: async () => {} }));

const { GET, PUT } = await import("./route");
const { checkPassword } = await import("@/lib/auth/password");

const get = async () => (await GET(new Request("https://lookout.test/api/account/password"), {})).json();
const put = (password: unknown) =>
  PUT(new Request("https://lookout.test/api/account/password", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) }), {});

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.rateLimits);
  await db.delete(schema.users);
  [user] = await db.insert(schema.users).values({ email: "maya@example.com" }).returning();
});

describe("/api/account/password (#2341)", () => {
  it("sets a password for the signed-in person and reports only that one is set", async () => {
    expect(await get()).toEqual({ set: false });
    expect((await put("long enough password")).status).toBe(200);
    expect(await get()).toEqual({ set: true });
    expect(await checkPassword(user!.id, "long enough password")).toBe(true);
  });

  it("resets after an email link sign-in: the session alone can replace a forgotten password", async () => {
    await put("the first password");
    expect((await put("the second password")).status).toBe(200);
    expect(await checkPassword(user!.id, "the first password")).toBe(false);
    expect(await checkPassword(user!.id, "the second password")).toBe(true);
  });

  it("refuses a short password with a plain reason", async () => {
    const res = await put("short");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Use at least 10 characters.");
    expect(await get()).toEqual({ set: false });
  });

  it("needs a session", async () => {
    user = null;
    expect((await put("long enough password")).status).toBe(401);
  });

  it("rate limits changes", async () => {
    for (let i = 0; i < 10; i++) expect((await put(`password number ${i}`)).status).toBe(200);
    expect((await put("password number 11")).status).toBe(429);
  });

  it("goes with the account when it is deleted", async () => {
    await put("long enough password");
    await db.delete(schema.users);
    expect(await db.select().from(schema.userPasswords)).toHaveLength(0);
  });
});
