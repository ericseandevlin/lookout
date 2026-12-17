import { BRAND } from "@/lib/brand";
const dashes = (s: string) => s.replace(/\s*[–—-]\s*/g, "-").toLowerCase();

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
type When = { y: number; m: number | null } | "now";
// "March 2019", "Mar. 2019", "03/2019", "3/2019", "2019" or "Present", in the order they appear.
// Only real month spellings: "Marketing 2019" or "Marriott 2019" is a year, not March (#1177).
// A short year needs its apostrophe ("Jan '19", "Mar’21", "'19"); a bare "19" is no year (#1730).
// The open end is also "to date", "till date", "until now", a dash then "Date", and "Ongoing" (#1844).
const WHEN =
  /(?:\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?,?(?:\s+|(?=['’‘]))|\b(0?[1-9]|1[0-2])\/)?(?:\b((?:19|20)\d{2})\b|['’‘](\d{2})\b)|\b(present|current|now|today|ongoing|(?:to|till|til|until)\s+(?:date|now|present)|(?<=-\s*)date)\b/gi;
// "2019-21" is 2019 to 2021 (#1844). Only when the short end is later than the start, so ISO "2019-05" (May 2019) and a
// full date "2019-05-01" stay as they are.
const fullEnd = (s: string) =>
  s.replace(/(?<![\d/.-])((19|20)(\d{2}))\s*-\s*(\d{2})\b(?![\d/.-])/g, (m, y: string, c: string, yy: string, end: string) =>
    +end > +yy ? `${y}-${c}${end}` : m,
  );
// '19 is 2019 and '98 is 1998.
const shortYear = (yy: string) => (+yy < 50 ? 2000 : 1900) + +yy;
const whens = (s: string): When[] =>
  [...fullEnd(s.replace(/[–—]/g, "-")).matchAll(WHEN)].map((x) =>
    x[5] ? "now" : { y: x[3] ? +x[3] : shortYear(x[4]), m: x[1] ? MONTHS.indexOf(x[1].slice(0, 3).toLowerCase()) + 1 : x[2] ? +x[2] : null },
  );
// A year-only side matches any month in that year.
const same = (a: When, b: When) => (a === "now" || b === "now" ? a === b : a.y === b.y && (a.m === null || b.m === null || a.m === b.m));
/** The line holds the same start and end, in order, however each side is written (#907). */
function sameDates(line: string, dates: string): boolean {
  const want = whens(dates);
  if (!want.length) return false;
  const have = whens(line);
  let i = 0;
  for (const h of have) if (i < want.length && same(h, want[i])) i++;
  return i === want.length;
}

/**
 * Dates the rebuild attached to a job without the file putting them on the same line as that job's
 * name. PDF text floats dates loose, so those pairings are guesses: say so, in code (#131).
 */
export function looseDates(md: string, source: string): string[] {
  const lines = source.split("\n").map(dashes);
  const out: string[] = [];
  const rows = md.split("\n");
  // An employer with several titles is "### Company | City | span", one "#### Title | dates" per title.
  // The span is worked out from the titles, so it is rarely in the file as written; each title's own
  // dates are what the file must back (#1629).
  const hasTitles = (i: number) => {
    for (let j = i + 1; j < rows.length && !/^#{1,3}\s/.test(rows[j]); j++) if (/^####\s/.test(rows[j])) return true;
    return false;
  };
  // The employer a "#### Title" sits under, from its "### Company | ..." heading.
  let company: string[] = [];
  for (const [i, l] of rows.entries()) {
    if (/^###\s/.test(l)) company = roleName(l).split(/[\s,()/&]+/).filter((w) => w.length > 3);
    const m = l.match(/^#{3,4}\s+(.+?)\s*\|.*\|\s*([^|]*\d{4}[^|]*)$/) ?? l.match(/^#{3,4}\s+(.+?)\s*\|\s*([^|]*\d{4}[^|]*)$/);
    if (!m || (l.startsWith("### ") && hasTitles(i))) continue;
    const [, title, dates] = m;
    const d = dashes(dates.trim());
    // Only the title's words: the middle part is often a location, which sits on many date lines.
    // A title like "CTO" or "VP, UX" has no long word, so its short words count, matched whole (#858).
    const split = title.split(/[\s,()/&]+/).map((w) => w.toLowerCase()).filter(Boolean);
    const words = split.filter((w) => w.length > 3);
    const short = words.length ? [] : split.filter((w) => w.length > 1 && /^[a-z0-9]+$/.test(w));
    const near = (x: string) => words.some((w) => x.includes(w)) || short.some((w) => new RegExp(`\\b${w}\\b`).test(x));
    // A title on its own line over "Company, City | dates" is next to its dates too (walkthrough 12-17). Only when the dates
    // line names the employer: a bare "New York, NY • 2016" line under some other heading is still a guess.
    const withCompany = (x: string) => l.startsWith("#### ") && company.some((w) => x.includes(w));
    const together = lines.some(
      (x, j) => (x.includes(d) || sameDates(x, d)) && (near(x) || (withCompany(x) && [lines[j - 1], lines[j + 1]].some((y) => y !== undefined && !/^\s*[-•*▪●]/.test(y) && near(y)))),
    );
    if (!together) out.push(`The dates ${dates.trim()} weren't next to "${title.trim()}" in your file, so ${BRAND.name} matched them by guess. Check them.`);
  }
  return out;
}

// "2021 - Date" is open too, as WHEN reads it (#1844), so the draft gets "Date" back (#2430).
const OPEN_END = /\b(present|current|now|today|ongoing|(?:to|till|til|until)\s+(?:date|now|present)|(?<=[-–—]\s*)date)\b/i;
const roleDates = (l: string) => l.match(/^(#{3,4}\s.*\|\s*)([^|]*\d{4}[^|]*)$/);
// The company or title a role line starts with, as compared: "### Acme | NYC | 2021 - present" is "acme".
const roleName = (l: string) => l.replace(/^#{3,4}\s+/, "").split("|")[0].trim().toLowerCase();

/**
 * A role the master resume runs to "present" still runs to present in a draft (walkthrough 12-08). Told today's month, the
 * model wrote "2021 – Dec 2026" for "2021 - present", which reads as if the person left this month. A draft role line
 * that starts where an open-ended master role starts and ends this month or this year gets the master's own word back.
 */
export function keepPresent(master: string, draft: string, now = new Date()): string {
  const open: { start: When; word: string; name: string }[] = [];
  const closed: { dates: string; name: string }[] = [];
  for (const l of master.split("\n")) {
    const m = roleDates(l);
    if (!m) continue;
    const w = m[2].match(OPEN_END);
    const first = whens(m[2])[0];
    if (w && first && first !== "now") open.push({ start: first, word: w[0], name: roleName(l) });
    else if (!w) closed.push({ dates: m[2], name: roleName(l) });
  }
  if (!open.length) return draft;
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth() + 1;
  return draft
    .split("\n")
    .map((l) => {
      const m = roleDates(l);
      if (!m) return l;
      const ws = whens(m[2]);
      const end = ws[ws.length - 1];
      if (ws.length < 2 || end === "now" || end.y !== y || (end.m !== null && end.m !== mo)) return l;
      // A closed master role with these dates may be the one this line is (#2274): "Beta | 2021 - 2026" beside "Acme | 2021 -
      // present". By name when one matches; when none does and a closed role has these dates, the line is left as it is.
      const name = roleName(l);
      const starts = open.filter((o) => same(o.start, ws[0]));
      const ended = closed.filter((c) => sameDates(m[2], c.dates));
      const hit = ended.some((c) => c.name === name)
        ? undefined
        : (starts.find((o) => o.name === name) ?? (ended.length ? undefined : starts[0]));
      // The last dash or word between the two dates: "2021 – Dec 2026", "2021 to Dec 2026" (#2263). A hyphen inside an ISO
      // date ("2026-12") is part of the date, not the dash between two (#2431).
      // Nor is one inside a month and year: "Sep-2019 – Dec-2026" (#2462).
      const sep = [...m[2].matchAll(/\s*(?:[–—]|(?<!\b(?:19|20)\d\d|[a-z])-|(?<![a-z])-(?!\d{1,2}\b)|\b(?:to|through|thru|until|till)\b)\s*/gi)].at(-1);
      if (!hit || !sep) return l;
      // A word that brings its own "to" ("to Present", "till date") takes the place of a "to" between the dates, and after a
      // dash goes without it: "Sep 2019 to Present", not "to to Present"; "2019 – date" (#2462).
      const lead = hit.word.match(/^(?:to|till|til|until)\s+/i);
      const before = `${m[1]}${m[2].slice(0, sep.index)}`;
      if (lead && /[a-z]/i.test(sep[0])) return `${before}${sep[0].match(/^\s*/)![0]}${hit.word}`;
      return `${before}${sep[0]}${lead ? hit.word.slice(lead[0].length) : hit.word}`;
    })
    .join("\n");
}
