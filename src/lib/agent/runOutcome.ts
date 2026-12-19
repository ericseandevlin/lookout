import type { RunTally } from "@/lib/db/schema";
import { BRAND } from "@/lib/brand";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Why a search's postings didn't make the board, from its tally (#862). Only postings already there are called
 * "already on your board"; ones left off as dealbreakers or under the pay floor say so.
 */
export function whyNoneAdded(t: Pick<RunTally, "known" | "dealbreaker" | "belowFloor" | "unscored">): string[] {
  return [
    t.known > 0 && `${t.known} already on your board`,
    t.dealbreaker > 0 && `${t.dealbreaker} hit a dealbreaker`,
    t.belowFloor > 0 && `${t.belowFloor} under your pay floor`,
    // Read but never scored (#1456): a failed scoring call, not "already on your board".
    !!t.unscored && `${t.unscored} couldn't be scored this time`,
  ].filter((x): x is string => !!x);
}

/**
 * True when nothing was cut, so "already on your board" is the whole story. Not known >= postings: known also counts
 * board results skipped before reading, which postings doesn't, so that hid dealbreakers and under-floor cuts (#1138).
 */
const allKnown = (t: Pick<RunTally, "dealbreaker" | "belowFloor" | "unscored">) => !t.dealbreaker && !t.belowFloor && !t.unscored;

/** The last progress step of a finished search. */
export function doneStep(t: Pick<RunTally, "postings" | "known" | "dealbreaker" | "belowFloor" | "added" | "unscored">): string {
  if (t.added) return `Added ${t.added} new ${t.added === 1 ? "find" : "finds"}`;
  // Every result already on the board is not "nothing matched" (#1125), nor is every posting left unscored (#1456).
  if (!t.postings && !t.known && !t.unscored) return "No matching open roles this time";
  const why = whyNoneAdded(t);
  if (allKnown(t) || !why.length) return "No new finds this time. Everything matching is already on your board";
  return `No new finds this time: ${why.join(", ")}`;
}

/** The search panel's line under "No new finds this time", when the search read postings but added none. */
export function noNewBody(found: number, t: Pick<RunTally, "postings" | "known" | "dealbreaker" | "belowFloor" | "unscored"> | null | undefined, byLink = false): string {
  // A pasted link that is already on the board: no search ran, so nothing "looks again" (walkthrough 12-08).
  if (byLink && (t ? t.known > 0 && allKnown(t) : found > 0)) return "It's in the list below.";
  // Nothing scored at all: say that, not "read 0 matching postings" (#1456).
  if (!found && t?.unscored) return `${BRAND.name} couldn't score ${plural(t.unscored, "posting")} this time${t.known ? `, and ${t.known} ${t.known === 1 ? "is" : "are"} already on your board` : ""}. It'll read ${t.unscored === 1 ? "it" : "them"} again on your schedule.`;
  // Results already on the board are skipped before reading: nothing was read, all of it is there (#1125).
  if (!found && t?.known) return "Everything the search turned up is already on your board. It'll look again on your schedule.";
  const read = `${BRAND.name} read ${plural(found, "matching posting")}`;
  const why = t ? whyNoneAdded(t) : [];
  // Runs from before the tally (or a tally that explains nothing) keep the old line.
  if (!t || allKnown(t) || !why.length) return `${read}, and ${found === 1 ? "it's" : "they're"} already on your board. It'll look again on your schedule.`;
  return `${read} and added none: ${why.join(", ")}. It'll look again on your schedule.`;
}

/**
 * The search panel's line when a search added nothing and read no job post. "Nothing new matched your profile" blamed
 * the profile when every page read was a list or a careers home (2026-12-16 walkthrough, #2349): say what happened.
 */
export function noPostingsBody(read: number | undefined, t: Pick<RunTally, "postings" | "notPostings"> | null | undefined): string {
  if (read && t && !t.postings && t.notPostings) {
    const what = read === 1 ? "The page it read wasn't a job post" : `None of the ${read} pages it read was a job post`;
    return `${what}. It'll look again on your schedule.`;
  }
  return "Nothing new matched your profile. It'll look again on your schedule.";
}

/**
 * Where the job posts dropped out, in one line, or "" (#1662). Under the floor is cut from the board (#740), so the
 * line no longer says pay "only marks a role down". Off on location always says it is still on the board: the tip
 * that says so for two or more can be cut by the two-tip limit, and the line then read as left off (2026-12-10 walkthrough).
 */
export function dropLine(t: Pick<RunTally, "known" | "dealbreaker" | "belowFloor" | "offLocation">, tips: { href?: string }[] = []): string {
  // A tip under the line already says it, with a link to change it: say it once (2026-11-27 walkthrough).
  const tipFor = (field: string) => tips.some((x) => x.href?.endsWith(field));
  // Already on the board is its own sentence: most of those were skipped before reading, so they are not among the
  // job posts read. "0 job posts" then "Of the job posts: 2 already on your board" said both (2026-12-18 walkthrough).
  const known = t.known ? `${t.known} already on your board.` : "";
  const outs = [
    t.dealbreaker && !tipFor("#q-q5") && `${t.dealbreaker} hit a dealbreaker`,
    t.belowFloor && !tipFor("#q-comp") && `${t.belowFloor} under your pay floor`,
    t.offLocation && !tipFor("#q-where") && !tipFor("#q-geo") && `${t.offLocation} off on location, on your board marked down`,
  ].filter(Boolean) as string[];
  return [known, outs.length ? `Of the job posts: ${outs.join(" · ")}.` : ""].filter(Boolean).join(" ");
}

/**
 * The card after something was added. A posting added by its link is not a search, so the card does not say
 * "Search complete" next to the real search report (#1662).
 */
export function addedCopy(added: number, byLink: boolean): { eyebrow: string; title: string; body: string } {
  if (byLink) return { eyebrow: "Added", title: "Posting added to your board", body: "It's marked with a green dot. Open it to see why it matched." };
  return { eyebrow: "Search complete", title: `${added} new ${added === 1 ? "find" : "finds"} on your board`, body: added === 1 ? "It's marked with a green dot. Open it to see why it matched." : "They're marked with a green dot. Open one to see why it matched." };
}

/**
 * A link that could not be read says why in words, not "The page answered 403" (walkthrough 12-17). Other errors pass through.
 */
export const GONE_LINK = "That page is gone. The posting may have closed.";

export function linkFailure(error: string | null | undefined): string {
  const status = Number(error?.match(/answered (\d{3})\b/)?.[1]);
  if (status === 404 || status === 410) return GONE_LINK;
  if (status === 401 || status === 403 || status === 429) return `That site doesn't let ${BRAND.name} read its pages. Try the posting on the company's own careers site.`;
  if (status >= 500) return "That site didn't answer. Try again later.";
  return error || "Something went wrong.";
}
