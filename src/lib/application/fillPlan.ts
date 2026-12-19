import type { ApplicationItemKind } from "@/lib/db/schema";
import { copyIndex } from "./scan";

/** One thing the browser worker puts into the form: an upload, a choice or typed text. */
/** nth: which copy of a repeated label this is ("If yes, please explain" twice), from 0; only set from 1 up (#2084). */
export type FillStep = { prompt: string; required: boolean; itemKind: ApplicationItemKind; kind: "file" | "choice" | "text"; content: string; options?: string[]; file?: string; nth?: number };

type ItemRow = { id: string; kind: ApplicationItemKind; prompt: string; required: boolean; fieldType: string | null; options: string[] | null; approvedVersionId: string | null };

/** Approved versions only, in form order. Optional items the user didn't approve are left blank on the form. */
export function planFill(items: ItemRow[], versions: { id: string; content: string }[], opts: { skipLetter?: boolean } = {}): FillStep[] {
  const out: FillStep[] = [];
  // Counted over every item, approved or not, so the second "If yes, please explain" goes to the second box (#2084).
  const nth = copyIndex(items);
  for (const [n, i] of items.entries()) {
    // Outreach is for the person to send themselves; it is never an application-form field.
    if (i.kind === "outreach") continue;
    // A letter the published form never asked for is for email or referral use; guessing an upload put it in "Transcript" (#1210).
    if (opts.skipLetter && i.kind === "cover_letter") continue;
    const v = versions.find((x) => x.id === i.approvedVersionId);
    if (!v) continue;
    const kind: FillStep["kind"] = i.kind === "resume" || i.kind === "cover_letter" || i.fieldType === "file" ? "file" : i.options?.length ? "choice" : "text";
    out.push({ prompt: i.prompt, required: i.required, itemKind: i.kind, kind, content: v.content, ...(i.options?.length ? { options: i.options } : {}), ...(nth[n] ? { nth: nth[n] } : {}) });
  }
  return out;
}

/**
 * A file label for each upload step, unique per form (#918). Resume and cover letter keep their names; any other upload
 * ("Portfolio", "Writing sample") is named from its prompt, and a repeat gets " 2", " 3", so no upload writes over another.
 * The number rises past any label already handed out, so "Attachment", "Attachment", "Attachment 2" gives
 * "Attachment", "Attachment 2", "Attachment 2 2" rather than two "Attachment 2" (#1378). Non-file steps get null.
 */
