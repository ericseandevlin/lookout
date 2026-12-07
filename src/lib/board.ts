import type { Find, Stage } from "@/lib/types";
import { compLabel } from "@/lib/digestComp";
import { color } from "@/lib/tokens";

export const STAGES: Stage[] = ["Not applied", "Auto-applying", "Applied", "Interview", "Offer", "Closed", "Ghosted", "Not selected", "Nope"];
/**
 * The stages a person can pick (#1662): "Auto-applying" only with Auto-apply on, or for a find already in it. The
 * menu's divider moves up by one when it is hidden.
 */
export function stageChoices(stages: string[], autoApply: boolean, current: string) {
  const shown = autoApply || current === "Auto-applying" ? stages : stages.filter((s) => s !== "Auto-applying");
  return { stages: shown, dividerAfter: 4 - (stages.length - shown.length) };
}
/** Stages that end a find. Moving a find into one archives it (#180). */
export const ENDED_STAGES: Stage[] = ["Closed", "Ghosted", "Not selected", "Nope"];
export const STAGE_STYLE: Record<string, { bg: string; ink: string }> = {
  "Not applied": { bg: color.surface, ink: "#1D1A0F" },
  "Auto-applying": { bg: "#E4E9F2", ink: "#2C4468" },
  Applied: { bg: "#FDE7D3", ink: "#7A3A10" },
  Interview: { bg: "#F9DDD7", ink: "#99220F" },
  Offer: { bg: "#E6EDD9", ink: color.greenText },
  Closed: { bg: color.border, ink: "#6B6358" },
  Ghosted: { bg: color.border, ink: "#5E574D" },
  "Not selected": { bg: color.border, ink: "#5E574D" },
  Nope: { bg: color.border, ink: "#5E574D" },
  // rfp (#8)
  Reviewing: { bg: color.surface, ink: "#1D1A0F" },
  Bid: { bg: "#E4E9F2", ink: "#2C4468" },
  Submitted: { bg: "#FDE7D3", ink: "#7A3A10" },
  Awarded: { bg: "#E6EDD9", ink: color.greenText },
  Lost: { bg: color.border, ink: "#5E574D" },
};
/** Style for a stage from any kind; unknown stages fall back to neutral. */
export const stageStyle = (s: string) => STAGE_STYLE[s] ?? { bg: color.border, ink: "#5E574D" };

export const DAYS: Record<string, string> = {
  Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday",
};

const fmt = (n: number) => "$" + n.toLocaleString("en-US");
/** The same comp line as the finds email: "$" only for USD, the code otherwise, one figure when both ends match (#1164). */
export const compText = (f: Find) => (f.comp && compLabel(f.comp[0], f.comp[1], f.currency)) || "No comp posted";

// --- Kind-driven cells (#8) --------------------------------------------------------

/** A find's attributes are type-specific (rfp: agency, due date, value, set-aside). */
export const attrStr = (f: Find, k: string) => {
  const v = f.attributes?.[k];
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
};
export const attrNum = (f: Find, k: string) => {
  const v = f.attributes?.[k];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
/** Contract or project value; the attribute is a number (dollars) or free text. */
export function valueText(f: Find) {
  const n = attrNum(f, "value");
  if (n != null) return fmt(n);
  const s = attrStr(f, "value");
  // A bare number stored as text formats like a number: "250000" reads as $250,000 (#405).
  if (s) return /^\d+$/.test(s) ? fmt(Number(s)) : s;
  return "No value posted";
}
/** Days until a due date (negative once it's past), or null when there's no date. */
export const dueDays = (f: Find, now = Date.now()) => daysUntil(attrStr(f, "due"), now);
/** Today's calendar date at `now`, as a UTC midnight: in `timeZone` when given, else the local clock. */
function todayUtc(now: number, timeZone?: string) {
  const n = new Date(now);
  if (!timeZone) return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(n).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Days from now until a date string, or null when it isn't a date. The digest uses it too (#304).
 * A YYYY-MM-DD date counts calendar days from today, so the hour and clock changes don't move it (#495).
 * timeZone: whose "today" it is. The browser's own clock is right on the board; the server runs in UTC, so the digest
 * passes the app's zone, or an evening email in New York counts from tomorrow (#867).
 */
export function daysUntil(s: string, now = Date.now(), timeZone?: string) {
  if (!s) return null;
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const due = Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3]);
    return Number.isFinite(due) ? Math.round((due - todayUtc(now, timeZone)) / 864e5) : null;
  }
  const t = new Date(s).getTime();
  return Number.isFinite(t) ? Math.ceil((t - now) / 864e5) : null;
}
// Capitalized like "No comp posted" next to it (#1662).
const NO_DUE = "No due date";
export function dueText(f: Find, now = Date.now()) {
  const s = attrStr(f, "due");
  if (!s) return NO_DUE;
  const d = dueDays(f, now);
  if (d == null) return s;
  return d < 0 ? `${-d}d past` : d === 0 ? "today" : `${d}d left`;
}
/** Columns whose text depends on today's date. */
const TIMED = new Set(["listed", "due"]);

