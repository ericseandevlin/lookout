import "server-only";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { featureOn } from "@/lib/features";
import { HttpError } from "@/lib/api";
import { factsBlock } from "./rules";
import { refactNotes } from "@/lib/application/skills";

export type Fact = typeof schema.profileFacts.$inferSelect;

/** Every fact, newest first, for What Lookout knows. */
export const listFacts = (userId: string) =>
  db.select().from(schema.profileFacts).where(eq(schema.profileFacts.userId, userId)).orderBy(desc(schema.profileFacts.createdAt));

/**
 * The facts a drafting step may use (#1449): shareable, never pay, never a dealbreaker (it is what the person won't
 * take, not something to say), never a next role (it is what they want, not what they did, so it never backs a keyword
 * or goes on a resume as a skill (#1662); the profile brief carries it). Private facts are filtered in the query, so they
 * are never even read into a draft's inputs. Off with the feature, so prod drafts stay as they were.
 */
export async function draftableFacts(userId: string) {
  if (!featureOn("INTERVIEW")) return [];
  return db
    .select({ text: schema.profileFacts.text, kind: schema.profileFacts.kind, shareable: schema.profileFacts.shareable })
    .from(schema.profileFacts)
    .where(and(eq(schema.profileFacts.userId, userId), eq(schema.profileFacts.shareable, true), notInArray(schema.profileFacts.kind, ["pay", "dealbreaker", "next_role"])))
    .orderBy(schema.profileFacts.createdAt);
}

/** The block drafting prompts add after experience notes. Empty when there is nothing to share. */
export const draftFactsBlock = async (userId: string) => factsBlock(await draftableFacts(userId));

async function own(userId: string, id: string) {
  const [f] = await db.select().from(schema.profileFacts).where(and(eq(schema.profileFacts.id, id), eq(schema.profileFacts.userId, userId)));
  if (!f) throw new HttpError(404, "Not found");
  return f;
}

/**
 * Edit a fact's words or switch it between Shareable and Private. Pay can't be made shareable. Once the person
 * chooses, Lookout's own lock note goes away: the choice is theirs now.
 */
export async function updateFact(userId: string, id: string, p: { text?: string; shareable?: boolean }) {
  const f = await own(userId, id);
  if (p.shareable && f.kind === "pay") throw new HttpError(400, "Pay always stays private.");
  const [row] = await db
    .update(schema.profileFacts)
    .set({
      ...(p.text !== undefined && { text: p.text }),
      ...(p.shareable !== undefined && { shareable: p.shareable, lockReason: p.shareable ? null : f.lockReason }),
      updatedAt: new Date(),
    })
    .where(eq(schema.profileFacts.id, f.id))
    .returning();
  // Keyword notes hold a copy of the fact's words: new words replace them, Private takes them out.
  if (f.shareable && (!row.shareable || row.text !== f.text)) await refactFact(userId, f.text, row.shareable ? row.text : null);
  return row;
}

/** Keyword notes copied this fact's words (#1485): change them there too, or drafts keep using the old words. */
async function refactFact(userId: string, old: string, next: string | null) {
  const [p] = await db.select({ notes: schema.profiles.skillNotes }).from(schema.profiles).where(eq(schema.profiles.userId, userId));
  if (!p?.notes?.length) return;
  const notes = refactNotes(p.notes, old, next);
  if (JSON.stringify(notes) !== JSON.stringify(p.notes)) await db.update(schema.profiles).set({ skillNotes: notes }).where(eq(schema.profiles.userId, userId));
}

/** Gone for good: later drafts never see it. */
export async function deleteFact(userId: string, id: string) {
  const f = await own(userId, id);
  await db.delete(schema.profileFacts).where(eq(schema.profileFacts.id, f.id));
  await refactFact(userId, f.text, null);
}
