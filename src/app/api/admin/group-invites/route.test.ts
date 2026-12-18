import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "https://lookout.test" }),
}));
type User = typeof schema.users.$inferSelect;
let me: User | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => me,
  refreshSession: async () => {},
}));

const { GET, POST } = await import("./route");
const { DELETE } = await import("./[code]/route");
const { KEY } = await import("@/lib/groupInvite");

const list = () =>
  GET(new Request("https://lookout.test/api/admin/group-invites"), {
    params: Promise.resolve({}),
  });
const make = (body: unknown) =>
  POST(
    new Request("https://lookout.test/api/admin/group-invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
const close = (code: string) =>
  DELETE(
    new Request(`https://lookout.test/api/admin/group-invites/${code}`, {
      method: "DELETE",
    }),
    {
      params: Promise.resolve({ code }),
    },
  );
const user = async (email: string, isAdmin = false) =>
  (await db.insert(schema.users).values({ email, isAdmin }).returning())[0];
const store = async () => {
  const [row] = await db.select().from(schema.appSettings);
  return (row?.value ?? {}) as Record<
    string,
    {
      label: string;
      max: number;
      expiresAt: string;
      createdAt: string;
      closedAt?: string;
    }
  >;
};

let admin: User, bob: User;

beforeAll(async () => {
  await migrate(db, {
    migrationsFolder: path.resolve(__dirname, "../../../../../drizzle"),
  });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.appSettings);
  await db.delete(schema.users);
  admin = await user("admin@example.com", true);
  bob = await user("bob@example.com");
  me = admin;
});

describe("/api/admin/group-invites (#2673)", () => {
  it("needs a session, then an admin, for every method, and makes or closes nothing otherwise", async () => {
    await make({ label: "Meetup", code: "meetup", max: 5, days: 7 });
    for (const who of [null, bob]) {
      me = who;
      const want = who ? 403 : 401;
      expect((await list()).status).toBe(want);
      expect(
        (await make({ label: "Other", code: "other", max: 5, days: 7 })).status,
      ).toBe(want);
      expect((await close("meetup")).status).toBe(want);
    }
    const s = await store();
    expect(Object.keys(s)).toEqual(["meetup"]);
    expect(s.meetup.closedAt).toBeUndefined();
  });

  it("makes a link with a trimmed, lowercased code and returns its join link", async () => {
    const before = Date.now();
    const res = await make({
      label: "  Tuesday spin  ",
      code: "  Tue-Spin ",
      max: 12,
      days: 3,
    });
    expect(res.status).toBe(200);
    const g = await res.json();
    expect(g).toMatchObject({
      code: "tue-spin",
      label: "Tuesday spin",
      max: 12,
      used: [],
      link: "https://lookout.test/join/tue-spin",
    });
    const ms = new Date(g.expiresAt).getTime() - before;
    expect(ms).toBeGreaterThanOrEqual(3 * 864e5);
    expect(ms).toBeLessThan(3 * 864e5 + 60_000);
    expect((await store())["tue-spin"]).toMatchObject({
      label: "Tuesday spin",
      max: 12,
    });
  });

  it("makes up a code from the label when the code is missing or blank", async () => {
    for (const code of [undefined, "   "]) {
      const g = await (
        await make({ label: "Design Club", code, max: 5, days: 7 })
      ).json();
      expect(g.code).toMatch(/^design-club-[a-z0-9]{4}$/);
      expect(g.link).toBe(`https://lookout.test/join/${g.code}`);
    }
    expect(Object.keys(await store())).toHaveLength(2);
  });

  it("holds label, max and days to their limits and saves nothing out of range", async () => {
    const ok = { label: "x".repeat(80), code: "edge", max: 500, days: 90 };
    expect((await make(ok)).status).toBe(200);
    expect(
      (await make({ ...ok, code: "edge-low", max: 1, days: 1 })).status,
    ).toBe(200);
    for (const bad of [
      { ...ok, code: "bad-1", label: "   " },
      { ...ok, code: "bad-2", label: "x".repeat(81) },
      { ...ok, code: "bad-3", max: 0 },
      { ...ok, code: "bad-4", max: 501 },
      { ...ok, code: "bad-5", max: 2.5 },
      { ...ok, code: "bad-6", days: 0 },
      { ...ok, code: "bad-7", days: 91 },
      { ...ok, code: "bad-8", days: "7" },
      { ...ok, code: "x".repeat(41) },
      { label: "No max", code: "bad-9", days: 7 },
    ]) {
      expect((await make(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await make("{not json")).status).toBe(400);
    expect(Object.keys(await store()).sort()).toEqual(["edge", "edge-low"]);
  });

  it("passes the store's refusals through: a malformed code is 400, a taken one 409", async () => {
    await make({ label: "Meetup", code: "meetup", max: 5, days: 7 });
    const bad = await make({ label: "Short", code: "abc", max: 5, days: 7 });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/4 to 40/);
    const taken = await make({
      label: "Again",
      code: "MEETUP",
      max: 9,
      days: 9,
    });
    expect(taken.status).toBe(409);
    expect((await taken.json()).error).toMatch(/meetup is taken/);
    expect((await store()).meetup).toMatchObject({ label: "Meetup", max: 5 });
  });

  it("lists every link newest first, each with its state and join link", async () => {
    await make({ label: "First", code: "first", max: 5, days: 7 });
    await new Promise((r) => setTimeout(r, 5));
    await make({ label: "Second", code: "second", max: 5, days: 7 });
    await close("first");
    const res = await list();
    expect(res.status).toBe(200);
    const { groups } = await res.json();
    expect(
      groups.map((g: { code: string; state: string; link: string }) => [
        g.code,
        g.state,
        g.link,
      ]),
    ).toEqual([
      ["second", "open", "https://lookout.test/join/second"],
      ["first", "closed", "https://lookout.test/join/first"],
    ]);
  });

  it("closes only the named link, and gives 404 for one that does not exist", async () => {
    await make({ label: "One", code: "one-link", max: 5, days: 7 });
    await make({ label: "Two", code: "two-link", max: 5, days: 7 });
    const res = await close("one-link");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const missing = await close("nope-nope");
    expect(missing.status).toBe(404);
    expect((await missing.json()).error).toBe("No group link with that code.");
    const s = await store();
    expect(s["one-link"].closedAt).toBeTruthy();
    expect(s["two-link"].closedAt).toBeUndefined();
    expect(Object.keys(s).sort()).toEqual(["one-link", "two-link"]);
    expect(
      (await db.select().from(schema.appSettings)).map((r) => r.key),
    ).toEqual([KEY]);
  });
});
