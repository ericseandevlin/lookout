import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { hashToken } from "@/lib/auth/crypto";
import type { Mail } from "@/lib/email";
import type { GroupInvite } from "@/lib/groupInvite";

// An in-process Postgres with the real migrations, standing in for the app database.
vi.mock("server-only", () => ({}));
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
let ip = "10.0.0.1";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test", "x-forwarded-for": ip }) }));
const sent: Mail[] = [];
vi.mock("@/lib/email", async (orig) => ({ ...(await orig<typeof import("@/lib/email")>()), sendMail: async (m: Mail) => void sent.push(m) }));

const { POST } = await import("./route");
const { POST: requestLink } = await import("../request/route");

const req = (url: string, payload: unknown) => new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
const join = (code: string, email: string) => POST(req("https://lookout.test/api/auth/join", { code, email }), {});

const day = 864e5;
const link = (over: Partial<GroupInvite> = {}): GroupInvite => ({
  label: "Spin class",
  expiresAt: new Date(Date.now() + day).toISOString(),
  max: 3,
  used: [],
  createdAt: new Date(Date.now() - day).toISOString(),
  ...over,
});
const seed = (store: Record<string, GroupInvite>) => db.insert(schema.appSettings).values({ key: "group_invites", value: store });
const store = async () => (await db.select().from(schema.appSettings))[0]?.value as Record<string, GroupInvite>;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  sent.length = 0;
  ip = "10.0.0.1";
  await db.delete(schema.loginTokens);
  await db.delete(schema.rateLimits);
  await db.delete(schema.invites);
  await db.delete(schema.appSettings);
});

describe("POST /api/auth/join", () => {
  it("takes a seat, invites the address and mails a 15-minute sign-in link stored only as a hash", async () => {
    await seed({ "spin-class": link() });
    const before = Date.now();
    const res = await join("spin-class", "  Maya@Example.com ");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    expect((await store())["spin-class"].used).toEqual(["maya@example.com"]);
    expect(await db.select().from(schema.invites)).toMatchObject([{ email: "maya@example.com", revokedAt: null }]);

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("maya@example.com");
    const token = sent[0].text.match(/https:\/\/lookout\.test\/auth\/verify\?token=([\w-]+)/)?.[1];
    expect(token).toBeTruthy();
    const [row] = await db.select().from(schema.loginTokens);
    expect(row).toMatchObject({ email: "maya@example.com", tokenHash: hashToken(token!), usedAt: null });
    expect(row.tokenHash).not.toBe(token);
    const ttl = row.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(14 * 60_000);
    expect(ttl).toBeLessThanOrEqual(15 * 60_000 + 5_000);
  });

  it("lets the same address join again without a second seat, even when the link is now full", async () => {
    await seed({ "spin-class": link({ max: 1, used: ["maya@example.com"] }) });
    expect((await join("spin-class", "maya@example.com")).status).toBe(200);
    expect((await store())["spin-class"].used).toEqual(["maya@example.com"]);
    expect(sent).toHaveLength(1);
  });

  it("brings back a revoked invite for the address", async () => {
    await seed({ "spin-class": link() });
    await db.insert(schema.invites).values({ email: "maya@example.com", revokedAt: new Date() });
    expect((await join("spin-class", "maya@example.com")).status).toBe(200);
    expect(await db.select().from(schema.invites)).toMatchObject([{ email: "maya@example.com", revokedAt: null }]);
  });

  it.each([
    ["unknown", {}, 404, "This invite link doesn't work. Check the link, or request access instead."],
    ["closed", { "spin-class": link({ closedAt: new Date().toISOString() }) }, 410, "This invite link is closed. Request access instead."],
    ["expired", { "spin-class": link({ expiresAt: new Date(Date.now() - 1000).toISOString() }) }, 410, "This invite link has expired. Request access instead."],
    ["full", { "spin-class": link({ max: 2, used: ["a@example.com", "b@example.com"] }) }, 410, "Every spot on this invite is taken. Request access instead."],
  ])("refuses the link when it is %s, with its own message, and stores and sends nothing", async (_why, links, status, message) => {
    await seed(links);
    const res = await join("spin-class", "maya@example.com");
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: message });
    expect(sent).toHaveLength(0);
    expect(await db.select().from(schema.loginTokens)).toHaveLength(0);
    expect(await db.select().from(schema.invites)).toHaveLength(0);
    expect((await store())?.["spin-class"]?.used ?? []).not.toContain("maya@example.com");
  });

  it.each([
    ["a code with capitals", "Spin-Class", "maya@example.com"],
    ["a code that is too short", "abc", "maya@example.com"],
    ["an address that is not an email", "spin-class", "maya"],
  ])("gives 400 for %s", async (_what, code, email) => {
    await seed({ "spin-class": link() });
    expect((await join(code, email)).status).toBe(400);
    expect(sent).toHaveLength(0);
    expect((await store())["spin-class"].used).toEqual([]);
  });

  it("allows 10 joins an hour per IP, across addresses", async () => {
    await seed({ "spin-class": link({ max: 20 }) });
    for (let i = 0; i < 10; i++) expect((await join("spin-class", `person${i}@example.com`)).status).toBe(200);
    const res = await join("spin-class", "maya@example.com");
    expect(res.status).toBe(429);
    expect((await store())["spin-class"].used).toHaveLength(10);
    expect(sent).toHaveLength(10);
  });

  it("shares the 5-an-hour limit per address with /api/auth/request", async () => {
    await seed({ "spin-class": link() });
    for (let i = 0; i < 5; i++) {
      ip = `10.0.1.${i}`;
      expect((await requestLink(req("https://lookout.test/api/auth/request", { email: "maya@example.com" }), {})).status).toBe(200);
    }
    ip = "10.0.2.1";
    expect((await join("spin-class", "maya@example.com")).status).toBe(429);
    expect((await store())["spin-class"].used).toEqual([]);
    expect(sent).toHaveLength(0);
  });
});