export function uploadLabels(steps: Pick<FillStep, "kind" | "itemKind" | "prompt">[]): (string | null)[] {
  const used = new Set<string>();
  return steps.map((s) => {
    if (s.kind !== "file") return null;
    const base =
      s.itemKind === "cover_letter" ? "Cover Letter" : s.itemKind === "resume" ? "Resume" : s.prompt.replace(/[^\p{L}\p{N}\p{M}_ .-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim() || "Document";
    let label = base;
    for (let n = 2; used.has(label.toLowerCase()); n++) label = `${base} ${n}`;
    used.add(label.toLowerCase());
    return label;
  });
}

/**
 * The short forms of country and US state names people and models write (#2032): "USA" and "US" are "United States", "UK"
 * is "United Kingdom", "NY" is "New York". Canadian provinces and territories too: "ON" is "Ontario", "QC" and "Québec" are
 * "Quebec" (#2612); none of their codes is a US state's. The first name in each group is the full one. fill.js carries the same list.
 */
const PLACE_GROUPS = [
  "united states|us|usa|united states of america", "united kingdom|uk|great britain|britain|gb", "united arab emirates|uae", "south korea|korea republic of|republic of korea|korea south",
  "netherlands|holland", "czechia|czech republic", "russia|russian federation", "vietnam|viet nam", "turkey|turkiye|türkiye",
  "alabama|al", "alaska|ak", "arizona|az", "arkansas|ar", "california|ca", "colorado|co", "connecticut|ct", "delaware|de", "florida|fl", "georgia|ga", "hawaii|hi",
  "idaho|id", "illinois|il", "indiana|in", "iowa|ia", "kansas|ks", "kentucky|ky", "louisiana|la", "maine|me", "maryland|md", "massachusetts|ma", "michigan|mi",
  "minnesota|mn", "mississippi|ms", "missouri|mo", "montana|mt", "nebraska|ne", "nevada|nv", "new hampshire|nh", "new jersey|nj", "new mexico|nm", "new york|ny",
  "north carolina|nc", "north dakota|nd", "ohio|oh", "oklahoma|ok", "oregon|or", "pennsylvania|pa", "rhode island|ri", "south carolina|sc", "south dakota|sd",
  "tennessee|tn", "texas|tx", "utah|ut", "vermont|vt", "virginia|va", "washington|wa", "west virginia|wv", "wisconsin|wi", "wyoming|wy",
  "district of columbia|dc|washington dc",
  "alberta|ab", "british columbia|bc", "manitoba|mb", "new brunswick|nb", "newfoundland and labrador|nl|newfoundland", "nova scotia|ns", "ontario|on",
  "prince edward island|pe|pei", "quebec|qc|pq|québec", "saskatchewan|sk", "northwest territories|nt", "nunavut|nu", "yukon|yt|yukon territory",
];
const PLACES = new Map(PLACE_GROUPS.flatMap((g) => g.split("|").map((n) => [n, g.split("|")[0]] as const)));

/**
 * The full name of the place an answer or option names, lowercase, or null. A short form counts only in capitals or with
 * dots ("NY", "U.S."), so "us", "me", "or" and "in" stay words. "The Netherlands" is "Netherlands".
 */
export const placeOf = (t: string): string | null => {
  // A flag and a dial code are not part of it: "🇺🇸 United States (+1)" and "+1 United States" are United States (#2741).
  const raw = t.replace(/[*✱\u{1F1E6}-\u{1F1FF}]/gu, "").trim().replace(/^\(?\+\d{1,4}\)?\s+|\s*\(?\+\d{1,4}\)?$/g, "");
  const key = raw.toLowerCase().replace(/\./g, "").replace(/[,()]/g, " ").replace(/^the\s+/, "").replace(/\s+/g, " ").trim();
  if (key.length <= 3 && !raw.includes(".") && raw !== raw.toUpperCase()) return null;
  return PLACES.get(key) ?? null;
};

/** The full name to type into a list that loads its options as you type: "USA" is "United States" (#2032). */
export const placeName = (t: string): string | null => {
  const p = placeOf(t);
  return p && p.replace(/\b(?!(?:of|and)\b)\w/g, (c) => c.toUpperCase());
};

/**
 * a starts b and ends on a word boundary there: "no" starts "no, thanks" but not "none" (#632). A blank option starts nothing
 * (#722). "#" and "+" are part of a name, so "c" starts neither "c#" nor "c++" (#1939). fill.js carries the same rule.
 */
const startsWord = (a: string, b: string) => !!a && b.startsWith(a) && (b.length === a.length || /[^\w#+]/.test(b[a.length]) || /\W/.test(a[a.length - 1]));

/**
 * An option or answer as compared: a required mark ("Yes*") is not part of it (#1061), and curly quotes match straight
 * ones, so "I don't wish to answer" lands on "I don’t wish to answer" (#1255). An en or em dash, spaced or not, is a
 * hyphen: "Yes - I am authorized" lands on "Yes – I am authorized" or "Yes—I am authorized" (#1277). Latin accents don't
 * count, so "Sao Paulo" lands on "São Paulo" and "Montreal" on "Montréal"; other scripts keep their marks (#2737). fill.js carries the same rule.
 */
// A flag is not part of it, so "Ireland" is "🇮🇪 Ireland" (#2741).
const normChoice = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/[*✱\u{1F1E6}-\u{1F1FF}]/gu, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s*[‐‑‒–—―-]\s*/g, " - ").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The whole text with spaces, hyphens, dashes, apostrophes and dots gone, so "Full time" is "Full-time", "Onsite" is
 * "On-site" and "Bachelors" is "Bachelor's" (#1518). Only ever compared whole, so "No" still never matches "None".
 */
// A separator between two digits stays as a mark: "1-2" is a range, never "12", and "1.5" is never "15" (#1549).
// A last word "degree" is not part of it, so "Bachelors" is "Bachelor's Degree" and "Master's degree" is "Masters" (#2522).
// "&" is "and", so "Research and Development" is "Research & Development" (#2739).
// A short title word is the long one, so "VP" is "Vice President" and "Sr. Director" is "Senior Director" (#2744).
const TITLE_WORDS: Record<string, string> = { sr: "senior", jr: "junior", vp: "vice president", svp: "senior vice president", evp: "executive vice president", avp: "assistant vice president" };
const longTitles = (t: string) => t.replace(/\b(sr|jr|vp|svp|evp|avp)\b\.?/g, (_, w: string) => TITLE_WORDS[w]);
const compactChoice = (t: string) => longTitles(normChoice(t)).replace(/\s*&\s*/g, " and ").replace(/(\S)\s+degree$/, "$1").replace(/(\d)[\s'".-]+(?=\d)/g, "$1~").replace(/[\s'".-]+/g, "");

/**
 * The form option an answer names, compared whole the way the filler does: case, a required mark, curly quotes, dashes
 * and "Full time" vs "Full-time" aside. No prefix match, so "No" is never "None". The drafter and saved answers use it,
 * so an answer the filler would land isn't thrown away first (#1524).
 */
export const sameOption = (answer: string, options: string[]): string | undefined => {
  const a = normChoice(answer);
  if (!a) return undefined;
  const place = placeOf(answer);
  return (
    options.find((o) => normChoice(o) === a) ??
    options.find((o) => !!compactChoice(o) && compactChoice(o) === compactChoice(answer)) ??
    // "USA" is the option "United States", "NY" is "New York" (#2032).
    (place ? options.find((o) => placeOf(o) === place) : undefined) ??
    // "7" is the option "6-9 years" (#2282).
    options[inRange(answer, options)] ??
    // "PhD" is the option "Doctorate (PhD)" (#2626).
    options[degreeOption(answer, options)] ??
    // "Immediately" is the option "ASAP" (#2632).
    options[sameMeaning(answer, options)] ??
    // "LinkedIn" is the option "Job board (LinkedIn, Indeed)" (#2634).
    options[listedIn(answer, options)]
  );
};

/**
 * The one option whose range holds a plain number answer: "7 years" is "6-9 years", "12" is "10+ years" or "10 or more
 * years", "0.5" is "Less than 1 year" (#2282) or "1 year or less" (#2331). The units must agree when both name one, so "2 weeks" is never "1-2
 * months", and only one option may hold it: "10" on a list with "6-10" and "10+" picks nothing. "12" is still never "1-2"
 * (#1549). An answer that is a band picks the option naming the same band: "3 to 5 years" is "3-5 years" (#2447).
 * A percentage is a unit too: "50%" is "26-50%", and when bands nest the tightest wins, so "25%" is "Up to 25%" (#2446).
 * With no option naming the same band, an answer band held whole by one option picks it: "15+ years" is "10+ years" (#2486).
 * "Within 2 weeks" is up to 2 weeks, so a "2 weeks" notice picks it (#2583).
 * A unit cut short with a dot reads as the unit, so "5 years" is "3-5 yrs." (#2658).
 * A trailing "notice" is not part of the option, so "Two weeks" and "14 days" are "2 weeks notice" (#2659).
 * fill.js carries the same rule.
 */
export function inRange(answer: string, labels: string[]): number {
  const UNIT = /\b(years?|yrs?|months?|mos?|weeks?|wks?|days?|hours?|hrs?|percent)\b/;
  // Months and weeks in a year, to read a number against a band in another of these units (#2517). Days and weeks convert
  // exactly, so "14 days" is "2 weeks" (#2523), but days never become years. Hours and percent never convert. Between
  // months and weeks a month is 4 weeks, as notice-period lists count it, so "1 month" is "4 weeks" and "4 weeks" is "1 month"
  // (#2560), and between days and months a month is 30 days, so "30 days" is "1 month" and "2 months" is "60 days" (#2708).
  const PER_YEAR: Record<string, number> = { y: 1, m: 12, w: 52 };
  const per = (from: string, to: string) =>
    from === "d" && to === "w" ? 1 / 7 : from === "w" && to === "d" ? 7 : from === "m" && to === "w" ? 4 : from === "w" && to === "m" ? 1 / 4 : from === "d" && to === "m" ? 1 / 30 : from === "m" && to === "d" ? 30 : PER_YEAR[from] && PER_YEAR[to] ? PER_YEAR[to] / PER_YEAR[from] : 0;
  // Pay bands: "$150,000", "$125k" and "150000 USD" are plain numbers, so "$150,000" is "$150,000 - $199,999" (#2322).
  // Pounds, euros and Canadian and Australian dollars read the same way, and the currency is kept to compare (#2332).
  const CURRENCIES: [string, RegExp][] = [
    ["cad", /\bcad\b\s?|\bca?\$\s?/g],
    ["aud", /\baud\b\s?|\bau?\$\s?/g],
    ["gbp", /\bgbp\b\s?|£\s?/g],
    ["eur", /\beur\b\s?|€\s?/g],
    ["usd", /\busd\b\s?|(?:\bus)?\$\s?/g],
  ];
  const money = (t: string) => {
    let cur = null as string | null;
    for (const [code, re] of CURRENCIES)
      t = t.replace(re, () => {
        cur ??= code;
        return "";
      });
    // Euros write a dot between thousands and a comma before cents: "€70.000", "70.000,00 €" (#2332).
    if (cur === "eur") t = t.replace(/(\d)\.(?=\d{3}\b)/g, "$1").replace(/(\d),(?:00|-{1,2})(?!\d)/g, "$1");
    const text = t
      .replace(/(\d),(?=\d{3}\b)/g, "$1")
      // "$100-125k" is 100k to 125k: a "k" on the top end only counts for both (#2386).
      .replace(/(?<![\d.])(\d+(?:\.\d+)?)(\s?(?:-|–|to|and)\s?)(?=\d+(?:\.\d+)?\s?k\b)/g, "$1k$2")
      .replace(/(\d+(?:\.\d+)?)\s?k\b/g, (_, d: string) => String(Math.round(Number(d) * 1000)))
      .replace(/(\d)\.0+\b/g, "$1");
    return { text, cur };
  };
  // "<1 year", "> $150,000", "≤ 2 years" and "≥ 6 years" are the words less than, more than, at most and at least (#2370).
  const comparator = (t: string) =>
    t
      .replace(/^(?:<=|=<|≤)\s*/, "at most ")
      .replace(/^(?:>=|=>|≥)\s*/, "at least ")
      .replace(/^<\s*/, "less than ")
      .replace(/^>\s*/, "more than ");
  // "About 4 years", "approximately 7", "~4 years" and "7 years or so" are the number itself (#2487). Not "nearly" or "almost",
  // which sit just under it.
  const hedged = (t: string) =>
    t.replace(/^(?:about|around|approximately|approx\.?|roughly|circa|ca\.|c\.|~|≈)\s*(?=[$£€]?\d)/, "").replace(/(\d[^,;]*?)\s*,?\s*(?:approx\.?|approximately|or so)$/, "$1");
  // "One to three years", "Five or more years": number words in an option or answer are the number (#2516). "Twenty-five"
  // and "twenty five" are 25.
  // "Less than a year", "Under a year", "An hour": "a" or "an" before a unit is 1 (#2521). Not after a number, so "$60,000 a
  // year" stays a pay per year.
  const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const words = (t: string) =>
    t
      .replace(/(?<!\S*\d\S*\s+)\ban?\s+(?=(?:years?|yrs?|months?|mos?|weeks?|wks?|days?|hours?|hrs?)\b)/g, "1 ")
      .replace(new RegExp(String.raw`\b(${TENS.join("|")})(?:\s*-\s*|\s+)(${ONES.slice(1, 10).join("|")})\b`, "g"), (_: string, a: string, b: string) => String(20 + 10 * TENS.indexOf(a) + ONES.indexOf(b)))
      .replace(new RegExp(String.raw`\b(${[...ONES, ...TENS].join("|")})\b`, "g"), (w: string) => String(ONES.includes(w) ? ONES.indexOf(w) : 20 + 10 * TENS.indexOf(w)));
  // A level name with its band in brackets, "Senior (8+ years)" or "Entry level (less than a year)", is that band (#2622).
  const bracketed = (t: string) => t.match(/^[^()\d]*\(([^()]*\d[^()]*)\)$/)?.[1].trim() ?? t;
  const read = (t: string) => {
    const { text: raw, cur } = money(comparator(hedged(bracketed(words(normChoice(t))))).replace(/\s+(?:of\s+)?(?:[a-z]+\s+)?experience$/, "").replace(/(?:'s?)?\s+notice(?:\s+period)?$/, "").replace(/\b(?:per annum|p\.?a\.?|annually|yearly)$/, "per year"));
    // "50%", "50 %" and "50 percent" are 50 with the unit percent, so "50%" is "26-50%" (#2446).
    const s = raw.replace(/\s*%|\bper ?cent(?:age)?\b/g, " percent ");
    const u = s.match(UNIT)?.[1];
    return { cur, unit: u ? u[0] : null, text: s.replace(new RegExp(UNIT.source + String.raw`\.?`, "g"), " ").replace(/\s+/g, " ").trim().replace(/\s*(?:per|a|\/)$/, "") };
  };
  const N = String.raw`(\d+(?:\.\d+)?)`;
  // The band a text names: its low and high ends and whether each is in it. "<1" is below 1, "10+" is 10 and up.
  type Band = { lo: number; hi: number; loIn: boolean; hiIn: boolean };
  const band = (t: string): Band | null => {
    let m: RegExpMatchArray | null;
    if ((m = t.match(new RegExp(`^(?:between )?${N} ?(?:-|to|and) ?${N}$`)))) return { lo: +m[1], hi: +m[2], loIn: true, hiIn: true };
    if ((m = t.match(new RegExp(`^${N} ?(?:\\+|or more|or above|or over|and (?:above|up|over|more)|plus)$`)))) return { lo: +m[1], hi: Infinity, loIn: true, hiIn: false };
    if ((m = t.match(new RegExp(`^(?:more than|over|greater than|above) ${N}$`)))) return { lo: +m[1], hi: Infinity, loIn: false, hiIn: false };
    if ((m = t.match(new RegExp(`^(?:less than|under|fewer than|below) ${N}$`)))) return { lo: -Infinity, hi: +m[1], loIn: false, hiIn: false };
    if ((m = t.match(new RegExp(`^(?:up to|at most|within) ${N}$`)))) return { lo: -Infinity, hi: +m[1], loIn: false, hiIn: true };
    if ((m = t.match(new RegExp(`^(?:at least|minimum|min) ${N}$`)))) return { lo: +m[1], hi: Infinity, loIn: true, hiIn: false };
    // "1 year or less", "2 years or fewer", "$100,000 and under" (#2331).
    if ((m = t.match(new RegExp(`^${N} ?(?:or|and) (?:less|fewer|under|below)$`)))) return { lo: -Infinity, hi: +m[1], loIn: false, hiIn: true };
    return null;
  };
  const a = read(answer);
  const num = /^\d+(?:\.\d+)?$/.test(a.text);
  const ab = num ? null : band(a.text);
  if (!num && !ab) return -1;
  const n = Number(a.text);
  // An answer that is itself a band picks the option that names the same band in other words: "Less than 1 year" is
  // "<1 year", "3 to 5 years" is "3-5 years" (#2447). Ends that differ only in whether they count still match, so "More
  // than 10 years" is "10+ years", but only when no option names the band exactly. "7+ years" is never "6-9 years".
  const same = (b: Band, exact: boolean) => b.lo === ab!.lo && b.hi === ab!.hi && (!exact || (b.loIn === ab!.loIn && b.hiIn === ab!.hiIn));
  // An answer band wholly inside one option's band: "15+ years" and "12-15 years" are "10+ years" (#2486). An end the
  // option leaves out can't hold an end the answer keeps, so "More than 10" is inside "10+" but "10+" is not inside "More than 10".
  const inside = (b: Band) =>
    (b.lo < ab!.lo || (b.lo === ab!.lo && (b.loIn || !ab!.loIn))) && (ab!.hi < b.hi || (ab!.hi === b.hi && (b.hiIn || !ab!.hiIn)));
  type Mode = "exact" | "same" | "inside";
  const holds = (label: string, mode: Mode, conv = false): Band | null => {
    const l = read(label);
    if (!conv && a.unit && l.unit && a.unit !== l.unit) return null;
    // The second pass: a number in months or weeks on a band in years, or the reverse. "6 months" is 0.5 years (#2517).
    if (conv && !(a.unit && l.unit && a.unit !== l.unit && per(a.unit, l.unit))) return null;
    const v = conv ? n * per(a.unit!, l.unit!) : n;
    // "$80,000" never lands on a pound band (#2332).
    if (a.cur && l.cur && a.cur !== l.cur) return null;
    const b = band(l.text);
    if (ab) return b && (mode === "inside" ? inside(b) : same(b, mode === "exact")) ? b : null;
    if (!b) return (conv ? l.text !== "" && Number(l.text) === v : l.text === a.text) ? { lo: v, hi: v, loIn: true, hiIn: true } : null;
    return (v > b.lo || (b.loIn && v === b.lo)) && (v < b.hi || (b.hiIn && v === b.hi)) ? b : null;
  };
  const pick = (mode: Mode, conv = false) => {
    const hits = labels.flatMap((l, i) => {
      const b = holds(l, mode, conv);
      return b ? [{ i, b }] : [];
    });
    // When bands nest, the tightest wins: "25%" is "Up to 25%", not "Up to 50%" (#2446). Bands that only overlap, or
    // name the same span, still pick nothing, so "10" on "6-10" and "10+" stays blank.
    const inner = hits.filter((h) => hits.every((o) => o.b.lo <= h.b.lo && h.b.hi <= o.b.hi));
    return inner.length === 1 ? inner[0].i : -1;
  };
  const hit = pick(ab ? "exact" : "same");
  // A plain number no option holds in its own unit tries the options in another unit: "18 months" is "1-2 years" (#2517).
  if (!ab) return hit >= 0 ? hit : pick("same", true);
  if (hit >= 0) return hit;
  const loose = pick("same");
  return loose >= 0 ? loose : pick("inside");
}

/**
 * Which option labels to tick on a "select any that apply" question (#165). One answer per line.
 * Exact text first, then the same text spelled with or without hyphens and spaces (#1518), then a prefix match either way, so a long label cut short in the answer still lands.
 * Prefixes stop at a word boundary and the closest length wins, so "None" is "None of the above", not "No" (#632). An
 * answer that starts two or more options picks none of them (#2602), unless only one of them ends the name where the
 * answer ends: "New York" is "New York, NY" beside "New York Mills, MN" (#2639).
 * Last, the one option that is the answer in other spacing plus a bracket note: "Full-time" is "Full Time (40 hrs)" (#2660).
 * "Contract" never starts "Contract-to-hire" (#2726).
 */
export function pickOptions(content: string, options: string[] = []): string[] {
  const norm = normChoice;
  // "Contract" does not start "Contract-to-hire", nor "Temp" "Temp-to-perm": an "X-to-Y" name is another answer (#2726).
  const starts = (a: string, b: string) => startsWord(a, b) && !b.slice(a.length).startsWith(" - to - ");
  const out: string[] = [];
  for (const part of content.split(/\n+/).map((t) => t.trim()).filter(Boolean)) {
    const p = norm(part);
    // Two or more options that go on past the answer make it ambiguous: "London" starts "London, England" and "London,
    // Ontario", "No" starts "No, I won't" and "No, but I will". Then only an option the answer itself goes on past counts (#2602).
    const longer = options.filter((o) => norm(o) !== p && starts(p, norm(o)));
    // Of those, the one whose name ends where the answer ends, with a comma, dash or bracket after it, is the answer:
    // "New York" is "New York, NY" beside "New York Mills, MN", but "London" beside "London, England" and "London, Ontario" is still neither (#2639).
    const ended = longer.filter((o) => /^(?:,| - |\s*\()/.test(norm(o).slice(p.length)));
    const near = options
      .filter((o) => (longer.length < 2 ? starts(p, norm(o)) : ended.length === 1 && o === ended[0]) || starts(norm(o), p))
      .sort((a, b) => Math.abs(norm(a).length - p.length) - Math.abs(norm(b).length - p.length));
    // "Full-time" is "Full Time (40 hrs)": other spacing plus a bracket note, when one option alone says it (#2660).
    const noted = options.filter((o) => /\)$/.test(norm(o)) && !!compactChoice(part) && compactChoice(norm(o).replace(/\s*\([^()]*\)$/, "")) === compactChoice(part));
    const hit = options.find((o) => norm(o) === p) ?? options.find((o) => !!compactChoice(o) && compactChoice(o) === compactChoice(part)) ?? near[0] ?? (noted.length === 1 ? noted[0] : undefined);
    const label = hit ?? (options.length ? null : part);
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

// A whole option that says yes or no, in English or the form's own language (#2589, #2627). fill.js carries the same.
// A consent option says it too: "I agree", "Accept", "I consent" are yes; "I do not agree", "Disagree", "Decline" are no (#2646).
const YES_WORD = /^(?:y|true|oui|ja|s[ií]|s[iì]|sim|tak|(?:i )?(?:agree|accept|consent|acknowledge|understand)|agreed|accepted)[.!]?$/;
const NO_WORD = /^(?:n|false|non|nein|nee|nej|n[aã]o|nie|(?:i )?(?:do not|don't) (?:agree|accept|consent|acknowledge|understand)|(?:i )?(?:disagree|decline)|declined)[.!]?$/;
// A long consent option: "I consent to Deliveroo retaining my CV", "I do not agree to the terms" (#2650), and "I have read
// and agree", "I have read and understood the privacy policy" (#2709).
const LONG_YES = /^(?:i )?(?:(?:have )?read,? and )?(?:agree|accept|consent|acknowledge|understand|understood)\b/;
const LONG_NO = /^(?:i )?(?:(?:do not|don't) (?:agree|accept|consent|acknowledge|understand)|disagree|decline)\b/;

/**
 * The one long consent option a "Yes" or "No" means, or -1 (#2650): "Yes" is "I consent to X retaining my CV" beside
 * "I do not consent". Only when exactly one option says each side, so a list of statements never gets a pick. A plain "No"
 * is the no side when no option says it at length: "I have read and understand" beside "No" (#2709).
 */
export function consentOption(answer: string, labels: string[]): number {
  const a = normChoice(answer);
  if (a !== "yes" && a !== "no") return -1;
  const longNo = labels.flatMap((l, i) => (LONG_NO.test(normChoice(l)) ? [i] : []));
  const no = longNo.length ? longNo : labels.flatMap((l, i) => (/^no[.!]?$/.test(normChoice(l)) || NO_WORD.test(normChoice(l)) ? [i] : []));
  const yes = labels.flatMap((l, i) => (LONG_YES.test(normChoice(l)) && !no.includes(i) ? [i] : []));
  if (yes.length !== 1 || no.length !== 1) return -1;
  return a === "yes" ? yes[0] : no[0];
}

// Contract work in any of its words (#2722). In SAME_MEANING, and pickOne keeps a contract answer off "Contract-to-hire" (#2726).
const CONTRACT = /^(?:contract(?:or)?|freelancer?|independent contractor|(?:contract(?:or)?|freelancer?) ?(?:\/|&| - | or | and ) ?(?:contract(?:or)?|freelancer?)|contract (?:role|position|work|job|basis)|1099(?: contract(?:or)?)?)$/;

// Whole answers and options that say the same thing in other words (#2632). Dots and a closing "!" aside, so "A.S.A.P." is
// "ASAP". fill.js carries the same list.
const SAME_MEANING: RegExp[] = [
  // Start now: "Immediately", "Immediate", "ASAP", "As soon as possible", "Right away", "Now", "Available immediately".
  /^(?:immediate(?:ly)?(?: available| start)?|asap|as soon as possible|right away|now|available (?:immediately|now|right away)|(?:can )?start (?:immediately|now|right away))$/,
  // A decline in any of its words: "Prefer not to say", "I don't wish to answer", "Decline to self-identify", "I'd rather not
  // say", "Choose not to disclose", "Decline" (#2644). EEO questions have their own list in eeo.ts.
  /^(?:(?:i(?:'d| would)? )?(?:prefer not to|rather not|choose not to|(?:do not|don't) (?:wish|want) to|decline to|wish not to)(?: (?:say|answer|disclose|respond|specify|state|share|provide|identify|self ?(?: - )?identify))?(?: this(?: information)?)?|declined?|no answer|undisclosed|not disclosed)$/,
  // Fully remote: "Remote", "Fully remote", "100% remote", "Remote only", "Work from home", "WFH" (#2633).
  /^(?:(?:fully|100 ?%|all|completely) remote|remote(?: only| work)?|work(?:ing)? (?:from|at) home|wfh)$/,
  // In the office: "On-site", "Onsite", "In office", "In-person", "Office-based", "In the office" (#2633).
  /^(?:on ?(?: - )?site|in ?(?: - )?office|in the office|in ?(?: - )?person|office ?(?: - )?based|office)$/,
  // A US time zone in any of its names: "ET", "EST", "Eastern", "Eastern Time (ET)", "Eastern Standard Time", "US/Eastern",
  // "America/New_York", "Eastern (UTC-5)", "(GMT-05:00) Eastern Time (US & Canada)". The same for Central, Mountain, Pacific,
  // Alaska and Hawaii (#2640).
  /^(?:\((?:utc|gmt) ?- ?0?(?:5|4)(?::00)?\) ?)?(?:(?:us ?\/ ?)?eastern(?: (?:standard |daylight )?time)?(?: zone)?|e[sd]?t|america\/new_york)(?: ?\((?:e[sd]?t|(?:utc|gmt) ?- ?0?(?:5|4)(?::00)?|us (?:&|and) canada)\))?$/,
  /^(?:\((?:utc|gmt) ?- ?0?(?:6|5)(?::00)?\) ?)?(?:(?:us ?\/ ?)?central(?: (?:standard |daylight )?time)?(?: zone)?|c[sd]?t|america\/chicago)(?: ?\((?:c[sd]?t|(?:utc|gmt) ?- ?0?(?:6|5)(?::00)?|us (?:&|and) canada)\))?$/,
  /^(?:\((?:utc|gmt) ?- ?0?(?:7|6)(?::00)?\) ?)?(?:(?:us ?\/ ?)?mountain(?: (?:standard |daylight )?time)?(?: zone)?|m[sd]?t|america\/denver)(?: ?\((?:m[sd]?t|(?:utc|gmt) ?- ?0?(?:7|6)(?::00)?|us (?:&|and) canada)\))?$/,
  /^(?:\((?:utc|gmt) ?- ?0?(?:8|7)(?::00)?\) ?)?(?:(?:us ?\/ ?)?pacific(?: (?:standard |daylight )?time)?(?: zone)?|p[sd]?t|america\/los_angeles)(?: ?\((?:p[sd]?t|(?:utc|gmt) ?- ?0?(?:8|7)(?::00)?|us (?:&|and) canada)\))?$/,
  /^(?:\((?:utc|gmt) ?- ?0?(?:9|8)(?::00)?\) ?)?(?:(?:us ?\/ ?)?alaska(?: (?:standard |daylight )?time)?(?: zone)?|ak[sd]?t|america\/anchorage)(?: ?\((?:ak[sd]?t|(?:utc|gmt) ?- ?0?(?:9|8)(?::00)?|us (?:&|and) canada)\))?$/,
  /^(?:\((?:utc|gmt) ?- ?0?(?:10)(?::00)?\) ?)?(?:(?:us ?\/ ?)?hawaii(?:an)?(?: - aleutian)?(?: (?:standard |daylight )?time)?(?: zone)?|h[sd]?t|pacific\/honolulu)(?: ?\((?:h[sd]?t|(?:utc|gmt) ?- ?0?(?:10)(?::00)?|us (?:&|and) canada)\))?$/,
  // A referral in any of its words: "Referral", "Employee referral", "Referred by an employee", "Friend referral" (#2683).
  /^(?:(?:(?:employee|staff|internal|friend|colleague|personal|team member) )?referral(?: (?:from|by) (?:an? |my )?(?:employee|friend|colleague|current employee|team member))?|referred(?: by (?:an? |my )?(?:employee|friend|colleague|current employee|team member))?)$/,
  // The employer's own site: "Company website", "Careers page", "Career site", "Our website", "Corporate website" (#2683).
  /^(?:(?:the |our )?(?:company(?:'s)?|corporate|employer(?:'s)?) (?:website|web site|site|careers? (?:page|site|website|portal))|(?:the |our )?careers? (?:page|site|website|portal)|our (?:website|web site|site))$/,
  // A US citizen in any of its words: "US citizen", "U.S. Citizen", "I am a US citizen", "United States citizen", "American
  // citizen", "Citizen of the United States" (#2720). Not "U.S. Citizen or Permanent Resident", nor "Non-US citizen".
  /^(?:(?:i am|i'm) (?:an? )?)?(?:(?:us|u s|usa|united states|american) citizen(?:ship)?|citizen of the (?:us|u s|usa|united states(?: of america)?))$/,
  // Not applicable in any of its words: "N/A", "Not applicable", "Does not apply" (#2721). A bare "NA" stays out: on a region
  // list it is North America.
  /^(?:n ?\/ ?a|not applicable|(?:does not|doesn't) apply)$/,
  // Contract work in any of its words: "Contract", "Contractor", "Freelance", "Contractor / Freelance", "Contract or freelance",
  // "Independent contractor", "1099" (#2722). Not "Contract-to-hire" or "Temp-to-perm", which are another answer.
  // An internship, a temp job and a permanent one, short or long: "Intern" is "Internship", "Temp" is "Temporary", "Perm" is
  // "Permanent" (#2745). Whole only, so "Permanent" is never "Permanent resident" and "Temp" never "Temp-to-perm".
  /^(?:intern|internship)(?: (?:role|position|program|programme))?$/,
  /^(?:temp|temporary)(?: (?:role|position|job|work|employment|basis))?$/,
  /^(?:perm|permanent)(?: (?:role|position|job|employment|basis))?$/,
  CONTRACT,
];

// "Contract-to-hire", "Contract to perm", "Temp-to-perm", "Temporary to permanent": a trial that turns into a job, not contract work (#2726).
const TO_HIRE = /^(?:contract|temp(?:orary)?) ?(?: - )?to ?(?: - )?(?:hire|perm(?:anent)?)\b/;
const isContract = (t: string) => CONTRACT.test(normChoice(t).replace(/[.!]/g, "").trim());

/**
 * The one option that says what the answer says in other words, or -1: "Immediately" is "ASAP" or "Available immediately"
 * (#2632), "Remote" is "Fully remote" and "On-site" is "In office" (#2633), "ET" is "Eastern Time" (#2640), "Prefer not to say" is
 * "I don't wish to answer" (#2644), "Referral" is "Employee referral" and "Company website" is "Careers page" (#2683), "US citizen" is "Citizen of the United States" (#2720), "Not applicable" is "N/A" (#2721), "Contract" is "Contractor / Freelance" (#2722), "Temp" is "Temporary" (#2745). Whole
 * answer and whole option only, and only one option may say it.
 */
export function sameMeaning(answer: string, labels: string[]): number {
  const plain = (t: string) => normChoice(t).replace(/[.!]/g, "").trim();
  const group = SAME_MEANING.find((re) => re.test(plain(answer)));
  if (!group) return -1;
  const hits = labels.flatMap((l, i) => (group.test(plain(l)) ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

/**
 * A city folded the way dedupe folds it (#1830, #2298): the part before a comma or bracket, "NYC" and "New York City" as
 * "new york", "SF" as "san francisco", "St."/"Ft."/"Mt." spelled out, and a leading "Greater" or trailing "Metro Area" or
 * "Bay Area" gone. fill.js carries the same.
 */
export function cityKey(t: string, strict = false): string {
  // A bracket note goes. On the answer (strict), what follows a comma must be a state or country, so "Yes, but not now" is no city.
  const [head, ...tail] = t.replace(/\s*\([^()]*\)\s*$/, "").split(",");
  if (strict && tail.some((x) => !placeOf(x))) return "";
  const c = normChoice(head).replace(/\./g, "").replace(/\s+/g, " ").trim();
  const m = c === "bay area" ? c : c.replace(/^greater (?=\S)/, "").replace(/(?<=\S) (?:bay area|(?:metropolitan|metro) area|metropolitan|metro|area)$/, "");
  return m
    .replace(/^(?:nyc|new york city)$/, "new york")
    .replace(/^sf$/, "san francisco")
    .replace(/^st (?=\S)/, "saint ")
    .replace(/^ft (?=\S)/, "fort ")
    .replace(/^mt (?=\S)/, "mount ");
}

/**
 * The one option naming the answer's city, however either writes it, or -1 (#2733): "New York, NY" is "New York City" and
 * "NYC", "San Francisco, CA" is "SF Bay Area". Two options with that city pick nothing.
 */
export function cityOption(answer: string, labels: string[]): number {
  const a = cityKey(answer, true);
  if (a.length < 3) return -1;
  const hits = labels.flatMap((l, i) => (cityKey(l) === a ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

/**
 * The one option whose parentheses list the answer as a whole item, or -1: "LinkedIn" is "Job board (LinkedIn, Indeed,
 * etc.)" and "Indeed" is "Online job board (e.g. Indeed, Glassdoor)" (#2634). Two options listing it pick nothing, and a
 * short answer like "Yes", "No" or "Other" never counts. A slash joins items the same way outside brackets, so
 * "Permanent resident" is "Green Card Holder / Permanent Resident" (#2638).
 */
export function listedIn(answer: string, labels: string[]): number {
  const a = normChoice(answer).replace(/\.$/, "");
  if (a.length < 3 || /^(?:yes|no|other|others|none|n\/a|all|any|both)$/.test(a)) return -1;
  const items = (l: string) =>
    [...normChoice(l).matchAll(/\(([^()]*)\)/g)]
      .flatMap((m) => m[1].replace(/^(?:e\.?g\.?|i\.?e\.?|such as|including|incl\.?|like)[\s,:]*/, "").split(/\s*(?:[,;/]|\bor\b|\band\b)\s*/))
      .map((t) => t.replace(/\b(?:etc|and more|and others)\.?$/, "").replace(/\.+$/, "").trim())
      .filter(Boolean);
  // "Green Card Holder / Permanent Resident": each side of a slash outside brackets is an item (#2638).
  const sides = (l: string) => {
    const parts = normChoice(l).replace(/\([^()]*\)/g, " ").split("/");
    return parts.length > 1 ? parts.map((t) => t.replace(/\.+$/, "").trim()).filter(Boolean) : [];
  };
  const hits = labels.flatMap((l, i) => (items(l).includes(a) || sides(l).includes(a) ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

// Generic degree names by level. Named degrees (MBA, MFA, JD, MD) have no level here, so a Master's never lands on MBA (#2626);
// NAMED_DEGREES reads them on the answer side (#2682).
// High school and associate count as levels too, so "High school diploma" is "High School or equivalent" and "Associate's
// degree" is "Associate Degree" (#2645).
const DEGREE_LEVELS: [string, RegExp][] = [
  ["highschool", /^(?:highschool|ged)$/],
  ["associate", /^(?:associate'?s?|aa|aas)$/],
  ["bachelor", /^(?:bachelor'?s?|ba|bs|bsc)$/],
  ["master", /^(?:master'?s?|ma|ms|msc)$/],
  ["doctorate", /^(?:doctorate|doctoral|phd|dphil)$/],
];
// A degree not held yet is not the degree: "PhD candidate", "Master's student", "Some college".
const DEGREE_UNFINISHED = /\b(?:candidate|student|pursuing|in progress|incomplete|ongoing|expected|some|currently|enrolled|abd)\b/;

// Named degrees by level, read on the answer side only (#2682): "MBA" picks "Master's Degree" and "BFA" picks "Bachelor's". An
// option is still read by DEGREE_LEVELS alone, so a "Master's" answer never lands on an "MBA" option. JD and MD stay out:
// forms file them under Doctorate or under Professional.
const NAMED_DEGREES: [string, RegExp][] = [
  ["bachelor", /^(?:bfa|bba|beng|barch|bed|bdes|btech|bcom|bmus|bsn)$/],
  ["master", /^(?:mba|mfa|meng|mph|mpa|msw|med|march|mdes|mtech|mps|mhci|mpp|msn)$/],
  ["doctorate", /^(?:edd|psyd|dba|dnp)$/],
];

/**
 * The one degree level a text names: "PhD" and "Doctorate (PhD)" are doctorate, "BS/BA" is bachelor (#2626), "GED" is high
 * school (#2645). With named set, a named degree counts too: "MBA" is master (#2682).
 */
export function degreeOf(t: string, named = false): string | null {
  // "High school", "Secondary school" and "HS diploma" are one word here; "Post-secondary" is not high school (#2645).
  const s = normChoice(t)
    .replace(/\./g, "")
    .replace(/\bpost ?(?: - )?secondary\b/g, "postsecondary")
    .replace(/\b(?:high ?school|secondary(?: school)?|hs(?= diploma\b))\b/g, "highschool");
  if (DEGREE_UNFINISHED.test(s)) return null;
  const known = named ? [...DEGREE_LEVELS, ...NAMED_DEGREES] : DEGREE_LEVELS;
  const levels = new Set(s.split(/[^a-z']+/).flatMap((w) => known.filter(([, re]) => re.test(w)).map(([k]) => k)));
  return levels.size === 1 ? [...levels][0] : null;
}

/**
 * The one option at the answer's degree level, on a list that names two or more levels, or -1. "PhD" is "Doctorate (PhD)",
 * "Bachelor's degree" is "BS/BA" (#2626). A list with two options at that level ("Bachelor of Arts", "Bachelor of Science")
 * picks nothing, and a state list ("MA", "MS") is no degree list.
 */
export function degreeOption(answer: string, labels: string[]): number {
  const want = degreeOf(answer, true);
  if (!want) return -1;
  const levels = labels.map((l) => degreeOf(l));
  if (new Set(levels.filter(Boolean)).size < 2) return -1;
  const hits = levels.flatMap((l, i) => (l === want ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

/**
 * A dropdown's empty first option: blank, "Select...", "-- Select --", "Please select", "Choose one" (#2735).
 * extension/firefox/fill.js carries the same.
 */
const PLACEHOLDER = /^(?:(?:please )?(?:select|choose|pick)(?: (?:one|an? \w+|your \w+(?: \w+)?))?)?$/;
export const isPlaceholder = (label: string) => PLACEHOLDER.test(normChoice(label).replace(/^[-.…\s]+|[-.…:\s]+$/g, ""));

/**
 * The option on a numbered scale whose words are the answer, or -1 (#2731): "Expert" is "4 - Expert" and "Advanced" is
 * "3. Advanced". Only when every option starts with its own number and a dash, dot, colon or bracket, so a list where
 * some options happen to start with a number is left alone. A dropdown's placeholder ("Select...", blank) is left out
 * of that check, and the hit keeps its place in the full list (#2735). A number answer goes by the number, before this.
 */
export function scaleOption(answer: string, labels: string[]): number {
  const words = labels.map((l) => (isPlaceholder(l) ? null : /^\d{1,2} ?(?:-|[.:)]) ?([a-z].*)$/.exec(normChoice(l))?.[1]));
  const scale = words.filter((w) => w !== null);
  if (scale.length < 2 || scale.some((w) => !w) || /^\d/.test(normChoice(answer))) return -1;
  const [hit] = pickOptions(answer, scale as string[]);
  return hit == null ? -1 : words.indexOf(hit);
}

/**
 * The index of the one option a dropdown answer means, or -1 (#695): exact text, then the pickOptions rule, then the
 * long-label match (first 80 characters). A plain prefix put "No" on "None of the above" (#644).
 * extension/firefox/fill.js carries the same rule.
 */
export function pickOne(answer: string, labels: string[]): number {
  const norm = normChoice;
  const a = norm(answer);
  const exact = labels.findIndex((l) => norm(l) === a);
  if (exact >= 0) return exact;
  // "Yes" and "No" on options "Y" and "N" or "True" and "False" (#2589). Whole options only, so "Y" is never "Yearly".
  // Yes and no in the form's own language count too: "Oui/Non", "Ja/Nein", "Sí/No", "Sim/Não", "Ja/Nee", "Tak/Nie" (#2627).
  const yn = a === "yes" || a === "no" ? labels.findIndex((l) => (a === "yes" ? YES_WORD : NO_WORD).test(norm(l))) : -1;
  if (yn >= 0) return yn;
  // "Yes" on "I consent to X retaining my CV" beside "I do not consent" (#2650).
  const consent = consentOption(answer, labels);
  if (consent >= 0) return consent;
  // "USA" is "United States", "NY" is "New York", "United States" is "USA": whole options only (#2032).
  const place = placeOf(answer);
  const named = place ? labels.findIndex((l) => placeOf(l) === place) : -1;
  if (named >= 0) return named;
  // A contract answer is never "Contract-to-hire" or "Temp-to-perm" by prefix: that is another answer (#2726).
  const [hit] = pickOptions(answer, isContract(answer) ? labels.filter((l) => !TO_HIRE.test(normChoice(l))) : labels);
  if (hit != null) return labels.indexOf(hit);
  // "7 years" is the option "6-9 years" (#2282).
  const ranged = inRange(answer, labels);
  if (ranged >= 0) return ranged;
  // "PhD" is "Doctorate (PhD)", "Bachelor's degree" is "BS/BA" (#2626).
  const degree = degreeOption(answer, labels);
  if (degree >= 0) return degree;
  // "Immediately" is "ASAP" (#2632), "Remote" is "Fully remote" and "On-site" is "In office" (#2633).
  const meant = sameMeaning(answer, labels);
  if (meant >= 0) return meant;
  // "New York, NY" is "New York City" or "NYC", "San Francisco" is "SF Bay Area" (#2733).
  const city = cityOption(answer, labels);
  if (city >= 0) return city;
  // "LinkedIn" is "Job board (LinkedIn, Indeed, etc.)" (#2634), "Permanent resident" is "Green Card Holder / Permanent Resident" (#2638).
  const listed = listedIn(answer, labels);
  if (listed >= 0) return listed;
  // "Expert" is "4 - Expert" on a numbered scale (#2731).
  const scaled = scaleOption(answer, labels);
  if (scaled >= 0) return scaled;
  const same = (x: string, y: string) => !!x && !!y && (x === y || x.startsWith(y.slice(0, 80)) || y.startsWith(x.slice(0, 80)));
  return labels.findIndex((l) => Math.min(a.length, norm(l).length) >= 80 && same(norm(l), a));
}

/**
 * The one option a radio group's answer means: the first line pickOne lands on (#2727). pickOptions alone skipped the
 * other-words rules, so "ASAP" missed "Available immediately" and "Referral" missed "Employee referral" on radios
 * while a dropdown got them. With no options known, the first line as written. extension/firefox/fill.js carries the same.
 */
export function pickRadio(content: string, options: string[] = []): string[] {
  const lines = content.split(/\n+/).map((t) => t.trim()).filter(Boolean);
  if (!options.length) return lines.slice(0, 1);
  for (const line of lines) {
    const i = pickOne(line, options);
    if (i >= 0) return [options[i]];
  }
  return [];
}

/**
 * The page text that means an application went through, after Submit (#692). Never a bare "thank you": forms often open
 * with "Thank you for your interest", so a submit that failed validation read as sent. A sentence that starts with once,
 * after, when, if, before, until or upon only says what happens later ("Once your application has been received, we will
 * review it"), so it never counts (#844). Nor does "not successfully submitted" or "couldn't be successfully submitted",
 * a failed submit (#886), even with "not yet been" between (#1154). Nor "unsuccessfully submitted" (#1115), nor "no application
 * has been submitted" (#1154). "You have submitted your application" and "You've submitted your application" count (#1452).
 * "Your application is complete" and a bare "Application complete" count, but not "make sure your application is
 * complete" or a progress label like "Application complete: 80%" (#1621). "Submission complete" and "Applied successfully!"
 * count too (#1647). So do "You have successfully completed the application", "Your application is in!", "Thank-you for
 * applying" and "Your resume has been submitted" (#1728). "You've applied!" and "You have applied to Acme." too, but not "Have you
 * applied before?" or "You have applied to this job before." (#1777).
 * Nor a phrase led in by "could not confirm", "unable to verify" and the like: "We could not confirm your application has
 * been received" is a failed submit (#1802).
 * "Your application is on its way", "Application completed successfully" and "Applied!" on a line of its own count, and
 * "submitted unsuccessfully" doesn't (#1858). "Thank you so much for applying", "Thank you very much for your application" and
 * "Thanks again for applying" count (#1875).
 * "Your application is submitted", "is now submitted" and "Your submission is received" count, but not "is not submitted",
 * "Make sure your application is submitted" or "is submitted only after the last step" (#1886).
 * Nor "Make sure your application has been submitted", "Check that your application was received" (#2250).
 * "Has successfully been submitted", "has now been received" and a title with a dot ("Sr. Designer", "Acme, Inc.") count (#2360).
 * extension/firefox/fill.js and background.js carry the same pattern.
 */
export const CONFIRMATION = /(?<!\b(?:once|after|when|if|before|until|upon)\b[^.!?\n]{0,40})(?<!\b(?:could(?:n['’]t| not)|can(?:['’]t|not)|(?:unable|failed) to)\s+(?:confirm|verify|tell|determine|check|ensure|guarantee)\b[^.!?\n]{0,40})(?:thank(?:s|[ -]?you)(?: (?:so (?:very )?much|very much|again))? for (?:applying|your application|submitting|your submission)|(?<!\bno\s+)(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)(?:application|submission|candidacy) (?:has (?:successfully |now )?been |was )?(?:successfully )?(?:received|submitted|sent)\b(?!\s+unsuccessfully\b)|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)(?:application|submission|candidacy) is (?:now )?(?:successfully )?(?:received|submitted|sent)\b(?!\s+(?:unsuccessfully|only|once|when|after|until|if)\b)|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)application (?:for|to|with) (?:[^.!?\n]|\.(?=\S)|(?<=\b(?:sr|jr|inc|co|corp|ltd|llc|mgr|assoc|asst|st|dept))\.){1,80}? (?:has (?:successfully |now )?been|was) (?:successfully )?(?:received|submitted|sent)\b(?!\s+unsuccessfully\b)|we(?:'ve|’ve| have)? (?:successfully )?(?:received|got) your (?:application|submission)|you(?:'ve|’ve| have) (?:successfully )?submitted your (?:application|submission)\b|(?<!(?:\bnot|\bnever|n't|n’t)\s+(?:(?:be|been|yet)\s+){0,2})\bsuccessfully (?:applied|submitted)\b|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)\b(?:application|submission) (?:is |has been |was )?(?:now |successfully )?completed?(?: successfully)?(?=\s*(?:[.!\n]|$))|(?<!(?:\bnot|\bnever|n't|n’t)\s+(?:(?:be|been|yet)\s+){0,2})\bapplied successfully\b|you(?:'ve|’ve| have) successfully completed (?:the|your) application\b|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?)\byour application is in(?=\s*(?:[.!\n]|$))|(?:r[eé]sum[eé]|cv) (?:has been|was) (?:successfully )?submitted\b|you(?:'ve|’ve| have) (?:successfully |now )?applied(?: (?:to|for) (?![^.!?\n]*\b(?:before|previously|already)\b)[^.!?\n]{1,80}?)?(?=\s*(?:[.!\n]|$))|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)application (?:for|to|with) (?:[^.!?\n]|\.(?=\S)|(?<=\b(?:sr|jr|inc|co|corp|ltd|llc|mgr|assoc|asst|st|dept))\.){1,80}? (?:is|has been|was) (?:now |successfully )?completed?(?: successfully)?(?=\s*(?:[.!\n]|$))|(?<=(?:^|[.!?\n])\s*)you applied (?:to|for) (?![^.!?\n]*\b(?:before|previously|already)\b)[^.!?\n]{1,80}?(?=\s*(?:[.!\n]|$))|\byour application is (?:now )?on its way\b|(?:^|\n)\s*applied!(?=\s*(?:\n|$)))/i;

/**
 * Whether an answer reads as one for a checkbox at all: a yes, a no or nothing. A text answer ("https://linkedin.com/in/...")
 * whose own field is missing must not untick a box whose label only holds the question ("I don't have a LinkedIn profile", #1112).
 */
export function answersBox(answer: string): boolean {
  const a = answer.replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  return !a || checksBox(a) || /^(no|false)\b/.test(a);
}

/**
 * Whether an answer to a lone checkbox ("I agree to the privacy policy") means tick it (#669).
 * Yes, true and the consent verbs, alone or leading the answer ("Yes, I agree", "I certify the above"),
 * past tense too ("Agreed"), and "I have read and agree", "I understand" (#681), "I have read and understand", "I've read and understood" (#796),
 * "I hereby agree", "I hereby certify", a bare "Understood" and "Read and agreed" (#899).
 * "I authorize", "I attest" and "I affirm", for background-check and attestation boxes (#911).
 * "I have read, understood and agree", "I have reviewed and agree", "I declare" and "I give my consent" (#1824), and the
 * present tense "I have read, understand and agree" (#2426).
 * Anything else, including empty, leaves the box as it is.
 */
export function checksBox(answer: string): boolean {
  const a = answer.replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  return /^(yes|true|(i(( have|'ve|’ve)? (read|reviewed)(,? underst(?:and|ood),?)?| understand) and |(read|reviewed)(,? underst(?:and|ood),?)? and |i (hereby )?)?(agreed?|acknowledged?|confirm(ed)?|consent(ed)?|certif(y|ied)|accept(ed)?|authori[sz]e[ds]?|attest(ed)?|affirm(ed)?|declared?)|i (hereby )?give (my )?consent|(i(( have|'ve|’ve)? (read|reviewed) and)? |(read|reviewed) and )?underst(and|ood))\b/.test(a);
}
