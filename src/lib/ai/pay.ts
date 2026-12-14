/**
 * Finds the posted pay on a job page before the page text is trimmed for the model. ATS pages often put the pay
 * range at the very bottom (Greenhouse does), which a length cap cuts off. Sources, best first:
 * schema.org baseSalary, Greenhouse's embedded pay_ranges, then "$X - $Y" ranges in the visible text.
 */
import { decodeEntities } from "./entities";

export type Pay = { min: number; max: number; currency: string; source: string };

const HOURS_PER_YEAR = 2080;
const DAYS_PER_YEAR = 260;
// Rough units per US dollar, only to judge whether a number is a year's pay: "¥8,000,000" or "₹25,00,000" is a normal
// salary, and "SEK 50 000" is a month's (#1709). Nothing is converted; the find keeps its own currency.
const SCALE: Record<string, number> = { JPY: 150, INR: 85, SEK: 10, NOK: 10, DKK: 7, PLN: 4, BRL: 5 };
const plausible = (n: number, currency = "USD") => {
  const v = n / (SCALE[currency] ?? 1);
  return v >= 20_000 && v <= 2_000_000;
};

/** "$224,000", "224000", "$224K", "224.5k" -> 224000 */
export function money(s: string): number | null {
  const m = s.replace(/[\s$,]/g, "").match(/^(\d+(?:\.\d+)?)([kK])?$/);
  if (!m) return null;
  return Number(m[1]) * (m[2] ? 1000 : 1);
}

function annual(min: number, max: number, unit: string, currency: string, source: string): Pay | null {
  // A day rate is 260 working days, the same as the pay floor reads it (#982, #1187).
  const k = /hour/i.test(unit) ? HOURS_PER_YEAR : /day/i.test(unit) ? DAYS_PER_YEAR : /semimonth/i.test(unit) ? 24 : /month/i.test(unit) ? 12 : /biweek/i.test(unit) ? 26 : /week/i.test(unit) ? 52 : 1;
  const lo = Math.round(Math.min(min, max) * k), hi = Math.round(Math.max(min, max) * k);
  return plausible(lo, currency) && plausible(hi, currency) && hi <= lo * 4 ? { min: lo, max: hi, currency, source } : null;
}

/**
 * A structured-data currency as a 3-letter code (#1130). Pages write "usd", "US$" or "$"; a lowercase "usd" read as a
 * foreign currency skipped the pay floor. Anything that isn't a code reads as USD, so page text never reaches the find.
 * The country-prefixed dollars the text reader knows, "CA$", "C$", "A$", "NZ$", are their own currency (#2046).
 */
export function currencyCode(x: unknown): string {
  const s = typeof x === "string" ? x.trim().toUpperCase() : "";
  const sym: Record<string, string> = {
    $: "USD", US$: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", R$: "BRL",
    CA$: "CAD", C$: "CAD", A$: "AUD", AU$: "AUD", NZ$: "NZD", S$: "SGD", SG$: "SGD", HK$: "HKD", MX$: "MXN", NT$: "TWD",
  };
  return sym[s] ?? (/^[A-Z]{3}$/.test(s) ? s : "USD");
}

/** A structured-data amount: a number, or a string like "120,000" or "$120K". NaN when it's neither. */
const amount = (x: unknown) => (typeof x === "number" ? x : typeof x === "string" ? (money(x) ?? NaN) : NaN);

function fromJsonLd(html: string): Pay | null {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    for (const node of [data].flat(2) as Record<string, unknown>[]) {
      const graph = (node?.["@graph"] as Record<string, unknown>[] | undefined) ?? [node];
      for (const n of graph) {
        // baseSalary may also be a list, one entry per location or level; the first plausible one wins (#850).
        for (const bs of [n?.baseSalary ?? []].flat() as Record<string, unknown>[]) {
          if (!bs || typeof bs !== "object") continue;
          // schema.org lets value be a QuantitativeValue or a plain number, with min/max and unitText on either level (#647).
          const v = (typeof bs.value === "object" && bs.value ? bs.value : { value: bs.value }) as Record<string, unknown>;
          const min = amount(v.minValue ?? bs.minValue ?? v.value), max = amount(v.maxValue ?? bs.maxValue ?? v.value);
          if (Number.isFinite(min) && Number.isFinite(max) && min > 0) {
            const p = annual(min, max, String(v.unitText ?? bs.unitText ?? "YEAR"), currencyCode(bs.currency ?? n.salaryCurrency), "structured data");
            if (p) return p;
          }
        }
      }
    }
  }
  return null;
}

/** Greenhouse amounts use the posting's local format: "€36.000", "£60,000", "CA$120,000", "€60.000,00", "60 000 €",
 *  "₹25,00,000". The currency comes from currency_type, so the sign or code on either side goes, and the number reads
 *  the way the text reader reads it: European, Swiss and lakh grouping (#962, #2200). */
function greenhouseAmount(s: string): number | null {
  const n = s.trim().replace(/^[^\d]+|[^\dkK]+$/g, "");
  return n ? amountOf(n) : null;
}

