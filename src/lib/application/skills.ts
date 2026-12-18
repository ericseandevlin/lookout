import type { SkillNote } from "@/lib/db/schema";

/**
 * Experience notes (#121): skills the person says they have, with what backs them. Resumes are cut
 * to fit a page; these hold what got cut, so drafts can build around skills, not just titles.
 */

export function upsertNote(list: SkillNote[], skill: string, story: string): SkillNote[] {
  const key = skill.trim().toLowerCase();
  const rest = list.filter((n) => n.skill.toLowerCase() !== key);
  return [...rest, { skill: skill.trim(), story: story.trim(), updatedAt: new Date().toISOString() }].sort((a, b) => a.skill.localeCompare(b.skill));
}

/**
 * A fact behind an experience note changed (walkthrough 12-12). The interview copies a keyword's facts into its note, so
 * an edit, Private or Delete on What Lookout knows must reach the note too, or drafts keep the old words. next is the
 * new text, or null to take the fact out. A note left with no story is dropped: its keyword goes back to Missing.
 */
export function refactNotes(list: SkillNote[], old: string, next: string | null): SkillNote[] {
  const o = old.trim().replace(/[.!?;]$/, "");
  if (!o) return list;
  const n = next?.trim().replace(/[.!?;]$/, "") ?? "";
  // Only a whole fact (#2442): it starts the note or follows a stop, and ends at a stop or the note's end. "Led a team of 6"
  // is not the start of "Led a team of 6 at Acme", nor "6 engineers" the end of "Hired 16 engineers".
  const at = new RegExp(`(?<=^|[.!?;]\\s+)${o.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:([.!?;])(?=\\s|$)|$)`, "g");
  const out: SkillNote[] = [];
  for (const note of list) {
    if (!note.story || !at.test(note.story)) {
      out.push(note);
      continue;
    }
    at.lastIndex = 0;
    const story = note.story
      .replace(at, (_m, stop: string | undefined) => (n ? `${n}${stop ?? ""}` : ""))
      .replace(/\s{2,}/g, " ")
      .trim();
    if (story) out.push({ ...note, story, updatedAt: new Date().toISOString() });
  }
  return out;
}

export const removeNote = (list: SkillNote[], skill: string) => list.filter((n) => n.skill.toLowerCase() !== skill.trim().toLowerCase());

/** For prompts: the person's own words, with the same standing as their resume. */
export const notesBlock = (list: SkillNote[]) =>
  list.length
    ? `\n\n<experience_notes from the person; facts with the same standing as the resume>\n${list.map((n) => `- ${n.skill}${n.story ? `: ${n.story}` : " (they say they have this; no details given)"}`).join("\n")}\n</experience_notes>`
    : "";

export type KeywordChoices = { include: string[]; exclude: string[] };

/** Toggle one keyword's choice. "reset" clears it; including removes an exclude and the reverse. */
export function choose(c: KeywordChoices | undefined, term: string, action: "include" | "exclude" | "reset"): KeywordChoices {
  const t = term.trim();
  const drop = (xs: string[]) => xs.filter((x) => x.toLowerCase() !== t.toLowerCase());
  const include = drop(c?.include ?? []);
  const exclude = drop(c?.exclude ?? []);
  if (action === "include") include.push(t);
  if (action === "exclude") exclude.push(t);
  return { include, exclude };
}
