import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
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
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
type User = typeof schema.users.$inferSelect;
type Search = typeof schema.searches.$inferSelect;
let me: User | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => me, refreshSession: async () => {} }));

const { POST } = await import("./route");

const reset = () => POST(new Request("https://lookout.test/api/board/reset", { method: "POST" }), {});

const user = async (email: string) => (await db.insert(schema.users).values({ email }).returning())[0];
const search = async (u: User, kind = "job") =>
  (await db.insert(schema.searches).values({ userId: u.id, name: `${kind} search`, kind }).returning())[0];
const activate = (u: User, s: Search) =>
  db.insert(schema.settings).values({ userId: u.id, activeSearchId: s.id }).onConflictDoUpdate({ target: schema.settings.userId, set: { activeSearchId: s.id } });

let n = 0;
/** A find on a board, already worked on: moved on, pinned, archived, with notes and a seen time. */
const find = async (s: Search, type = "job", stage = "Interview", opportunityId?: string) => {
  const id =
    opportunityId ??
    (await db.insert(schema.opportunities).values({ type, company: "Acme", title: "Designer", fingerprint: `fp-${++n}` }).returning())[0].id;
  await db.insert(schema.userOpportunities).values({
    userId: s.userId,
    searchId: s.id,
    opportunityId: id,
    score: 80,
    stage,
    pinned: true,
    archived: true,
    notes: "Called the recruiter",
    seenAt: new Date(),
  });
  return id;
};
const row = async (opportunityId: string, searchId?: string) =>
  (
    await db
      .select()
      .from(schema.userOpportunities)
      .where(
        and(
          eq(schema.userOpportunities.opportunityId, opportunityId),
          searchId ? eq(schema.userOpportunities.searchId, searchId) : undefined,
        ),
      )
  )[0];
const untouched = { stage: "Interview", pinned: true, archived: true, notes: "Called the recruiter" };

let alice: User, bob: User;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.users);
  await db.delete(schema.opportunities);
  alice = await user("alice@example.com");
  bob = await user("bob@example.com");
  me = alice;
});

describe("POST /api/board/reset (#8)", () => {
  it("gives 401 without a session and changes nothing", async () => {
    const s = await search(alice);
    const id = await find(s);
    me = null;
    expect((await reset()).status).toBe(401);
    expect(await row(id)).toMatchObject(untouched);
  });

  it("gives 409 when the person has no search yet", async () => {
    const res = await reset();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "Create a search first." });
  });

  it("puts each find back to its own kind's first stage, unpinned, unarchived, notes and seen time cleared", async () => {
    const s = await search(alice);
    const job = await find(s, "job", "Offer");
    const rfp = await find(s, "rfp", "Submitted");
    const res = await reset();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await row(job)).toMatchObject({ stage: "Not applied", pinned: false, archived: false, notes: "", seenAt: null });
    expect(await row(rfp)).toMatchObject({ stage: "Reviewing", pinned: false, archived: false, notes: "", seenAt: null });
  });

  it("clears the link check's close, so a find closed later by the person is not read as a repost (#2100)", async () => {
    const s = await search(alice);
    const id = await find(s, "job", "Closed");
    await db.update(schema.userOpportunities).set({ closedFrom: "Not applied" }).where(eq(schema.userOpportunities.opportunityId, id));
    expect((await reset()).status).toBe(200);
    expect(await row(id)).toMatchObject({ stage: "Not applied", closedFrom: null });
  });

  it("resets only the active search, not the person's other searches", async () => {
    const jobs = await search(alice, "job");
    const rfps = await search(alice, "rfp");
    await activate(alice, rfps);
    const onJobs = await find(jobs);
    const onRfps = await find(rfps, "rfp", "Submitted");
    expect((await reset()).status).toBe(200);
    expect(await row(onRfps)).toMatchObject({ stage: "Reviewing", pinned: false });
    expect(await row(onJobs)).toMatchObject(untouched);
  });

  it("keeps the same posting on another of the person's searches as it was", async () => {
    const first = await search(alice);
    const second = await search(alice);
    await activate(alice, second);
    const shared = await find(first);
    await find(second, "job", "Interview", shared);
    expect((await reset()).status).toBe(200);
    expect(await row(shared, second.id)).toMatchObject({ stage: "Not applied", pinned: false });
    expect(await row(shared, first.id)).toMatchObject(untouched);
  });

  it("keeps a find with a draft waiting in Auto-applying, and a sent one in Applied (#1662)", async () => {
    const s = await search(alice);
    const waiting = await find(s, "job", "Auto-applying");
    const sent = await find(s, "job", "Applied");
    const dropped = await find(s, "job", "Auto-applying");
    await db.insert(schema.applications).values([
      { userId: alice.id, opportunityId: waiting, status: "needs_review" },
      { userId: alice.id, opportunityId: sent, status: "submitted" },
      { userId: alice.id, opportunityId: dropped, status: "canceled" },
    ]);
    expect((await reset()).status).toBe(200);
    expect(await row(waiting)).toMatchObject({ stage: "Auto-applying", pinned: false, archived: false, notes: "" });
    expect(await row(sent)).toMatchObject({ stage: "Applied", pinned: false });
    expect(await row(dropped)).toMatchObject({ stage: "Not applied" });
  });

  it("leaves other people's boards alone", async () => {
    const mine = await find(await search(alice));
    const theirs = await find(await search(bob));
    expect((await reset()).status).toBe(200);
    expect(await row(mine)).toMatchObject({ stage: "Not applied" });
    expect(await row(theirs)).toMatchObject(untouched);
  });
});
