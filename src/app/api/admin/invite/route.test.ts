import { PGlite } from "@electric-sql/pglite";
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
const invites = async () => (await db.select().from(schema.invites)).map((r) => r.email).sort();
const tokenOf = (link: string) => link.match(/^https:\/\/lookout\.test\/auth\/verify\?token=([\w-]+)$/)?.[1];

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

describe("POST /api/admin/invite (#2365)", () => {
  it("needs a session, then an admin, and invites nobody otherwise", async () => {
    me = null;
    expect((await invite({ email: "maya@example.com" })).status).toBe(401);
    me = bob;
    expect((await invite({ email: "maya@example.com" })).status).toBe(403);
    expect((await invite({ emails: ["maya@example.com"] })).status).toBe(403);
    expect(await invites()).toEqual([]);
    expect(await db.select().from(schema.loginTokens)).toEqual([]);
  });

  it("invites one person by a normalized address and returns a link stored only as a hash", async () => {
    const res = await invite({ email: "  Maya@Example.COM " });
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ email: "maya@example.com", emailed: false });
    const token = tokenOf(out.link);
    expect(token).toBeTruthy();
    expect(await db.select().from(schema.invites)).toMatchObject([{ email: "maya@example.com", invitedBy: admin.id, revokedAt: null }]);
    expect(await db.select().from(schema.loginTokens)).toMatchObject([{ email: "maya@example.com", tokenHash: hashToken(token!) }]);
    expect(sent).toEqual([]);
  });

  it("invites several at once, one result and one link per person, duplicates dropped after normalizing", async () => {
    const res = await invite({ emails: ["maya@example.com", " MAYA@example.com", "Sam@Example.com", "sam@example.com "] });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results.map((r: { email: string }) => r.email)).toEqual(["maya@example.com", "sam@example.com"]);
    for (const r of results) expect(r).toMatchObject({ emailed: false, link: expect.stringMatching(/token=/) });
    expect(new Set(results.map((r: { link: string }) => r.link)).size).toBe(2);
    expect(await invites()).toEqual(["maya@example.com", "sam@example.com"]);
    expect(await db.select().from(schema.loginTokens)).toHaveLength(2);
  });

  it("caps a bulk invite at 50 people after removing duplicates", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `p${i}@example.com`);
    const over = await invite({ emails: [...fifty, "p50@example.com"] });
    expect(over.status).toBe(400);
    expect(await over.json()).toEqual({ error: "Up to 50 people at a time." });
    expect(await invites()).toEqual([]);

    const res = await invite({ emails: [...fifty, "P0@Example.com"] });
    expect(res.status).toBe(200);
    expect((await res.json()).results).toHaveLength(50);
    expect(await invites()).toHaveLength(50);
  });

  it("mails each person only when asked and SMTP is set", async () => {
    expect(await (await invite({ email: "maya@example.com", send: true })).json()).toMatchObject({ emailed: false });
    expect(sent).toEqual([]);

    process.env.SMTP_URL = "smtp://mail.test";
    expect(await (await invite({ email: "maya@example.com" })).json()).toMatchObject({ emailed: false });
    expect(sent).toEqual([]);
    const { results } = await (await invite({ emails: ["maya@example.com", "sam@example.com"], send: true })).json();
    expect(results.map((r: { emailed: boolean }) => r.emailed)).toEqual([true, true]);
    expect(sent.map((m) => m.to)).toEqual(["maya@example.com", "sam@example.com"]);
    expect(sent[0].subject).toContain("Ada");
    expect(sent[0].text).toContain(results[0].link);
  });

  it("is 400 for a bad address, an empty list, a bad send flag or bad JSON, and invites nobody", async () => {
    for (const bad of [
      { email: "not-an-email" },
      { email: `${"a".repeat(250)}@example.com` },
      { emails: [] },
      { emails: ["maya@example.com", "nope"] },
      { email: "maya@example.com", send: "yes" },
      {},
      "{not json",
    ])
      expect((await invite(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(await invites()).toEqual([]);
    expect(await db.select().from(schema.loginTokens)).toEqual([]);
  });
});
