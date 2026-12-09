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
vi.mock("server-only", () => ({}));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
  process.env.APP_SECRET = "test-secret-test-secret-test-secret-0001";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
let current: typeof schema.users.$inferSelect | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => current, refreshSession: async () => {} }));

const { GET, PUT, DELETE } = await import("./route");

const URL_ = "https://lookout.test/api/profile/current-comp";
const read = async (res: Response) => ({ status: res.status, data: await res.json() });
const get = async () => read(await GET(new Request(URL_), {}));
const put = async (data: unknown) =>
  read(
    await PUT(
      new Request(URL_, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: typeof data === "string" ? data : JSON.stringify(data),
      }),
      {},
    ),
  );
const del = async () => read(await DELETE(new Request(URL_, { method: "DELETE" }), {}));
const user = async (email: string) => (await db.insert(schema.users).values({ email }).returning())[0];
const stored = async (userId: string) =>
  (await db.select({ v: schema.profiles.currentComp }).from(schema.profiles).where(eq(schema.profiles.userId, userId)))[0]?.v ?? null;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.profiles);
  await db.delete(schema.users);
  current = await user("a@example.com");
});

describe("/api/profile/current-comp (#109, #2240)", () => {
  it("needs a session for GET, PUT and DELETE", async () => {
    const me = current!;
    current = null;
    expect((await get()).status).toBe(401);
    expect((await put({ amount: 150000 })).status).toBe(401);
    expect((await del()).status).toBe(401);
    expect(await stored(me.id)).toBeNull();
  });

  it("reads null before anything is saved", async () => {
    expect(await get()).toEqual({ status: 200, data: { amount: null } });
  });

  it("saves an amount, stores it encrypted and reads it back", async () => {
    expect(await put({ amount: 150000 })).toEqual({ status: 200, data: { amount: 150000 } });
    const v = await stored(current!.id);
    expect(v).toMatch(/^v1:/);
    expect(v).not.toContain("150000");
    expect(await get()).toEqual({ status: 200, data: { amount: 150000 } });

    // A second save replaces the first.
    expect((await put({ amount: 160000 })).data).toEqual({ amount: 160000 });
    expect((await get()).data).toEqual({ amount: 160000 });
  });

  it("accepts the bounds and refuses anything outside them, saving nothing", async () => {
    expect((await put({ amount: 1_000 })).status).toBe(200);
    expect((await put({ amount: 10_000_000 })).status).toBe(200);
    await del();
    for (const bad of [{ amount: 999 }, { amount: 10_000_001 }, { amount: 150000.5 }, { amount: "150000" }, {}, "{not json"]) {
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await get()).data).toEqual({ amount: null });
  });

  it("keeps each person's amount to that person", async () => {
    const a = current!;
    const b = await user("b@example.com");
    await put({ amount: 150000 });

    current = b;
    expect((await get()).data).toEqual({ amount: null });
    await put({ amount: 90000 });
    await del();

    current = a;
    expect((await get()).data).toEqual({ amount: 150000 });
  });

  it("deletes the amount", async () => {
    await put({ amount: 150000 });
    expect(await del()).toEqual({ status: 200, data: { amount: null } });
    expect(await stored(current!.id)).toBeNull();
    expect((await get()).data).toEqual({ amount: null });
  });

  it("reads a value that no longer decrypts as null instead of failing", async () => {
    await db.insert(schema.profiles).values({ userId: current!.id, currentComp: "v1:AAAA:AAAA:AAAA" });
    expect(await get()).toEqual({ status: 200, data: { amount: null } });
  });
});
