import { PGlite } from "@electric-sql/pglite";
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
let ip = "10.0.0.1";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test", "x-forwarded-for": ip }) }));
const createSession = vi.fn();
vi.mock("@/lib/auth/session", () => ({ createSession: (id: string) => createSession(id) }));
const turnstile = { on: false, pass: false };
vi.mock("@/lib/turnstile", () => ({ turnstileSiteKey: () => (turnstile.on ? "site" : ""), verifyTurnstile: async (t?: string) => turnstile.pass && !!t }));

const { POST, CHALLENGE_AFTER } = await import("./route");
const { setPassword, checkPassword } = await import("@/lib/auth/password");

const PW = "correct horse battery";
const post = (email: string, password: string, extra: object = {}) =>
  POST(new Request("https://lookout.test/api/auth/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, ...extra }) }), {});
const addUser = async (values: Partial<typeof schema.users.$inferInsert> = {}) => {
  const [u] = await db.insert(schema.users).values({ email: "maya@example.com", ...values }).returning();
  await setPassword(u.id, PW);
  return u;
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  createSession.mockClear();
  ip = "10.0.0.1";
  turnstile.on = false;
  turnstile.pass = false;
  await db.delete(schema.rateLimits);
  await db.delete(schema.users);
});

describe("POST /api/auth/password (#2341)", () => {
  it("signs in with the right password, any email case", async () => {
    const u = await addUser();
    const res = await post("Maya@Example.com", PW);
    expect(res.status).toBe(200);
    expect(createSession).toHaveBeenCalledWith(u.id);
  });

  it("stores an argon2id hash, never the password", async () => {
    const u = await addUser();
    const [row] = await db.select().from(schema.userPasswords);
    expect(row.userId).toBe(u.id);
    expect(row.hash.startsWith("$argon2id$")).toBe(true);
    expect(row.hash).not.toContain(PW);
  });

  it("refuses a wrong password, and an unknown email or a passwordless account the same way", async () => {
    await addUser();
    await db.insert(schema.users).values({ email: "nopw@example.com" });
    for (const [email, pw] of [["maya@example.com", "wrong password!"], ["nobody@example.com", PW], ["nopw@example.com", PW]]) {
      const res = await post(email, pw);
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("Wrong email or password.");
    }
    expect(createSession).not.toHaveBeenCalled();
  });

  it("names a disabled account only after the right password", async () => {
    await addUser({ disabled: true });
    expect((await post("maya@example.com", "wrong password!")).status).toBe(401);
    const res = await post("maya@example.com", PW);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("This account is disabled.");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("rate limits guesses per email, even with the right password after", async () => {
    await addUser();
    for (let i = 0; i < 10; i++) {
      ip = `10.0.1.${i}`;
      expect((await post("maya@example.com", "wrong password!")).status).toBe(401);
    }
    ip = "10.0.2.1";
    expect((await post("maya@example.com", PW)).status).toBe(429);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("rate limits guesses per IP across emails", async () => {
    for (let i = 0; i < 20; i++) expect((await post(`p${i}@example.com`, "wrong password!")).status).toBe(401);
    expect((await post("p99@example.com", "wrong password!")).status).toBe(429);
  });

  it("asks for the bot check after a few misses when Turnstile is on", async () => {
    turnstile.on = true;
    await addUser();
    for (let i = 1; i <= CHALLENGE_AFTER; i++) {
      const data = await (await post("maya@example.com", "wrong password!")).json();
      expect(data.challenge).toBe(i >= CHALLENGE_AFTER);
    }
    const blocked = await post("maya@example.com", PW);
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).challenge).toBe(true);
    turnstile.pass = true;
    expect((await post("maya@example.com", PW, { turnstileToken: "ok" })).status).toBe(200);
  });

  it("changing the password retires the old one", async () => {
    const u = await addUser();
    await setPassword(u.id, "a brand new password");
    expect(await checkPassword(u.id, PW)).toBe(false);
    expect(await checkPassword(u.id, "a brand new password")).toBe(true);
  });
});
