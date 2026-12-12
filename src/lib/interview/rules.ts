import type { FactKind } from "@/lib/db/schema";
import { BRAND } from "@/lib/brand";

/**
 * The privacy rules Lookout applies to a fact by itself (#1449), held in code so the model can only add locks, never
 * take one away. The interviewer flags what it sees; anything flagged starts Private and says why.
 */

export type FactFlags = { namesPerson?: boolean; complaint?: boolean; confidential?: boolean; personal?: boolean };

export const LOCK = {
  complaint: "a complaint about a person or employer. Background only, never used in writing.",
  person: "it names a person. Stored by role, not by name.",
  confidential: "your employer's confidential details.",
  personal: `family, health or other personal life. If a form asks about it, ${BRAND.name} asks you first.`,
  pay: "past, current and wanted pay. Never sent to the AI that writes drafts.",
} as const;

// Words that make a sentence a complaint even when the model didn't say so.
const COMPLAINT = /\b(hated?|hates|awful|terrible|toxic|incompetent|micromanag\w*|blamed|unfair|useless|clueless|jerk|nightmare|worst)\b/i;

/** Why the fact starts Private, or null when it can be shared. */
export function lockReason(text: string, kind: FactKind, f: FactFlags = {}): string | null {
  if (kind === "pay") return LOCK.pay;
  if (f.complaint || COMPLAINT.test(text)) return LOCK.complaint;
  if (f.namesPerson) return LOCK.person;
  if (f.confidential) return LOCK.confidential;
  if (f.personal) return LOCK.personal;
  return null;
}

/** A topic as a key: lower case, plain words, so "F&B programs" and "f&b  programs" are one topic. */
export const topicKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(the|a|an|of|for|experience|skills?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A fact's words as a key, so the same fact said again isn't saved twice. */
export const factKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9$%]+/g, " ")
    .trim();

export type BlockFact = { text: string; kind: FactKind; shareable: boolean };

/**
 * For drafting prompts: shareable facts only, never pay. The filter is here as well as in the query, so a caller
 * that passes every fact still can't leak a private one into a draft.
 */
export const factsBlock = (list: BlockFact[]) => {
  const ok = list.filter((f) => f.shareable && f.kind !== "pay");
  return ok.length
    ? `\n\n<interview_facts from the person, in their words; facts with the same standing as the resume>\n${ok.map((f) => `- ${f.text}`).join("\n")}\n</interview_facts>`
    : "";
};

/**
 * An answer that is really a question back ("why do you ask?", "what do you mean?"): Lookout answers it in a line and
 * asks again, and that doesn't use up a follow-up (#1449).
 */
export const isQuestionBack = (answer: string | null | undefined) => {
  const a = (answer ?? "").trim();
  // The last sentence asks it, so a lead-in counts: "Quick question first: does CFS say if it's hybrid?" (#1662).
  // So does a lead-in clause, and a second question after the first: "Before I answer, why does that matter? Will this go on my resume?"
  // An answer with a question at its end ("I managed 4 people, is that enough?") is still an answer, so only a lead-in that says nothing is cut.
  const last = (a.split(/[.:;!?]\s+/).pop() ?? "").replace(/^(?:before|first|wait|hang on|hold on|sorry|quick question|one question|ok|okay|well)\b[^,?]{0,40},\s*/i, "");
  if (asksToStop(a)) return false;
  return a.length > 0 && a.length <= 160 && /\?$/.test(a) && /^(why|what|how|who|which|where|when|do|does|did|has|have|is|are|was|were|can|could|will|would|should|sorry|huh|meaning)\b/i.test(last);
};

/** "Can we stop for today?": the person wants to end, so Lookout asks nothing more and says so (#1662). Short answers only. */
export const asksToStop = (answer: string | null | undefined) => {
  const a = (answer ?? "").trim();
  return (
    a.length > 0 &&
    a.length <= 160 &&
    /\b(?:(?:can|could) we|let'?s|i'?d like to|i want to|i need to|i have to|i gotta|please)\s+(?:stop|pause|end|finish|wrap(?: it)? up|take a break)\b|\b(?:enough|done|stop|that'?s it|that'?s all)\s+for\s+(?:today|now|tonight)\b|\bcall it a (?:day|night)\b|\b(?:pick (?:this|it) up|come back to (?:this|it)|continue|finish (?:this|it)|do (?:this|the rest))\s+(?:later|tomorrow|another (?:day|time)|some other (?:day|time)|next time)\b/i.test(a)
  );
};

export const STOP_NOTE = "Stopped. Your answers are saved. Come back any time and it picks up here.";
export const DONE_NOTE = `That's every gap ${BRAND.name} sees for now. It asks again when new finds come in.`;

/**
 * The button under a note with no question (walkthrough 12-12): after "can we stop?" it is Keep going, after every gap
 * is asked there is none, and only a note that says something failed gets Try again.
 */
export const noteAction = (note: string | null | undefined): "keep" | "retry" | null =>
  !note ? null : note === STOP_NOTE ? "keep" : note === DONE_NOTE ? null : "retry";

/**
 * Past turns: a "can we stop?" answer shows Lookout's stop reply under it when something came after, so a reload
 * doesn't show the ask with the next question right under it (2026-11-27 walkthrough). The latest turn's reply is the
 * live note, so it isn't shown twice.
 */
export const showsStopNote = (t: { outcome: string; answer: string | null }, later: boolean) => later && t.outcome === "answered" && asksToStop(t.answer);

/** "Nothing for now", "none", "n/a": an answer that says there is nothing to note, so it is never a fact. */
export const isNothing = (answer: string | null | undefined) =>
  /^(nothing|none|nada|n\/?a|no|nope|not really|nothing really|nothing (for|right) now|none (for|right) now|not (at the moment|right now)|no dealbreakers?|-)[\s.!]*$/i.test((answer ?? "").trim());

/** "Yes" with no story: it backs nothing, so Lookout asks where and how (#1485). */
export const isBareYes = (answer: string) => /^(yes|yeah|yep|yup|sure|definitely|absolutely|of course|correct|i have|i did|i do)\b[\s.!,]*(i have|i did)?[\s.!]*$/i.test(answer.trim());

/** "No": they haven't done it, so the keyword is not relevant to them (#1485). */
export const isBareNo = (answer: string) => /^(no|nope|nah|not really|never|i haven'?t|i have not|i didn'?t|not yet)\b[\s.!,]*$/i.test(answer.trim());

const PLACE = /^At ([^,]{2,60}),\s+/;
const WORK_KINDS: FactKind[] = ["result", "skill", "project"];

/**
 * Every work fact from one answer names where it happened (#1662). The model is told to start each fact with the
 * employer the answer named, and often does so for the first fact only; the rest then land under the wrong job in a
 * draft. When the facts of one answer name exactly one place, the work facts with no place get it too. Two places in
 * one answer, or none, change nothing: code never guesses a place.
 */
export function withPlace<T extends { text: string; kind: FactKind }>(facts: T[]): T[] {
  const places = new Set(facts.map((f) => PLACE.exec(f.text.trim())?.[1].trim()).filter((p): p is string => !!p));
  if (places.size !== 1) return facts;
  const [place] = [...places];
  return facts.map((f) => {
    const t = f.text.trim();
    if (!WORK_KINDS.includes(f.kind) || /^At\s/.test(t) || t.toLowerCase().includes(place.toLowerCase())) return f;
    // "Built the schedule" becomes "built the schedule"; "ASC 606 lead" and "I" keep their capital.
    const lower = /^[A-Z][a-z]/.test(t) && !/^I\b/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
    return { ...f, text: `At ${place}, ${lower}` };
  });
}