function fromGreenhouse(html: string): Pay | null {
  const block = html.match(/"pay_ranges"\s*:\s*\[([^\]]*)\]/)?.[1];
  if (!block) return null;
  const min = greenhouseAmount(block.match(/"min"\s*:\s*"([^"]+)"/)?.[1] ?? "");
  const max = greenhouseAmount(block.match(/"max"\s*:\s*"([^"]+)"/)?.[1] ?? "");
  const cur = block.match(/"currency_type"\s*:\s*"([A-Z]{3})"/)?.[1] ?? "USD";
  return min && max ? annual(min, max, "YEAR", cur, "pay range") : null;
}

/**
 * Ashby leaves baseSalary out of its JSON-LD when a posting has several ranges ("Multiple Ranges"), and draws the page by
 * script, so the text has no pay either. Its embedded app data still carries the range as text: "$160K - $225K" (#2204).
 */
function fromAshby(html: string): Pay | null {
  const raw = html.match(/"scrapeableCompensationSalarySummary"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1];
  if (!raw) return null;
  let summary: unknown;
  try {
    summary = JSON.parse(raw);
  } catch {
    return null;
  }
  const r = typeof summary === "string" && summary.trim() ? fromText(summary) : null;
  return r && !r.total ? { ...r.pay, source: "pay range" } : null;
}

