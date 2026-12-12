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

const { deleteFact, draftFactsBlock, draftableFacts, listFacts, updateFact } = await import("./facts");

type NewFact = Partial<typeof schema.profileFacts.$inferInsert> & { text: string };

let me: string;
let other: string;
let tick = 0;

/** One fact, each a second after the last so the order by time is certain. */
async function fact(v: NewFact, userId = me) {
  const createdAt = new Date(Date.UTC(2026, 10, 1, 12, 0, tick++));
  const [row] = await db
    .insert(schema.profileFacts)
    .values({ userId, kind: "result", source: "interview", createdAt, ...v })
    .returning();
  return row;
}
const stored = async (id: string) => (await db.select().from(schema.profileFacts).where(eq(schema.profileFacts.id, id)))[0];

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv("FEATURE_INTERVIEW", "on");
  tick = 0;
  await db.delete(schema.users);
  [{ id: me }] = await db.insert(schema.users).values({ email: "me@example.com" }).returning();
  [{ id: other }] = await db.insert(schema.users).values({ email: "other@example.com" }).returning();
});

describe("listFacts", () => {
  it("gives every fact of the person, private ones too, newest first", async () => {
    await fact({ text: "Led a team of 6" });
    await fact({ text: "Wants 150k", kind: "pay", shareable: false });
    await fact({ text: "Shipped the redesign" });
    expect((await listFacts(me)).map((f) => f.text)).toEqual(["Shipped the redesign", "Wants 150k", "Led a team of 6"]);
  });

  it("leaves out another person's facts", async () => {
    await fact({ text: "Mine" });
    await fact({ text: "Theirs" }, other);
    expect((await listFacts(me)).map((f) => f.text)).toEqual(["Mine"]);
  });
});

describe("draftableFacts", () => {
  it("gives the shareable facts, oldest first, with only the fields a draft needs", async () => {
    await fact({ text: "Led a team of 6" });
    await fact({ text: "Shipped the redesign", kind: "skill" });
    expect(await draftableFacts(me)).toEqual([
      { text: "Led a team of 6", kind: "result", shareable: true },
      { text: "Shipped the redesign", kind: "skill", shareable: true },
    ]);
  });

  it("leaves out private facts", async () => {
    await fact({ text: "Shareable" });
    await fact({ text: "My manager was hard to work with", shareable: false, lockReason: "a complaint about a person" });
    expect((await draftableFacts(me)).map((f) => f.text)).toEqual(["Shareable"]);
  });

  it("leaves out pay and dealbreakers even when a row is marked shareable", async () => {
    await fact({ text: "Shareable" });
    await fact({ text: "Wants 150k", kind: "pay", shareable: true });
    await fact({ text: "No relocation", kind: "dealbreaker", shareable: true });
    expect((await draftableFacts(me)).map((f) => f.text)).toEqual(["Shareable"]);
  });

  it("leaves out the next role: what the person wants never backs a keyword or reads as experience (#1662)", async () => {
    await fact({ text: "Rewrote the ICU new-graduate orientation" });
    await fact({ text: "Clinical nurse educator or nursing professional development specialist at a hospital", kind: "next_role", source: "setup" });
    expect((await draftableFacts(me)).map((f) => f.text)).toEqual(["Rewrote the ICU new-graduate orientation"]);
  });

  it("leaves out another person's facts", async () => {
    await fact({ text: "Theirs" }, other);
    expect(await draftableFacts(me)).toEqual([]);
  });

  it("gives nothing when the interview feature is off", async () => {
    await fact({ text: "Shareable" });
    vi.stubEnv("FEATURE_INTERVIEW", "off");
    expect(await draftableFacts(me)).toEqual([]);
  });
});

describe("draftFactsBlock", () => {
  it("is empty when there is nothing to share", async () => {
    await fact({ text: "Wants 150k", kind: "pay", shareable: false });
    expect(await draftFactsBlock(me)).toBe("");
  });

  it("has the shareable facts and no private one", async () => {
    await fact({ text: "Led a team of 6" });
    await fact({ text: "Wants 150k", kind: "pay", shareable: false });
    const block = await draftFactsBlock(me);
    expect(block).toContain("Led a team of 6");
    expect(block).not.toContain("150k");
  });
});

