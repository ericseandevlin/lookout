import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { hashToken } from "@/lib/auth/crypto";
import type { Mail } from "@/lib/email";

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

const decide = (email: string, payload: unknown) =>
  POST(
    new Request(`https://lookout.test/api/admin/requests/${email}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
    { params: Promise.resolve({ email }) },
  );
const user = async (email: string, isAdmin = false) => (await db.insert(schema.users).values({ email, isAdmin, name: isAdmin ? "Ada" : "" }).returning())[0];
const request = async (email = "maya@example.com") => db.select().from(schema.accessRequests).where(eq(schema.accessRequests.email, email)).then((r) => r[0]);

let admin: User, bob: User;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  sent.length = 0;
  delete process.env.SMTP_URL;
  await db.delete(schema.loginTokens);
  await db.delete(schema.invites);
  await db.delete(schema.accessRequests);
  await db.delete(schema.users);
  admin = await user("admin@example.com", true);
  bob = await user("bob@example.com");
  await db.insert(schema.accessRequests).values({ email: "maya@example.com" });
  me = admin;
});

describe("POST /api/admin/requests/[email] (#2320)", () => {
  it("needs a session, then an admin, and leaves the request pending", async () => {
    me = null;
    expect((await decide("maya@example.com", { decision: "approve" })).status).toBe(401);
    me = bob;
    expect((await decide("maya@example.com", { decision: "approve" })).status).toBe(403);
    expect(await request()).toMatchObject({ status: "pending", decidedAt: null, decidedBy: null });
    expect(await db.select().from(schema.invites)).toEqual([]);
  });

  it("is 404 for an email with no request", async () => {
    const res = await decide("nobody@example.com", { decision: "approve" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "No request from that email" });
    expect(await db.select().from(schema.invites)).toEqual([]);
  });

  it("declines: records who and when, and makes no invite or sign-in link", async () => {
    const res = await decide("maya@example.com", { decision: "decline", send: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const r = await request();
    expect(r).toMatchObject({ status: "declined", decidedBy: admin.id });
    expect(r.decidedAt).toBeInstanceOf(Date);
    expect(await db.select().from(schema.invites)).toEqual([]);
    expect(await db.select().from(schema.loginTokens)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("approves: invites the address and returns a 7-day sign-in link stored only as a hash, without mail by default", async () => {
    const before = Date.now();
    const res = await decide("maya@example.com", { decision: "approve" });
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ email: "maya@example.com", emailed: false });
    const token = out.link.match(/^https:\/\/lookout\.test\/auth\/verify\?token=([\w-]+)$/)?.[1];
    expect(token).toBeTruthy();

    expect(await request()).toMatchObject({ status: "approved", decidedBy: admin.id });
    expect(await db.select().from(schema.invites)).toMatchObject([{ email: "maya@example.com", invitedBy: admin.id, revokedAt: null }]);
    const [row] = await db.select().from(schema.loginTokens);
    expect(row).toMatchObject({ email: "maya@example.com", tokenHash: hashToken(token), usedAt: null });
    expect(row.expiresAt.toISOString()).toBe(out.expiresAt);
    const ttl = row.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(7 * 864e5 - 60_000);
    expect(ttl).toBeLessThanOrEqual(7 * 864e5 + 5_000);
    expect(sent).toEqual([]);
  });

  it("mails the link only when asked and SMTP is set", async () => {
    expect(await (await decide("maya@example.com", { decision: "approve", send: true })).json()).toMatchObject({ emailed: false });
    expect(sent).toEqual([]);

    process.env.SMTP_URL = "smtp://mail.test";
    const out = await (await decide("maya@example.com", { decision: "approve", send: true })).json();
    expect(out.emailed).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("maya@example.com");
    expect(sent[0].text).toContain(out.link);
  });

  it("decodes and normalizes the email in the path", async () => {
    const res = await decide(encodeURIComponent(" Maya@Example.com "), { decision: "approve" });
    expect(res.status).toBe(200);
    expect(await request()).toMatchObject({ status: "approved" });
    expect(await db.select().from(schema.invites)).toMatchObject([{ email: "maya@example.com" }]);
  });

  it("is 400 for a bad decision or bad JSON and changes nothing", async () => {
    expect((await decide("maya@example.com", { decision: "maybe" })).status).toBe(400);
    expect((await decide("maya@example.com", {})).status).toBe(400);
    expect((await decide("maya@example.com", { decision: "approve", send: "yes" })).status).toBe(400);
    expect((await decide("maya@example.com", "{not json")).status).toBe(400);
    expect(await request()).toMatchObject({ status: "pending", decidedAt: null });
    expect(await db.select().from(schema.invites)).toEqual([]);
  });
});