// A dollar amount: $224,000 / $224K / $224000 / $55.50 (hourly). The second end of a range may drop the "$" ("$224,000 - 308,000").
const AMT = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s?[kK]\b|\d{4,7}(?:\.\d+)?|\d{2,3}(?:\.\d{1,2})?`;
// A unit right after the first end, as in "$95/hr - $110/hr" or "$95 an hour - $110 an hour" (#682). "per annum",
// "annually", "yearly" and the like too (#2288).
const FIRST_UNIT = String.raw`\s?(?:\/\s?|(?:per|an?)\s)(?:hours?|hr|h|days?|years?|yr|annum|months?|mo|weeks?|wk)\b|\s(?:annually|yearly|hourly|monthly|weekly|daily)\b`;
// Either end may carry a currency: "US$120,000 - US$150,000", "CA$...", "$120,000 USD - $150,000 USD" (#686),
// "CAD $120,000 - $150,000" (#709). Only a three-letter code may have a space, so "a $120,000" stays a word.
// "S$", "SG$", "NZ$" and "HK$" name their dollar too (#883), and so do "AU$", "MX$", "NT$" and "SGD $120,000" (#905).
const DOLLARS = "USD|CAD|AUD|SGD|NZD|HKD|MXN|TWD";
const PRE = String.raw`(?:\b(US|CA|C|AU|A|SG|S|NZ|HK|MX|NT|(?:${DOLLARS}) ?)(?=\$))?`;
// Pound, euro and franc codes stand in for a sign the same way: "GBP 60,000 - 70,000", "120,000 - 140,000 CHF" (#1239).
const CODES = `${DOLLARS}|GBP|EUR|CHF`;
const CODE = String.raw`(?:\s?(${CODES})\b)?`;
// A code may stand in for the "$": "USD 150,000 - 200,000" (#753). A bare "120,000 - 150,000" still doesn't count.
const CODE_LEAD = String.raw`\b(${CODES})\s?(?=\d)`;
// The second end may carry the same symbol as the first: "£60,000 - £70,000" (#1186). The 40-character tail is read in a
// lookahead, so a bonus range the reader throws out doesn't swallow the salary right after it (#1205).
// "R$" is the Brazilian real, not a dollar (#1709).
// The code may also come before the unit: "$120,000 USD per year to $140,000 USD per year" (#2288).
const range = (start: string, sep: string, lead = String.raw`${PRE}(?<!\bR)\$`, end = "") =>
  new RegExp(String.raw`${start}${lead}\s?(${AMT})(${FIRST_UNIT})?${CODE}(?:${FIRST_UNIT})?\s*${sep}\s*${PRE}[$£€]?\s?(${AMT})${end}(?=([^\n]{0,40}))`, "gi");
// A pound or euro sign leads a range the way "$" does: "£60,000 - £70,000", "€50k - €60k" (#1186). Before, only Greenhouse
// and structured data read them, so a UK posting's pay reached the find as dollars and the USD floor cut it.
const OTHER_SIGN = "([£€])";
// Or the code comes only after the numbers: "180,000 - 220,000 USD", "180K - 220K CAD" (#809). The empty group keeps
// the match groups in line; the code stays in the tail, where the currency is read from.
const NO_LEAD = String.raw`()(?<![\d.,$])`;
const CODE_TRAIL = String.raw`(?=\s?(?:${CODES})\b)`;
// "and" joins a range only after "between": "between $150,000 and $180,000" (#686).
// "up to" joins a range when a lower amount comes right before it: "from $95,000 up to $125,000" (#2245). Alone, "up to
// $180,000" stays one amount (#1725).
const SEP = "(?:-|–|—|(?:up\\s+)?to)";
const RANGES = [
  range("", SEP),
  range(String.raw`\bbetween\s+`, "and"),
  range("", SEP, CODE_LEAD),
  range(String.raw`\bbetween\s+`, "and", CODE_LEAD),
  range("", SEP, NO_LEAD, CODE_TRAIL),
  range(String.raw`\bbetween\s+`, "and", NO_LEAD, CODE_TRAIL),
  range("", SEP, OTHER_SIGN),
  range(String.raw`\bbetween\s+`, "and", OTHER_SIGN),
];
// Euro and pound amounts written the European way: a dot or space between thousands, a comma before cents ("€60.000",
// "60 000 €", "€60.000,00"), and the sign before or after the number (#1199). At least one thousands group, so "€60.00" or
// a year never reads as one.
const EU_AMT = String.raw`\d{1,3}(?:[.\u00a0\u202f ]\d{3})+(?:,\d{1,2})?`;
const EU_SEP = "(?:-|–|—|to|bis)";
const EU_RANGES = [
  new RegExp(String.raw`([€£])\s?(${EU_AMT})(${FIRST_UNIT})?(?:\s?(EUR|GBP)\b)?\s*${EU_SEP}\s*([€£])?\s?(${EU_AMT})(?=([^\n]{0,40}))`, "gi"),
  new RegExp(String.raw`()(?<![\d.,$€£])(${EU_AMT})(${FIRST_UNIT})?(?:\s?([€£]|EUR\b|GBP\b))?\s*${EU_SEP}\s*()(${EU_AMT})(?=\s?(?:[€£]|EUR\b|GBP\b))(?=([^\n]{0,40}))`, "gi"),
];
const EU_NUMBER = new RegExp(`^${EU_AMT}$`);
/** "60.000" or "60 000,50" -> 60000 / 60000.5; anything else as money() reads it. */
// Swiss "120'000" and Indian lakh grouping "25,00,000" (#1709).
const APOS_AMT = String.raw`\d{1,3}(?:['’]\d{3})+(?:\.\d{1,2})?`;
const LAKH_AMT = String.raw`\d{1,2}(?:,\d{2})+,\d{3}`;
const GROUPED = new RegExp(`^(?:${APOS_AMT}|${LAKH_AMT})$`);
const amountOf = (s: string) =>
  EU_NUMBER.test(s) ? Number(s.replace(/[.\u00a0\u202f ]/g, "").replace(",", ".")) : GROUPED.test(s) ? Number(s.replace(/['’,]/g, "")) : money(s);
// Pay in other currencies, with the same match groups as RANGES (#1709): a sign before ("¥8,000,000 - ¥12,000,000",
// "₹25,00,000 - ₹40,00,000", "R$ 15.000 - R$ 20.000"), a code before ("JPY 8,000,000 - 12,000,000", "SEK 50 000 - 60 000",
// "CHF 120'000 - 140'000"), or a sign or code after ("70-90k € brutto", "18 000 - 24 000 PLN").
const F_AMT = `${LAKH_AMT}|${APOS_AMT}|${EU_AMT}|${AMT}`;
const F_CODES = "JPY|INR|PLN|SEK|NOK|DKK|BRL|CHF|EUR|GBP";
const F_SEP = "(?:-|–|—|to|bis|a|até)";
const F_TAIL = String.raw`(?=([^\n]{0,40}))`;
const FOREIGN_RANGES = [
  new RegExp(String.raw`(R\$|[¥₹])\s?(${F_AMT})(${FIRST_UNIT})?()\s*${F_SEP}\s*(R\$|[¥₹])?\s?(${F_AMT})${F_TAIL}`, "gi"),
  new RegExp(String.raw`\b(${F_CODES})\s?(${F_AMT})(${FIRST_UNIT})?()\s*${F_SEP}\s*()(${F_AMT})${F_TAIL}`, "gi"),
  new RegExp(String.raw`()(?<![\d.,'’$€£¥₹])(${F_AMT})(${FIRST_UNIT})?()\s*${F_SEP}\s*()(${F_AMT})(?=\s?(?:[€£¥₹]|(?:${F_CODES})\b))${F_TAIL}`, "gi"),
];
// Dollar pay with a space or a dot between thousands, with the same match groups as RANGES (#1919): Quebec's
// "90 000 $ à 110 000 $", "CAD 150 000 - 170 000", "150 000 – 170 000 CAD", and "$150.000 - $180.000" as Latin American
// postings write it. A "$" alone stays US dollars, as "$90,000" does. At least one thousands group, so a year never reads.
const D_SEP = "(?:-|–|—|to|à|a)";
const NO_SIGN_BEFORE = String.raw`(?<![\d.,'’$€£¥₹])`;
const DOLLAR_GROUPED_RANGES = [
  new RegExp(String.raw`${PRE}(?<!\bR)\$\s?(${EU_AMT})(${FIRST_UNIT})?(?:\s?(${DOLLARS})\b)?\s*${D_SEP}\s*${PRE}\$?\s?(${EU_AMT})${F_TAIL}`, "gi"),
  new RegExp(String.raw`\b(${DOLLARS})\s?\$?(${EU_AMT})(${FIRST_UNIT})?()\s*${D_SEP}\s*()\$?\s?(${EU_AMT})${F_TAIL}`, "gi"),
  new RegExp(String.raw`()${NO_SIGN_BEFORE}(${EU_AMT})\s?\$(${FIRST_UNIT})?(?:\s?(${DOLLARS})\b)?\s*${D_SEP}\s*()(${EU_AMT})\s?\$${F_TAIL}`, "gi"),
  new RegExp(String.raw`()${NO_SIGN_BEFORE}(${EU_AMT})(${FIRST_UNIT})?()\s*${D_SEP}\s*()(${EU_AMT})(?=\s?(?:${DOLLARS})\b)${F_TAIL}`, "gi"),
];
const PREFIX: Record<string, string> = { us: "USD", ca: "CAD", c: "CAD", a: "AUD", s: "SGD", sg: "SGD", nz: "NZD", hk: "HKD", au: "AUD", mx: "MXN", nt: "TWD", "£": "GBP", "€": "EUR", "¥": "JPY", "₹": "INR", r$: "BRL", jpy: "JPY", inr: "INR", pln: "PLN", sek: "SEK", nok: "NOK", dkk: "DKK", brl: "BRL", eur: "EUR", gbp: "GBP", chf: "CHF", usd: "USD", cad: "CAD", aud: "AUD", sgd: "SGD", nzd: "NZD", hkd: "HKD", mxn: "MXN", twd: "TWD" };

// What the range is per, from the words after it. The unit named first wins, so "per year, paid monthly" stays yearly (#484)
// and "per hour, plus an annual bonus" stays hourly (#646).
const UNITS: [string, RegExp][] = [
  // "per hr", "an hr", "per mo", "per wk" and "per yr" read like the full words (#752).
  ["YEAR", /\/\s?y(?:ea)?r\b|\b(?:per|a|an|each) year\b|\bper (?:yr|annum)\b|\bannual(?:ly)?\b|\byearly\b|\bpro jahr\b|\bjährlich\b/i],
  ["HOUR", /\/\s?h(?:ou)?r\b|\/\s?h\b|\b(?:per|a|an|each) hour\b|\b(?:per|an) hr\b|\bhourly\b/i],
  // "$600 - $800 per day", "a day rate of" after the numbers (#1187).
  ["DAY", /\/\s?day\b|\b(?:per|a|an|each) day\b|\bdaily\b|\bday rate\b/i],
  // "bi-weekly" is named before "weekly" inside it, so it wins as the unit named first (#708).
  ["BIWEEK", /\bbi-?weekly\b|\bevery (?:two|2) weeks\b/i],
  ["WEEK", /\/\s?w(?:ee)?k\b|\b(?:per|a|each) week\b|\bper wk\b|\bweekly\b/i],
  // "semi-monthly" is named before "monthly" inside it, so it wins the same way: 24 pay periods (#714).
  ["SEMIMONTH", /\bsemi-?monthly\b|\btwice (?:a|per|each) month\b/i],
  ["MONTH", /\/\s?mo(?:nth)?\b|\b(?:per|a|each) month\b|\bper mo\b|\bmonthly\b|\bpro monat\b|\bmonatlich\b|\bpor m[eê]s\b|\bpar mois\b/i],
];
// "Paid bi-weekly" or "benefits paid monthly" says how often a paycheck comes, not what the range is per (#716).
const SCHEDULE = /\bpaid\s+(?:on\s+an?\s+)?(?:bi-?weekly|weekly|semi-?monthly|monthly|every (?:two|2) weeks|twice (?:a|per|each) month)\b/gi;
// "3 days a week" or "40 hours per week" is how much you work, not what the range is per (#732), and so is "8 hours a day" (#1187).
const WORKLOAD = /\b(?:\d+(?:\.\d+)?|one|two|three|four|five)(?:\s?(?:-|to)\s?\d+)?\s+(?:days?|hours?|hrs?)\s*(?:a|per|each|\/)\s*(?:week|day)\b/gi;
// Only spaces, a currency code, "/" or "-" between the numbers and the unit: "/mo", " USD per month". After a comma or
// "(" the word starts something else: "$95,000 - $115,000, monthly bonus eligible", "(daily standups)" (#1373). A "+"
// or "&" joins something else to the pay.
const RIGHT_AFTER = /^[\s\/-]*(?:(?:usd|cad|aud|eur|gbp|sgd|nzd|hkd|chf|jpy|inr|mxn|pln|sek|nok|dkk|brl)\b[\s\/-]*)?$/i;

/**
 * A range that already looks like a year's pay takes another unit only when it comes right after the numbers. Further
 * along the line it is about something else: "$95,000 - $115,000 plus a monthly wellness stipend", "hybrid 3x a week" (#881).
 */
function payUnit(tail: string, yearly = false) {
  let best: [string, number] = ["YEAR", Infinity];
  const said = tail.replace(WORKLOAD, " ");
  for (const [unit, re] of UNITS) {
    const at = said.search(re);
    if (at >= 0 && at < best[1]) best = [unit, at];
  }
  return yearly && best[0] !== "YEAR" && !RIGHT_AFTER.test(said.slice(0, best[1])) ? "YEAR" : best[0];
}

/**
 * The label right before a range: the start of its line, or the line above when the range starts its own line. "Hourly
 * rate: $45 - $55" and "Monthly salary\n$8,000 - $10,000" name the unit there, not after the numbers (#945).
 */
function label(text: string, at: number) {
  const lines = text.slice(Math.max(0, at - 120), at).split("\n");
  const own = lines.pop() ?? "";
  return (own.trim() ? own : (lines.pop() ?? "")).slice(-60);
}

// Equity as fairness, not stock: "We are committed to pay equity: the range for this role is $150,000 - $180,000" is the
// salary (#2054). "Diversity, equity and inclusion" too. Stock equity ("plus equity", "equity of") still names an extra.
const FAIRNESS = /\b(?:pay|salary|wage|compensation|gender|racial|internal|diversity,?)\s+equity\b|\bequity,?\s+(?:and\s+)?(?:inclusion|transparency|fairness|belonging)\b|\bequitable\b/gi;
const fair = (words: string) => words.replace(FAIRNESS, " ");

// A range named as something other than base pay: "Annual bonus target $30,000 - $45,000", "Relocation of $20,000 -
// $30,000", or "$25,000 - $50,000 signing bonus". Above $20k these pass as a year's pay and came first on the page (#1238).
const EXTRA = /\b(?:bonus(?:es)?|sign(?:ing|-on)|relocation|equity|stock|rsus?|stipends?|allowances?)\b/i;
const BASE = /\b(?:base|salary|salaries|pay range|wages?)\b/i;
// The word after the range names it only when nothing but spaces comes between: "$25,000 - $50,000 signing bonus". After a
// comma or bracket it lists extras on top of the salary: "$150,000 - $180,000, bonus eligible", "(equity included)" (#1247).
const EXTRA_AFTER = /^\s*(?:(?:usd|eur|gbp|cad)\b\s*)?(?:(?:annual|yearly|target|performance|one-time)\s+)?(?:bonus|sign(?:ing|-on)|relocation|equity|stock|rsus?|stipend|allowance)\b/i;
/**
 * Only the words of the range's own clause count: since the last number, sentence end or comma. "Bonus $5,000 - $8,000.
 * Salary " names the salary, and "In addition to equity, the annual range is " names the range, not the equity (#1247).
 */
const namesExtra = (before: string, tail: string) => {
  const words = fair(before.split(/\d|[.!?;](?:\s|$)|,\s/).pop() ?? "");
  if (BASE.test(words)) return false;
  return EXTRA.test(words) || EXTRA_AFTER.test(tail);
};

// A range named as total pay: "Total compensation $300k-$400k (base $200k-$250k)", "Total rewards: ...", "OTE: ...", or
// "$300k - $400k total compensation". It gives way to a base range on the same page; with none, it still counts (#2030).
const TOTAL = /\b(?:total\s+(?:annual\s+|target\s+|cash\s+)?(?:compensation|comp|rewards?|cash|pay|package|earnings|remuneration)|on[- ]target\s+earnings|OTE)\b/i;
const TOTAL_AFTER = /^\s*(?:(?:usd|eur|gbp|cad)\b\s*)?(?:in\s+)?(?:total\s+(?:annual\s+|target\s+|cash\s+)?(?:compensation|comp|rewards?|cash|pay|package|earnings|remuneration)|on[- ]target\s+earnings|OTE)\b/i;
const namesTotal = (before: string, tail: string) => {
  const words = before.split(/\d|[.!?;](?:\s|$)|,\s/).pop() ?? "";
  if (BASE.test(words)) return false;
  return TOTAL.test(words) || TOTAL_AFTER.test(tail);
};

// A job site's own guess is not the employer's pay: "Estimated salary: $95k - $140k", or "$95k - $140k" with
// "(site) estimate, not employer-provided" on the next line (#1662). Only a label of just those words counts: an
// employer's own sentence "The estimated salary range for this position is $135,000 - $200,000" is posted pay (#2213).
const ESTIMATE_LABEL = /^\s*(?:[-•*·]\s*)?(?:estimated\s+(?:base\s+)?(?:salary|pay|compensation)(?:\s+range)?|estimated\s+range|(?:salary|pay)\s+estimate)\s*[:–-]?\s*$/i;
const ESTIMATE_NOTE = /\bnot\s+(?:employer|company)[- ]provided\b|\bestimate\b[^\n]{0,40}\bnot\b[^\n]{0,10}\b(?:from|by)\s+the\s+employer\b/i;
const estimated = (text: string, at: number, end: number) =>
  ESTIMATE_LABEL.test(label(text, at)) || ESTIMATE_NOTE.test(text.slice(end, end + 160).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 1).join(" "));

function fromText(text: string): { pay: Pay; total: boolean } | null {
  // Total pay gives way to a base range later on the page (#2030).
  let total: Pay | null = null;
  // In page order, so the first range on the page still wins.
  for (const m of [...RANGES, ...EU_RANGES, ...FOREIGN_RANGES, ...DOLLAR_GROUPED_RANGES].flatMap((re) => [...text.matchAll(re)]).sort((x, y) => x.index - y.index)) {
    const [, pre1, first, firstUnit, code, pre2, second, rest = ""] = m;
    if (namesExtra(label(text, m.index), rest) || estimated(text, m.index, m.index + m[0].length)) continue;
    // The unit is read only up to the next dollar amount: "$150,000 - $200,000 ($72-$96/hr)" stays yearly (#746).
    const tail = rest.split("$")[0];
    let a = amountOf(first);
    const b = amountOf(second);
    if (!a || !b) continue;
    // "$150-200K": the K on the second end covers a bare first end too (#682).
    if (a < 1000 && /k$/i.test(second) && !/k$/i.test(first)) a *= 1000;
    const said = `${firstUnit ?? ""} ${tail}`;
    const named = PREFIX[(pre1 ?? pre2 ?? "").trim().toLowerCase()] ?? (code ? (PREFIX[code.toLowerCase()] ?? code.toUpperCase()) : undefined);
    // The currency is read only up to the next number, so a Canada range after a US one doesn't make it CAD (#811).
    const own = tail.split(/\d/)[0];
    // Any common code there counts, so "SGD" or "NZD" after a range isn't read as US dollars (#883).
    const code3 = own.match(/\b(CAD|AUD|EUR|GBP|SGD|NZD|HKD|CHF|MXN|TWD|INR|JPY|CNY|PLN|SEK|NOK|DKK|BRL|USD)\b|€|£|¥|₹/)?.[0];
    // After a "$" lead another currency counts only as a code right after the numbers ("$60,000 - $70,000 EUR"). Further
    // on, or as a sign, it is another office's pay: "$150,000 - $180,000 (£110,000 - £130,000 in London)" (#1204).
    const adjacent = !!code3 && code3.length === 3 && /^[\s,.;:()[\]\/-]*$/.test(own.slice(0, own.indexOf(code3)));
    const dollarLead = /^\D*\$/.test(m[0]) && !!code3 && !adjacent && !new RegExp(`^(?:${DOLLARS})$`).test(code3);
    const currency = named ?? (dollarLead ? "USD" : (code3 && code3.length === 1 ? PREFIX[code3] : (code3 ?? "USD")));
    // A range that is already a year's pay stays yearly when only a pay schedule follows it; "$4,000 - $5,000 paid
    // twice a month" still reads by the schedule (#716).
    const yearly = plausible(a, currency) && plausible(b, currency);
    const p =
      annual(a, b, payUnit(said.replace(SCHEDULE, " "), yearly), currency, "text") ??
      annual(a, b, payUnit(said, yearly), currency, "text") ??
      (yearly ? null : annual(a, b, payUnit(label(text, m.index).replace(SCHEDULE, " ")), currency, "text"));
    if (!p) continue;
    if (!namesTotal(label(text, m.index), rest)) return { pay: p, total: false };
    total ??= p;
  }
  return total && { pay: total, total: true };
}

// One amount, for a page that gives no range: "Salary: $150,000", "Base pay up to $180,000", "$45/hour" (#1725). A "$" or
// pound or euro sign leads it, as for a range.
const SINGLE = new RegExp(String.raw`(?:${PRE}(?<!\bR)\$|([£€]))\s?(${AMT})(?=([^\n]{0,40}))`, "gi");
// The clause must name base pay itself, so "$5M raised" or "a $2,000 learning budget" never reads as a salary. The verb
// counts too: "This role pays $140,000 annually", "You will earn $45 per hour" (#2262).
const PAY_NAME = /\b(?:base|salary|salaries|pay|pays|paying|earn|earns|earning|compensation|wages?|(?:hourly|day|daily|pay) rate|rate of pay)\b/i;
// Money that isn't a salary even when the clause says pay: "pay up to $5,000 of tuition", "401(k) match up to $6,000".
const NOT_SALARY = /\b(?:bonus(?:es)?|sign(?:ing|-on)|relocation|equity|stock|rsus?|stipends?|allowances?|budget|reimburse\w*|tuition|match(?:ing)?|401\s?\(?k\)?|referral|funding|raised|revenue|per diem|commission)\b/i;
// The end of a range the reader turned down ("$10 - $12" is not a year's pay) is not one amount of its own.
// "up to $180,000" is one amount; "$150,000 to $180,000" is a range.
const IN_RANGE_BEFORE = /\d[kK]?\s*(?:-|–|—|to|and)\s*\D{0,4}$/i;
// Extras added on after the amount ("$140,000 plus bonus", "$155,000, plus equity") don't make it extra pay.
const ADD_ON = /\b(?:plus|and|with)\b|\+|,|\(/i;
const IN_RANGE_AFTER = /^\s*(?:-|–|—|to\b|and\b)\s*\D{0,4}\d/i;

// One amount per place under a heading that names pay (#2211):
//   The pay range for this role is:
//   Office Based (New York): $160,000/year OTE
//   Remote: $150,000/year OTE
// The amount's own line is a short label ending in a colon; the heading is the first line above it that isn't another
// such "label: amount" line. Amounts under the same heading become the range.
const PLACE_LABEL = /^[^$£€\n]{1,60}:\s*$/;
const LABEL_AMOUNT = /^[^$£€\n]{1,60}:\s*(?:[A-Z]{2,3}\s?)?[$£€]\s?\d/;
function payHeading(text: string, at: number): { line: string; at: number } | null {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  if (!PLACE_LABEL.test(text.slice(start, at))) return null;
  let end = start - 1;
  for (let i = 0; i < 12 && end > 0; i++) {
    const s = text.lastIndexOf("\n", end - 1) + 1;
    const line = text.slice(s, end).trim();
    end = s - 1;
    if (!line || LABEL_AMOUNT.test(line)) continue;
    return line.length <= 80 && PAY_NAME.test(line) && !NOT_SALARY.test(fair(line)) ? { line, at: s } : null;
  }
  return null;
}

function single(text: string): Pay | null {
  let group: { pay: Pay; heading: number } | null = null;
  for (const m of text.matchAll(SINGLE)) {
    const [, pre, sign, first, rest = ""] = m;
    const before = text.slice(Math.max(0, m.index - 16), m.index);
    if (IN_RANGE_BEFORE.test(before) || IN_RANGE_AFTER.test(rest) || estimated(text, m.index, m.index + m[0].length)) continue;
    // The words of its own clause, as for a range: since the last number, sentence end or comma.
    const words = label(text, m.index).split(/\d|[.!?;](?:\s|$)|,\s/).pop() ?? "";
    // The unit and what the money is for are read only up to the next amount or sentence end.
    const tail = rest.split(/\$|[.!?;](?:\s|$)/)[0];
    // What the amount is for, right after it, before any extras added on: "$10,000 signing bonus", "$5,000 of tuition".
    const own = tail.split(ADD_ON)[0];
    if (NOT_SALARY.test(fair(words)) || NOT_SALARY.test(own)) continue;
    // Pay may be named before the amount or right after it: "Starting at $130,000 per year (base salary)", or by the
    // heading above a list of places (#2211).
    const heading = PAY_NAME.test(words) || PAY_NAME.test(tail) ? null : payHeading(text, m.index);
    if (!heading && !(PAY_NAME.test(words) || PAY_NAME.test(tail))) continue;
    // Once a list under a heading is read, only more of the same list counts.
    if (group && heading?.at !== group.heading) continue;
    const n = amountOf(first);
    if (!n) continue;
    const named = PREFIX[(pre ?? sign ?? "").trim().toLowerCase()];
    const code3 = tail.split(/\d/)[0].match(/\b(CAD|AUD|EUR|GBP|SGD|NZD|HKD|CHF|MXN|TWD|INR|JPY|CNY|USD)\b/)?.[0];
    const currency = named ?? (code3 && /^\s*$/.test(tail.slice(0, tail.indexOf(code3))) ? code3 : "USD");
    // The unit right after the amount first ("$45/hour"), then the label before it ("Hourly rate: $45"), as for a range.
    // A bare "$45" with neither is no year's pay and stays out.
    const p =
      annual(n, n, payUnit(tail.replace(SCHEDULE, " "), plausible(n, currency)), currency, "text") ??
      (plausible(n, currency) ? null : annual(n, n, payUnit(words.replace(SCHEDULE, " ")), currency, "text"));
    if (!p) continue;
    if (!heading) return p;
    if (!group) group = { pay: p, heading: heading.at };
    else if (p.currency === group.pay.currency) {
      const lo = Math.min(group.pay.min, p.min), hi = Math.max(group.pay.max, p.max);
      // Places far apart in pay are more likely two different things than one range.
      if (hi <= lo * 4) group.pay = { ...group.pay, min: lo, max: hi };
    }
  }
  return group?.pay ?? null;
}

// Discovery passes only the HTML: drop scripts and styles, whose strings can swallow the real range, and decode
// entities, so "$150,000&ndash;$200,000" and "&#36;150,000" still read (#742).
const htmlText = (html: string) =>
  decodeEntities(html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n").replace(/<[^>]+>/g, " "));

// A range with no currency at all, on a line that is only a pay label and the range (#2215):
//   Salary Range: 242,900.00-323,800.00
// Comma thousands on both ends, so a year or a bare count never reads. A bare range in body text still doesn't count (#753).
// Thousands with a k count too, "Salary Range: 110k-130k" or "110-130k" (#2246); the k on the second end covers the first.
const UNSIGNED_LABELED = /^[ \t]*(?:[-•*·][ \t]*)?(?:(?:base[ \t]+)?(?:salary|pay|compensation|wage)(?:[ \t]+range)?|base[ \t]+pay[ \t]+range)[ \t]*:[ \t]*(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d{2,3}(?:\.\d)?[ \t]?[kK]?)[ \t]*(?:-|–|—|to)[ \t]*(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d{2,3}(?:\.\d)?[ \t]?[kK])[ \t]*(?:(?:per[ \t]+year|\/[ \t]*y(?:ea)?r|annually|a[ \t]+year)[ \t]*)?$/gim;
// The page's own country, from JSON-LD ("addressCountry": "US" or {"name": "United States"}) or microdata
// (itemprop="addressCountry" content="United States"). Only one country on the page counts.
const COUNTRY = /addressCountry["']?\s*(?::\s*(?:\{[^{}]*?"name"\s*:\s*)?"|content\s*=\s*")([^"]{2,40})"/gi;
const COUNTRY_CURRENCY: [RegExp, string][] = [
  [/^(?:US|USA|United States(?: of America)?)$/i, "USD"],
  [/^(?:CA|CAN|Canada)$/i, "CAD"],
];
function pageCurrency(html: string): string | null {
  const found = new Set<string | null>();
  for (const m of html.matchAll(COUNTRY)) found.add(COUNTRY_CURRENCY.find(([re]) => re.test(m[1].trim()))?.[1] ?? null);
  return found.size === 1 ? [...found][0] : null;
}
function unsignedLabeled(text: string, html: string): Pay | null {
  const ranges = [...text.matchAll(UNSIGNED_LABELED)];
  const currency = ranges.length ? pageCurrency(html) : null;
  if (!currency) return null;
  for (const [, a, b] of ranges) {
    // A bare first end takes the second end's k: "110-130k".
    const lo = (money(a) ?? 0) * (/k$/i.test(b) && !/[k,]/i.test(a) ? 1000 : 1);
    const p = annual(lo, money(b) ?? 0, "YEAR", currency, "text");
    if (p) return p;
  }
  return null;
}

// A range given as two labeled amounts (#2244): "Pay Range Minimum: $95,000 Pay Range Maximum: $125,000", "Pay Range:
// Minimum $95,000 Maximum $125,000", "Minimum pay: $22/hour Maximum pay: $28/hour", "$95,000 (min) - $125,000 (max)".
// Read alone, the first amount passed as the whole pay. Only digit-free words between the labels and amounts, and the
// pair must be named as pay, so another amount never joins in.
const LABELED_AMT = String.raw`(?:\b[A-Z]{2,3}\s?)?[$£€]\s?(?:${AMT})(?:${FIRST_UNIT})?(?:\s?(?:${CODES})\b)?`;
const MIN_MAX = new RegExp(String.raw`\bmin(?:imum)?\b([^\d$£€\n]{0,30}\n?[^\d$£€\n]{0,5})(${LABELED_AMT})[^\d$£€]{0,40}?\bmax(?:imum)?\b[^\d$£€]{0,30}?(${LABELED_AMT})`, "gi");
const MIN_MAX_MARKS = new RegExp(String.raw`(${LABELED_AMT})\s*\(min(?:imum)?\)(\s*(?:-|–|—|to)\s*)(${LABELED_AMT})\s*\(max(?:imum)?\)`, "gi");
const MIN_MAX_PAY = /\b(?:pay|salary|salaries|wages?|compensation|base|rate|range)\b/i;
function joinMinMax(text: string): string {
  return text
    .replace(MIN_MAX_MARKS, "$1$2$3")
    .replace(MIN_MAX, (whole, between: string, lo: string, hi: string, at: number) => {
      const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
      const named = MIN_MAX_PAY.test(line) || MIN_MAX_PAY.test(whole) || MIN_MAX_PAY.test(label(text, at));
      return named && !NOT_SALARY.test(fair(`${line} ${whole}`)) ? `${between}${lo} - ${hi}` : whole;
    });
}

/** Pay from a fetched page's HTML; `text` is the page's readable text if you already have it. */
export function findPay(html: string, text?: string): Pay | null {
  const fromWords = (raw: string) => {
    const t = joinMinMax(raw);
    const ranged = fromText(t);
    // A range of total pay only: one base amount ("Base salary: $200,000") is still the better read (#2030).
    return (ranged && !ranged.total ? ranged.pay : (single(t) ?? ranged?.pay ?? null)) ?? unsignedLabeled(t, html);
  };
  // Last, the JSON-LD description: some boards (Eightfold, Netflix's) render with script and keep the job text only
  // there, pay sentence included (#2223).
  return fromJsonLd(html) ?? fromGreenhouse(html) ?? fromAshby(html) ?? fromWords(text ?? htmlText(html)) ?? fromWords(jsonLdDescription(html));
}

/** The text of every JobPosting description in the page's JSON-LD, escaped HTML ("&lt;p&gt;") included (#2223). */
function jsonLdDescription(html: string): string {
  const out: string[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    for (const node of [data].flat(2) as Record<string, unknown>[]) {
      for (const n of (node?.["@graph"] as Record<string, unknown>[] | undefined) ?? [node]) {
        if (typeof n?.description === "string" && /JobPosting/i.test(String(n["@type"]))) out.push(htmlText(decodeEntities(n.description)));
      }
    }
  }
  return out.join("\n");
}

// Pay written in a currency the reader above doesn't parse: "70-90k € brutto", "¥8,000,000", "₹25,00,000", "SEK 50 000"
// (#1709). Only next to a number, and only when the page shows no dollar pay, which the reader handles.
const NOT_DOLLAR = "EUR|GBP|CHF|JPY|INR|PLN|SEK|NOK|DKK|BRL|ZAR|CNY|RMB|KRW|CZK|HUF|ILS|AED";
const FOREIGN = new RegExp(
  String.raw`(?:[€£¥₹₩]|\bR\$)\s?\d|\d\s?[kK]?\s?[€£¥₹₩]|\b(?:${NOT_DOLLAR})\s?\d|\d\s?[kK]?\s?(?:${NOT_DOLLAR})\b`,
);
const DOLLAR_PAY = /(?<!\bR)\$\s?\d|\bUSD\b/;

/**
 * True when the page's pay is in another currency and the reader found none: the model was asked for US dollars and
 * copies the posted numbers as they are, so they must not be saved as dollars or held against the USD floor (#1709).
 */
export const foreignPayOnly = (text: string) => FOREIGN.test(text) && !DOLLAR_PAY.test(text);

// One amount reads as itself, not "150,000 to 150,000" (#1725).
export const payLine = (p: Pay) =>
  `PAY ON PAGE (${p.source}): ${p.currency} ${p.min.toLocaleString("en-US")}${p.max === p.min ? "" : ` to ${p.max.toLocaleString("en-US")}`} a year`;