describe("updateFact", () => {
  it("changes the words and leaves the sharing choice and the lock note", async () => {
    const f = await fact({ text: "Old words", shareable: false, lockReason: "a complaint about a person" });
    const row = await updateFact(me, f.id, { text: "New words" });
    expect(row).toMatchObject({ id: f.id, text: "New words", shareable: false, lockReason: "a complaint about a person" });
    expect(await stored(f.id)).toMatchObject({ text: "New words", shareable: false, lockReason: "a complaint about a person" });
  });

  it("removes Lookout's lock note when the person makes a fact shareable", async () => {
    const f = await fact({ text: "Left after a reorg", shareable: false, lockReason: "a reason for leaving" });
    const row = await updateFact(me, f.id, { shareable: true });
    expect(row).toMatchObject({ shareable: true, lockReason: null });
    expect((await draftableFacts(me)).map((d) => d.text)).toEqual(["Left after a reorg"]);
  });

  it("keeps the lock note when a private fact is set to private again", async () => {
    const f = await fact({ text: "Left after a reorg", shareable: false, lockReason: "a reason for leaving" });
    expect(await updateFact(me, f.id, { shareable: false })).toMatchObject({ shareable: false, lockReason: "a reason for leaving" });
  });

  it("makes a shareable fact private", async () => {
    const f = await fact({ text: "Led a team of 6" });
    expect(await updateFact(me, f.id, { shareable: false })).toMatchObject({ shareable: false, lockReason: null });
    expect(await draftableFacts(me)).toEqual([]);
  });

  it("refuses to make pay shareable and changes nothing", async () => {
    const f = await fact({ text: "Wants 150k", kind: "pay", shareable: false });
    await expect(updateFact(me, f.id, { shareable: true, text: "Wants 200k" })).rejects.toMatchObject({ status: 400 });
    expect(await stored(f.id)).toMatchObject({ text: "Wants 150k", shareable: false });
  });

  it("lets the person edit the words of a pay fact", async () => {
    const f = await fact({ text: "Wants 150k", kind: "pay", shareable: false });
    expect(await updateFact(me, f.id, { text: "Wants 160k" })).toMatchObject({ text: "Wants 160k", shareable: false });
  });

  it("sets a new updated time", async () => {
    const f = await fact({ text: "Old words", updatedAt: new Date("2026-01-01T00:00:00Z") });
    const row = await updateFact(me, f.id, { text: "New words" });
    expect(row.updatedAt.getTime()).toBeGreaterThan(f.updatedAt.getTime());
  });

  it("answers 404 for another person's fact and changes nothing", async () => {
    const f = await fact({ text: "Theirs" }, other);
    await expect(updateFact(me, f.id, { text: "Mine now" })).rejects.toMatchObject({ status: 404 });
    expect((await stored(f.id)).text).toBe("Theirs");
  });
});

describe("deleteFact", () => {
  it("removes the fact and leaves the others", async () => {
    const gone = await fact({ text: "Gone" });
    await fact({ text: "Stays" });
    await deleteFact(me, gone.id);
    expect((await listFacts(me)).map((f) => f.text)).toEqual(["Stays"]);
  });

  it("answers 404 for another person's fact and leaves it", async () => {
    const f = await fact({ text: "Theirs" }, other);
    await expect(deleteFact(me, f.id)).rejects.toMatchObject({ status: 404 });
    expect(await stored(f.id)).toBeDefined();
  });

  it("answers 404 for a fact that does not exist", async () => {
    await expect(deleteFact(me, "00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ status: 404 });
  });
});

// Walkthrough 12-12: the interview copies a keyword's facts into its experience note. Private, an edit or Delete on
// What Lookout knows left the old words there, and the next resume used a fact the person had made private.
describe("keyword notes follow the fact", () => {
  const note = (story: string) => ({ skill: "nursing ethics", story, updatedAt: "2026-12-12T00:00:00.000Z" });
  const notes = async () => (await db.select({ n: schema.profiles.skillNotes }).from(schema.profiles).where(eq(schema.profiles.userId, me)))[0].n;
  const story = "Called an ethics consult within the hour. Sat with the family and the attending. Ran a debrief for the 4 nurses";

  it("takes a fact made private out of the note", async () => {
    const f = await fact({ text: "Sat with the family and the attending" });
    await db.insert(schema.profiles).values({ userId: me, skillNotes: [note(story)] });
    await updateFact(me, f.id, { shareable: false });
    expect((await notes())[0].story).toBe("Called an ethics consult within the hour. Ran a debrief for the 4 nurses");
  });

  it("puts edited words in the note", async () => {
    const f = await fact({ text: "Ran a debrief for the 4 nurses" });
    await db.insert(schema.profiles).values({ userId: me, skillNotes: [note(story)] });
    await updateFact(me, f.id, { text: "Ran a 15-minute debrief for the 4 nurses on the pod" });
    expect((await notes())[0].story).toBe("Called an ethics consult within the hour. Sat with the family and the attending. Ran a 15-minute debrief for the 4 nurses on the pod");
  });

  it("drops a note left with no story when its only fact is deleted, so the keyword is missing again", async () => {
    const f = await fact({ text: "Called an ethics consult within the hour" });
    await db.insert(schema.profiles).values({ userId: me, skillNotes: [note("Called an ethics consult within the hour"), { skill: "BLS", story: "BLS card", updatedAt: "x" }] });
    await deleteFact(me, f.id);
    expect((await notes()).map((n) => n.skill)).toEqual(["BLS"]);
  });

  it("leaves another person's notes alone", async () => {
    const f = await fact({ text: "Sat with the family and the attending" });
    await db.insert(schema.profiles).values({ userId: other, skillNotes: [note(story)] });
    await deleteFact(me, f.id);
    expect((await db.select({ n: schema.profiles.skillNotes }).from(schema.profiles).where(eq(schema.profiles.userId, other)))[0].n[0].story).toBe(story);
  });
});
