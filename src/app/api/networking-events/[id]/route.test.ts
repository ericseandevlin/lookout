import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
let current: typeof schema.users.$inferSelect | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => current, refreshSession: async () => {} }));

const { PATCH } = await import("./route");

const patch = (id: string, data: unknown) =>
  PATCH(
    new Request(`https://lookout.test/api/networking-events/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: typeof data === "string" ? data : JSON.stringify(data),
    }),
    { params: Promise.resolve({ id }) },
  );
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const event = async (userId: string, title: string) => {
  const [e] = await db
    .insert(schema.networkingEvents)
    .values({ userId, title, startsOn: day(3), url: `https://events.example.com/${title}`, fingerprint: title })
    .returning();
  return e;
};
const row = async (id: string) => (await db.select().from(schema.networkingEvents).where(eq(schema.networkingEvents.id, id)))[0];

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  process.env.FEATURE_EVENTS = "on";
  await db.delete(schema.users);
  [current] = await db.insert(schema.users).values({ email: "a@example.com" }).returning();
});
afterEach(() => {
  delete process.env.FEATURE_EVENTS;
});

describe("PATCH /api/networking-events/[id] (#265, #2177)", () => {
  it("is not found with the EVENTS feature off, and needs a session", async () => {
    const e = await event(current!.id, "meetup");
    delete process.env.FEATURE_EVENTS;
    expect((await patch(e.id, { pinned: true })).status).toBe(404);
    process.env.FEATURE_EVENTS = "on";
    current = null;
    expect((await patch(e.id, { pinned: true })).status).toBe(401);
    expect((await row(e.id)).pinned).toBe(false);
  });

  it("pins, archives and dismisses an event, one flag at a time", async () => {
    const e = await event(current!.id, "meetup");
    const res = await patch(e.id, { pinned: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await row(e.id)).toMatchObject({ pinned: true, archived: false, dismissed: false });
    await patch(e.id, { archived: true });
    expect(await row(e.id)).toMatchObject({ pinned: true, archived: true, dismissed: false });
    await patch(e.id, { pinned: false, dismissed: true });
    expect(await row(e.id)).toMatchObject({ pinned: false, archived: true, dismissed: true });
  });

  it("changes only the event named, not the person's other events", async () => {
    const a = await event(current!.id, "a");
    const b = await event(current!.id, "b");
    await patch(a.id, { pinned: true });
    expect((await row(a.id)).pinned).toBe(true);
    expect((await row(b.id)).pinned).toBe(false);
  });

  it("is not found for another person's event, and leaves it alone", async () => {
    const [other] = await db.insert(schema.users).values({ email: "b@example.com" }).returning();
    const theirs = await event(other.id, "theirs");
    expect((await patch(theirs.id, { dismissed: true })).status).toBe(404);
    expect((await row(theirs.id)).dismissed).toBe(false);
  });

  it("is not found for an id that is not a uuid or does not exist", async () => {
    expect((await patch("not-a-uuid", { pinned: true })).status).toBe(404);
    expect((await patch("00000000-0000-4000-8000-000000000000", { pinned: true })).status).toBe(404);
  });

  it("refuses an empty change, a flag that is not true or false, and a body that is not JSON", async () => {
    const e = await event(current!.id, "meetup");
    expect((await patch(e.id, {})).status).toBe(400);
    expect((await patch(e.id, { pinned: "yes" })).status).toBe(400);
    expect((await patch(e.id, "{")).status).toBe(400);
    expect(await row(e.id)).toMatchObject({ pinned: false, archived: false, dismissed: false });
  });
});