/**
 * The time board text is rendered at: null on the server and while the page hydrates, then set by useHydratedNow in
 * the browser (#1531). Only the board and the find drawer render cells.
 */
export const boardClock: { now: number | null } = { now: null };
export const setBoardClock = (now: number | null) => {
  boardClock.now = now;
};

/**
 * The text for one board cell, by column key (#8). now: null while the page hydrates, so the server (in UTC) and the
 * browser (in local time) render the same text and React doesn't throw error 418 (#1531); the dates fill in right after.
 */
export const cellText = (f: Find, key: string, now: number | null = boardClock.now): string =>
  now === null && TIMED.has(key) ? ""
  : key === "company" ? f.company
  : key === "role" ? f.role
  : key === "comp" ? compText(f)
  : key === "listed" ? postedText(f, now ?? Date.now())
  : key === "location" ? f.location || "—"
  : key === "value" ? valueText(f)
  : key === "due" ? dueText(f, now ?? Date.now())
  : key === "setAside" ? attrStr(f, "setAside") || "—"
  : "";
/** Whether a column's cell reads as "not stated" styling: dim and italic. */
export const cellQuiet = (f: Find, key: string): boolean =>
  (key === "comp" && !f.comp)
  || (key === "listed" && !f.postedAt)
  || (key === "value" && valueText(f) === "No value posted")
  || (key === "due" && dueText(f) === NO_DUE)
  || (key === "setAside" && !attrStr(f, "setAside"))
  || (key === "location" && !f.location);

/** Days since posted, or null when the posting has no date. */
// Calendar days from today, like a due date: yesterday's posting is 1d ago at 8am too, not "today" until noon (#1551).
// now: the time to count from, so the board can wait for the browser while it hydrates (#1531).
export function postedDays(f: Find, now = Date.now()) {
  if (!f.postedAt) return null;
  const d = daysUntil(f.postedAt, now);
  return d == null ? null : Math.max(0, -d);
}

export function postedText(f: Find, now = Date.now()) {
  const d = postedDays(f, now);
  if (d == null) return "No date posted";
  if (d < 1) return "today";
  if (d < 7) return `${d}d ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

/** now: null while the page hydrates, so the green dot doesn't differ between server and browser (#1531). */
export const isNewFind = (f: Find, newDays: number, now: number | null = Date.now()) =>
  now !== null && !f.archived && !f.seen && now - new Date(f.addedAt).getTime() <= newDays * 864e5;

export const slugOf = (f: Find) =>
  (f.company + " " + f.role).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const scoreStyle = (s: number) =>
  s >= 5
    ? { bg: "#99220F", ink: "#fff", border: "#99220F" }
    : s === 4
      ? { bg: "#F8A865", ink: "#1D1A0F", border: "#F8A865" }
      : { bg: "#fff", ink: "#1D1A0F", border: "#D8D0C4" };

export const initialsOf = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase() || "?";

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/**
 * The board's "Updated Dec 5". The date waits for the browser (now is null while the page hydrates): the server's day is
 * UTC, so a search after 7pm in New York read "Dec 6" there and "Dec 5" in the browser, and React threw error 418 (#1662).
 */
export const updatedLabel = (lastRunAt: string, now: number | null) => (now == null ? "Updated" : `Updated ${shortDate(lastRunAt)}`);
