import type { RunReport, RunTally, RunTip } from "@/lib/db/schema";
import { kindOf } from "@/lib/kinds";
import { BRAND } from "@/lib/brand";

export const emptyTally = (): RunTally => ({ postings: 0, notPostings: 0, known: 0, dealbreaker: 0, belowFloor: 0, offLocation: 0, added: 0 });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// Cut at a word: "No capital equipment sal…" read as a typo (walkthrough 12-17).
const clip = (s: string, n: number) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const at = cut.lastIndexOf(" ");
  return `${(at > n / 2 ? cut.slice(0, at) : cut.slice(0, n - 1)).replace(/[\s,;:.-]+$/, "")}…`;
};

/**
 * Up to two specific, fixable reasons a search came back thin, each linked to
 * the field that would change it. Pure, so it's easy to test. Wording and links
 * follow the search's kind (#300): rfp profiles have no titles, dealbreakers or resume.
 */
export function buildTips(
  r: Pick<RunReport, "results" | "picked" | "read" | "tally">,
  p: { answers: Record<string, string | string[]>; hasResume: boolean; floor: string; kind?: string },
): RunTip[] {
  const t = r.tally;
  const kind = kindOf(p.kind);
  const job = kind.id === "job";
  const a = (k: string) => (typeof p.answers[k] === "string" ? (p.answers[k] as string).trim() : "");
  const tips: RunTip[] = [];

  if (r.picked > 0 && r.read === 0) {
    tips.push({ text: `${BRAND.name} couldn't open any of the ${job ? "job pages" : "pages"} it found, so nothing could be scored. That's on our end, not your profile, and it's been logged.` });
    return tips;
  }
  // Read but never scored (#1456): on our end too, and they're read again next search.
  if (t.unscored) {
    tips.push({ text: `${BRAND.name} couldn't score ${plural(t.unscored, job ? "posting" : "page")} it read. That's on our end, not your profile. It'll read ${t.unscored === 1 ? "it" : "them"} again next search.` });
  }
  if (r.results === 0) {
    tips.push(
      job
        ? { text: `The searches came back empty. Name two or three job titles in your first answer so ${BRAND.name} has more to search for.`, href: "/profile#q-q1", label: "Edit your next role" }
        : { text: `SAM.gov had no open notices for your codes. Check your NAICS codes or add a close one so ${BRAND.name} has more to search.`, href: "/profile#q-naics", label: "Edit NAICS codes" },
    );
  }
  if (job && t.dealbreaker > 0 && a("q5")) {
    tips.push({ text: `${plural(t.dealbreaker, "role")} hit your dealbreakers and ${t.dealbreaker === 1 ? "was" : "were"} left off. If “${clip(a("q5").replace(/[.;,]?[ \t]*\n+\s*/g, "; "), 60)}” is stricter than you mean, loosen it.`, href: "/profile#q-q5", label: "Edit dealbreakers" });
  }
  if (t.belowFloor > 0) {
    tips.push(
      job
        ? { text: `${plural(t.belowFloor, "role")} ${t.belowFloor === 1 ? "pays" : "pay"} under your ${p.floor || "salary"} floor and ${t.belowFloor === 1 ? "was" : "were"} left off. Lower the floor if you'd take ${t.belowFloor === 1 ? "it" : "them"}.`, href: "/profile#q-comp", label: "Edit pay" }
        : { text: `${plural(t.belowFloor, kind.noun.one, kind.noun.many)} came in under your ${p.floor || "contract value"} floor and ${t.belowFloor === 1 ? "was" : "were"} left off. Lower the floor if you'd bid on ${t.belowFloor === 1 ? "it" : "them"}.`, href: "/profile#q-comp", label: "Edit contract value" },
    );
  }
  if (t.offLocation >= 2) {
    tips.push(
      job
        ? { text: `${plural(t.offLocation, "role")} didn't fit your location or work mode. They're on your board, marked down. Add areas or work modes to widen the net.`, href: "/profile#q-where", label: "Edit where you work" }
        : { text: `${plural(t.offLocation, kind.noun.one, kind.noun.many)} were outside where you can do the work. They're on your board, marked down. Add states or regions to widen the net.`, href: "/profile#q-geo", label: "Edit where you work" },
    );
  }
  if (a("q1").length < 60) {
    tips.push(
      job
        ? { text: `Your first answer is short, and ${BRAND.name} writes its searches from it. Add title variants and the kind of company you want.`, href: "/profile#q-q1", label: "Edit your next role" }
        : { text: `Your first answer is short, and ${BRAND.name} scores each notice against it. Add the services you offer and the agencies you want to work with.`, href: "/profile#q-q1", label: "Edit your work" },
    );
  }
  if (job && !p.hasResume) {
    tips.push({ text: `Add your resume. ${BRAND.name} uses it to judge fit and to write better searches.`, href: "/profile/materials", label: "Add resume" });
  }
  // known also counts results skipped unread because they're on the board (#1125), so "most" is out of
  // everything the run matched, not just the pages it read (#1261).
  const matched = t.known + t.added + t.dealbreaker + t.belowFloor;
  if (t.known >= Math.max(2, matched / 2)) {
    tips.push({ text: `Most of what matched is already on your board. New ${kind.noun.many} show up as they're posted.` });
  }
  // Dedupe by destination so two tips never point at the same field.
  const seen = new Set<string>();
  return tips.filter((x) => (x.href ? !seen.has(x.href) && !!seen.add(x.href) : true)).slice(0, 2);
}
