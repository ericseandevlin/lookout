import { BRAND } from "@/lib/brand";
/**
 * The one next thing a new person has to do: answers, then resume, then a first search (shown by NextStep in Profile.tsx).
 * kind says which button goes with the text.
 */
export type NextStepKind = "answers" | "resume" | "search" | null;

export function nextStep(o: { answered: number; total: number; resume: string | undefined; finds: number; running: boolean; searched: boolean; here: "materials" | "finds" }): { text: string; kind: NextStepKind } | null {
  if (o.answered < o.total) {
    const left = o.total - o.answered;
    return { text: `Answer ${left === 1 ? "the last question" : `the ${left} questions left`} so ${BRAND.name} knows what to look for.`, kind: "answers" };
  }
  if (o.resume !== "done") {
    const text = o.resume === "scanning" ? "Reading your resume." : o.resume === "failed" ? `${BRAND.name} couldn't read your resume. Try a PDF or Word file.` : `Next, add your resume. ${BRAND.name} reads it to know what you've done.`;
    return { text, kind: o.here !== "materials" && o.resume !== "scanning" ? "resume" : null };
  }
  if (o.finds > 0) return null;
  if (o.running) return { text: "Your first search is running. Finds show up on your board as they come in.", kind: null };
  // A search that ran and added nothing is not a first search (2026-12-01 walkthrough): its report says what happened.
  if (o.searched) return { text: `No finds yet. ${BRAND.name} looks again on your schedule.`, kind: "search" };
  // The board's own panel offers "Start first search" on top, so the empty table says nothing more (#1662).
  if (o.here === "finds") return null;
  return { text: `You're set. Run your first search now; after that ${BRAND.name} searches on your schedule.`, kind: "search" };
}
