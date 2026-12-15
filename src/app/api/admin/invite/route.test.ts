import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { hashToken } from "@/lib/auth/crypto";
import type { Mail } from "@/lib/email";
import { MAX_BULK } from "@/lib/emailList";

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
const sent: Mail[] = [];
vi.mock("@/lib/email", async (orig) => ({ ...(await orig<typeof import("@/lib/email")>()), sendMail: async (m: Mail) => void sent.push(m) }));

const { POST } = await import("./route");

const invite = (payload: unknown) =>
  POST(
    new Request("https://lookout.test/api/admin/invite", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
    { params: Promise.resolve({}) },
  );
const user = async (email: string, isAdmin = false) => (await db.insert(schema.users).values({ email, isAdmin, name: isAdmin ? "Ada" : "" }).returning())[0];
const invites = () => db.select().from(schema.invites);
const tokens = () => db.select().from(schema.loginTokens);
const tokenOf = (link: string) => link.match(/^https:\/\/lookout\.test\/auth\/verify\?token=([\w-]+)$/)?.[1] ?? "";

let admin: User, bob: User;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  sent.length = 0;
  delete process.env.SMTP_URL;
  await db.delete(schema.loginTokens);
  await db.delete(schema.invites);
  await db.delete(schema.users);
  admin = await user("admin@example.com", true);
  bob = await user("bob@example.com");
  me = admin;
});

describe("POST /api/admin/invite (#2364)", () => {
  it("needs a session, then an admin, and invites nobody otherwise", async () => {
    me = null;
    expect((await invite({ email: "maya@example.com" })).status).toBe(401);
    me = bob;
    expect((await invite({ emails: ["maya@example.com"] })).status).toBe(403);
    expect(await invites()).toEqual([]);
    expect(await tokens()).toEqual([]);
  });

  it("invites one normalized address and returns a 7-day link stored only as a hash, without mail by default", async () => {
    const before = Date.now();
    const res = await invite({ email: "  Maya@Example.COM " });
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ email: "maya@example.com", emailed: false });
    const token = tokenOf(out.link);
    expect(token).toBeTruthy();

    expect(await invites()).toMatchObject([{ email: "maya@example.com", invitedBy: admin.id, revokedAt: null }]);
    const [row] = await tokens();
    expect(row).toMatchObject({ email: "maya@example.com", tokenHash: hashToken(token), usedAt: null });
    expect(row.expiresAt.toISOString()).toBe(out.expiresAt);
    const ttl = row.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(7 * 864e5 - 60_000);
    expect(ttl).toBeLessThanOrEqual(7 * 864e5 + 5_000);
    expect(sent).toEqual([]);
  });

  it("mails only when asked and SMTP is set", async () => {
    expect(await (await invite({ email: "maya@example.com", send: true })).json()).toMatchObject({ emailed: false });
    process.env.SMTP_URL = "smtp://mail.test";
    expect(await (await invite({ email: "maya@example.com" })).json()).toMatchObject({ emailed: false });
    expect(sent).toEqual([]);

    const out = await (await invite({ email: "maya@example.com", send: true })).json();
    expect(out.emailed).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("maya@example.com");
    expect(sent[0].text).toContain(out.link);
  });

  it("invites a list once per person after normalizing, each with its own link", async () => {
    process.env.SMTP_URL = "smtp://mail.test";
    const res = await invite({ emails: ["maya@example.com", " MAYA@example.com", "Jo@Example.com"], send: true });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results.map((r: { email: string }) => r.email)).toEqual(["maya@example.com", "jo@example.com"]);
    expect(results.every((r: { emailed: boolean }) => r.emailed)).toBe(true);
    expect(results[0].link).not.toBe(results[1].link);

    expect((await invites()).map((i) => i.email).sort()).toEqual(["jo@example.com", "maya@example.com"]);
    const rows = await tokens();
    expect(rows.map((t) => t.tokenHash).sort()).toEqual(results.map((r: { link: string }) => hashToken(tokenOf(r.link))).sort());
    expect(sent.map((m) => m.to)).toEqual(["maya@example.com", "jo@example.com"]);
  });

  it(`takes up to ${MAX_BULK} distinct people; duplicates do not count, one more is 400 and invites nobody`, async () => {
    const people = Array.from({ length: MAX_BULK }, (_, i) => `p${i}@example.com`);

    const over = await invite({ emails: [...people, "one.more@example.com"] });
    expect(over.status).toBe(400);
    expect(await over.json()).toEqual({ error: `Up to ${MAX_BULK} people at a time.` });
    expect(await invites()).toEqual([]);
    expect(await tokens()).toEqual([]);

    const res = await invite({ emails: [...people, ...people.map((e) => e.toUpperCase())] });
    expect(res.status).toBe(200);
    expect((await res.json()).results).toHaveLength(MAX_BULK);
    expect(await invites()).toHaveLength(MAX_BULK);
  });

  it.each([
    ["an empty list", { emails: [] }],
    ["a bad address in a list", { emails: ["maya@example.com", "not-an-email"] }],
    ["a bad single address", { email: "maya" }],
    ["no email at all", { send: true }],
    ["a non-boolean send", { email: "maya@example.com", send: "yes" }],
    ["bad JSON", "{"],
  ])("is 400 for %s and invites nobody", async (_, payload) => {
    expect((await invite(payload)).status).toBe(400);
    expect(await invites()).toEqual([]);
    expect(await tokens()).toEqual([]);
  });
});
