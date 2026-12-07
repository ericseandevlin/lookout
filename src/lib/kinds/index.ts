/**
 * Opportunity type config (#8). Every type-specific piece (profile questions, copy,
 * board columns, stages, the discovery brief) lives here so new kinds are added as
 * new configs. Jobs are the first kind; `rfp` is the second. A kind without
 * `discovery` is set up end to end but has no search sources yet.
 */
/** A kind's config, or the job kind when the id isn't one (the default). */
export const kindOf = (id: string | null | undefined) => kinds[id ?? "job"] ?? kinds.job;
export type Question =
  | {
      key: string;
      kind: "text";
      prompt: string;
      helper: string;
      placeholder: string;
      /**
       * Quick picks. "insert" opens a sentence starter with inline blanks (see lib/blanks); "toggle" adds or removes an item in a
       * comma list; "append" adds or removes a phrase at the end of free text without touching the rest.
       */
      starters?: { mode: "insert" | "toggle" | "append"; options: { label: string; text: string }[] };
    }
  | { key: string; kind: "comp"; prompt: string; helper: string; floorKey: string; targetKey: string }
  | { key: string; kind: "modes"; prompt: string; modesKey: string; areaKey: string; options: string[] };

/** Board column keys. "company"/"role"/"comp"/"listed"/"location" are Find fields; the rest come from the find's attributes (#8). */
export type ColumnKey = "company" | "role" | "comp" | "listed" | "location" | "value" | "due" | "setAside";

export type KindBoard = {
  /** Columns between Match and Stage. Exactly three today. */
  columns: { key: ColumnKey; label: string }[];
  /** The column right before Stage (job: Posted; rfp: Due). */
  preStage: { key: ColumnKey; label: string };
  /** The column after Stage (job: Location; rfp: Set-aside). */
  tail: { key: ColumnKey; label: string };
};

export type KindConfig = {
  id: string;
  noun: { one: string; many: string };
  questions: Question[];
  /** Turns profile answers into a plain brief for the discovery agent. */
  brief: (a: Record<string, string | string[]>) => string;
  /** Stages a find moves through, in board order. */
  stages: string[];
  /** Stages that end a find: moving into one archives it (#180). */
  endedStages: string[];
  /** Stage new finds start at. */
  defaultStage: string;
  /** Board columns for this kind (#8). */
  board: KindBoard;
  /** Whether the discovery pipeline can search for this kind yet. */
  discovery: boolean;
};

/** Answer key for the optional free-text "Bonus context" field under the five questions. It doesn't count toward "answered". */
export const BONUS_KEY = "bonus";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export const job: KindConfig = {
  id: "job",
  noun: { one: "role", many: "roles" },
  questions: [
    {
      key: "q1",
      kind: "text",
      prompt: "What's the next role, and what would make it a real step up?",
      helper: "Title, scope, team size, the kind of company.",
      placeholder: "e.g. A senior title at a bigger company, leading a team of 10",
      starters: {
        mode: "append",
        options: [
          { label: "Bigger title", text: "a bigger title" },
          { label: "Larger team", text: "leading a larger team" },
          { label: "Own the strategy", text: "owning the strategy, not just executing it" },
          { label: "P&L or budget", text: "owning a P&L or budget" },
          { label: "More pay", text: "a real jump in pay" },
          { label: "Stronger brand", text: "a stronger company or brand" },
          { label: "Broader scope", text: "a broader scope across more of the business" },
          { label: "New industry", text: "moving into a new industry" },
        ],
      },
    },
    {
      key: "comp",
      kind: "comp",
      prompt: "What comp would you walk away from, and what would make you jump?",
      helper: "Base salary. Roles that top out below your floor are left off your board.",
      floorKey: "floor",
      targetKey: "target",
    },
    {
      key: "where",
      kind: "modes",
      prompt: "Where and how do you want to work?",
      modesKey: "modes",
      areaKey: "area",
      options: ["On-site", "Hybrid", "Remote"],
    },
    {
      key: "q4",
      kind: "text",
      prompt: "What's the win you'd lead with in an interview?",
      helper: "One result from the last few years, with a number if you have one.",
      placeholder: "e.g. Led a project that grew revenue 40% in two years",
      starters: {
        mode: "insert",
        options: [
          { label: "Grew revenue", text: "Grew revenue {n:40}%[ in {n:2} years][ by {t:rebuilding the sales team}]" },
          { label: "Cut costs", text: "Cut costs by ${s:200k} a year[ by {t:renegotiating vendor contracts}]" },
          { label: "Launched something", text: "Launched {s:a new booking app}[, which reached {s:10,000 users}]" },
          { label: "Built a team", text: "Built and led a team of {n:8}[ that {t:cut turnover in half}]" },
          { label: "Turned it around", text: "Took {s:the business} from {s:a loss} to {s:a profit}[ by {t:cutting what didn't sell}]" },
          { label: "Landed a big client", text: "Won {s:a national client}[, a ${s:2M} account,][ by {t:pitching a custom package}]" },
        ],
      },
    },
    {
      key: "q5",
      kind: "text",
      prompt: "What's off the table?",
      helper: "Companies, schedules, cultures or travel you'd rule out.",
      placeholder: "e.g. No overnight shifts, no more than 20% travel",
      starters: {
        mode: "toggle",
        options: [
          { label: "Relocating", text: "No relocation" },
          { label: "Lots of travel", text: "No more than 20% travel" },
          { label: "Fully on-site", text: "Not fully on-site" },
          { label: "Early startups", text: "No early-stage startups" },
          { label: "Agencies", text: "No agencies" },
          { label: "Contract roles", text: "No contract roles" },
          { label: "Commission pay", text: "No commission-heavy pay" },
          { label: "Nights and weekends", text: "No nights or weekends" },
        ],
      },
    },
  ],
  brief: (a) =>
    [
      `Next role they want: ${str(a.q1) || "(not given)"}`,
      `Comp floor (base): ${str(a.floor) || "(not given)"}; would jump for: ${str(a.target) || "(not given)"}`,
      `Work modes: ${arr(a.modes).join(", ") || "(any)"}; areas: ${str(a.area) || "(not given)"}`,
      `Win they lead with: ${str(a.q4) || "(not given)"}`,
      `Dealbreakers: ${str(a.q5) || "(none given)"}`,
      // Optional, so it's left out when empty and existing briefs (and their cache hash) stay the same.
      ...(str(a[BONUS_KEY]) ? [`Other context from them: ${str(a[BONUS_KEY])}`] : []),
    ].join("\n"),
  stages: ["Not applied", "Auto-applying", "Applied", "Interview", "Offer", "Closed", "Ghosted", "Not selected", "Nope"],
  endedStages: ["Closed", "Ghosted", "Not selected", "Nope"],
  defaultStage: "Not applied",
  board: {
    columns: [
      { key: "company", label: "Company" },
      { key: "role", label: "Role" },
      { key: "comp", label: "Comp" },
    ],
    preStage: { key: "listed", label: "Posted" },
    tail: { key: "location", label: "Location" },
  },
  discovery: true,
};

export const rfp: KindConfig = {
  id: "rfp",
  noun: { one: "opportunity", many: "opportunities" },
  questions: [
    {
      key: "q1",
      kind: "text",
      prompt: "What work can your business do, and what would make a contract a real win?",
      helper: "Services, clients, the kind of agency or team you want to grow into.",
      placeholder: "e.g. Event production for city and federal agencies, growing into multi-year contracts",
      starters: {
        mode: "append",
        options: [
          { label: "Bigger contracts", text: "larger contract values" },
          { label: "Multi-year", text: "multi-year contracts" },
          { label: "Prime, not sub", text: "prime contracts, not subcontracting" },
          { label: "New agencies", text: "new agencies or markets" },
          { label: "Recurring work", text: "recurring or standing work" },
        ],
      },
    },
    {
      key: "naics",
      kind: "text",
      prompt: "What NAICS codes describe your work?",
      helper: "The codes agencies search by. Look them up once; they apply to every solicitation.",
      placeholder: "e.g. 561920, 711310, 561910",
    },
    {
      key: "certs",
      kind: "text",
      prompt: "What certifications or set-asides does your business hold?",
      helper: "Certifications that qualify you for set-aside contracts.",
      placeholder: "e.g. 8(a), WOSB",
      starters: {
        mode: "toggle",
        options: [
          { label: "8(a)", text: "8(a)" },
          { label: "WOSB", text: "WOSB" },
          { label: "SDVOSB", text: "SDVOSB" },
          { label: "HUBZone", text: "HUBZone" },
          { label: "Small business", text: "Small business" },
        ],
      },
    },
    {
      key: "comp",
      kind: "comp",
      prompt: "What contract value is too small, and what would you jump for?",
      helper: "Annual contract value. Solicitations below your floor are left off your board.",
      floorKey: "floor",
      targetKey: "target",
    },
    {
      key: "geo",
      kind: "text",
      prompt: "Where can you perform the work?",
      helper: "States, cities or regions you can serve, or a delivery radius.",
      placeholder: "e.g. New York City metro, plus remote work nationwide",
      starters: {
        mode: "toggle",
        options: [
          { label: "Nationwide", text: "Nationwide" },
          { label: "Northeast", text: "Northeast" },
          { label: "My metro only", text: "My metro area only" },
        ],
      },
    },
  ],
  brief: (a) =>
    [
      `Work the business wants: ${str(a.q1) || "(not given)"}`,
      `NAICS codes: ${str(a.naics) || "(not given)"}`,
      `Certifications / set-asides: ${str(a.certs) || "(none given)"}`,
      `Contract value floor: ${str(a.floor) || "(not given)"}; would jump for: ${str(a.target) || "(not given)"}`,
      `Geographies they can serve: ${str(a.geo) || "(not given)"}`,
    ].join("\n"),
  stages: ["Reviewing", "Bid", "Submitted", "Awarded", "Lost"],
  endedStages: ["Lost"],
  defaultStage: "Reviewing",
  board: {
    columns: [
      { key: "company", label: "Agency" },
      { key: "role", label: "Opportunity" },
      { key: "value", label: "Value" },
    ],
    preStage: { key: "due", label: "Due" },
    tail: { key: "setAside", label: "Set-aside" },
  },
  /** Web search is off for rfp: it reads SAM.gov's API instead, once SAM_API_KEY is set (#272, see src/lib/sources.ts). State and city portals come later. */
  discovery: false,
};

export const kinds: Record<string, KindConfig> = { job, rfp };

/** An answer needs a letter or a number: "?????" or "..." isn't one (#1662). */
const saysSomething = (v: unknown) => /[\p{L}\p{N}]/u.test(str(v));

/** Count answered questions the same way the prototype does: a question counts once any of its fields is set. */
export function answeredCount(cfg: KindConfig, a: Record<string, string | string[]>) {
  return cfg.questions.filter((q) => {
    if (q.kind === "text") return saysSomething(a[q.key]);
    if (q.kind === "comp") return [a[q.floorKey], a[q.targetKey]].some(readablePay);
    return arr(a[q.modesKey]).length > 0 || saysSomething(a[q.areaKey]);
  }).length;
}

const OTHER_CURRENCY =
  /[₩₪₺₦₱₽₫฿]|zł|\b(?:chf|cad|aud|nzd|sgd|hkd|sek|nok|dkk|isk|pln|czk|huf|ron|bgn|try|mxn|brl|ars|clp|cop|pen|zar|aed|sar|qar|ils|cny|rmb|krw|twd|myr|thb|idr|php|vnd|ngn|kes|egp|pkr|kr|francs?|kronor|kroner|kronur|krona|krone|yuan|reais|pesos?|rand|dirhams?|shekels?|zloty)\b|(?<![a-z0-9])(?!us\$)[a-z]{1,3}\$/;
const SCALE: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };
// A pay rate per hour, week or month right after the number (or after the top of a range, "85-95/hr"). The floor is
// compared with yearly salaries, so it is annualized the way ai/pay.ts does it: 2080 hours, 52 weeks, 12 months (#941).
// Day rates (260 working days), biweekly (26) and semimonthly (24) pay too, named before weekly and monthly (#982),
// short forms included: "/d", "/biweek", "/semimonth" (#1351). "p/h" is "per hour" too, as in salary answers (#1386).
const PER_UNIT =
  /^(?:\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*k?)?\s*(?:(?:p?\/\s?|\b(?:per|an?|each)\s+)(hours?|hrs?|h|days?|d|weeks?|wks?|bi-?weeks?|bi-?wks?|months?|mos?|semi-?months?)\b|(hourly|daily|bi-?weekly|every (?:two|2) weeks|semi-?monthly|twice (?:a|per|each) month|weekly|monthly)\b)/;
// An en or em dash marks a range like a hyphen does: "$60–70/hr" (#1081).
// "$95 per project", "500/visit": a rate per something Lookout can't turn into a year (#982).
const OTHER_UNIT = /^(?:\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*k?)?\s*(?:p?\/\s?|\bper\s+)(?!y(?:ea)?rs?\b|annum\b|annual|a\b)[a-z]/;
const periods = (unit: string) => (/^(bi|every)/.test(unit) ? 26 : /^(semi|twice)/.test(unit) ? 24 : /^h/.test(unit) ? 2080 : /^d/.test(unit) ? 260 : /^w/.test(unit) ? 52 : 12);

/**
 * "$120,000" / "120k" / "120000" -> 120000; "$2M" / "2 million" -> 2000000; "$1.2B" -> 1200000000 (#482).
 * A bare number under 1,000 is thousands: no one's floor is $150 a year, so "150" and "150-170k" mean $150,000 (#761).
 * The field is free text, so words before the number ("~$150k", "USD 150,000", "about 100k") don't hide it, and a word
 * after it ("150 base") isn't a B for billions (#797). A plural like "low 200s" or "$180s" reads the whole number, not
 * the first two digits (#882). Euros, pounds and other non-dollar amounts stay unread. An hourly, weekly or monthly
 * rate is turned into a year ("$85/hr" is $176,800), and "6 figures" is not a number to filter on (#941). So is a day
 * rate, biweekly or semimonthly pay; a rate per anything else ("per project") is unread (#982).
 */
// A number that is part of a label isn't pay: "W2 $90/hr", "W-2 only", "L6 $200k", "Senior (IC4) 180k", "Level 5, $180k"
// (#1562). "USD 150,000" and "US$150k" are still amounts.
const NOT_PAY = /(?:\b(?!usd?\b)[a-z]{1,3}-?|\b(?:level|lvl|grade|band|tier|step)\s*)$/;
const labelNumber = (a: RegExpMatchArray, rest: string) =>
  a[1] === "1099" ||
  (/^(401|403|457)$/.test(a[1]) && (/^[kb]$/.test(a[2] ?? "") || /^\s*\(\s*[kb]\s*\)/.test(rest))) ||
  (/^(19|20)\d{2}$/.test(a[1]) && !a[2] && !PER_UNIT.test(rest));
/** An amount Lookout can use: "abc" and "-5" are not pay, so they don't count as an answer (#1662). */
const readablePay = (v: unknown) => !/^\s*-/.test(str(v)) && parseMoney(v) !== null;

/** What's wrong with the pay answer, in words, or null (#1662). An empty box is fine: the question is optional. */
export function payProblem(floor: unknown, target: unknown): string | null {
  if (str(floor) && !readablePay(floor)) return "Enter the floor as an amount, like 120,000.";
  if (str(target) && !readablePay(target)) return "Enter an amount, like 160,000.";
  const f = parseMoney(floor);
  const t = parseMoney(target);
  if (f !== null && t !== null && f > t) return "The floor is above the pay that would make you jump.";
  return null;
}

/** A plain dollar amount typed as digits ("115000") reads the way the welcome screen writes it ("$115,000") (#1662). */
export function tidyPay(v: string): string {
  // "95k" is an amount too, written the way people say it (#1662).
  const k = v.match(/^\s*\$?\s*(\d+(?:\.\d+)?)\s*k\s*$/i);
  if (k && Number(k[1]) >= 1) return `$${Math.round(Number(k[1]) * 1000).toLocaleString("en-US")}`;
  if (!/^\s*\$?\s*\d[\d,]*\s*$/.test(v)) return v;
  const n = parseMoney(v);
  // Only when the digits are the amount: "500", which parseMoney reads as $500k, stays as typed.
  return n !== null && n >= 1000 && n === Number(v.replace(/\D/g, "")) ? `$${n.toLocaleString("en-US")}` : v;
}

export function parseMoney(v: unknown): number | null {
  const s = str(v).toLowerCase().replace(/[,$]/g, "").replace(/(\d)\s+(?=\d{3}\b)/g, "$1");
  // Lakh, crore and LPA (lakh per annum) are rupees in words, so they stay unread like "₹" and "INR" (#1894).
  if (!s || /[€£¥₹]|\b(eur|euros?|gbp|pounds?|inr|jpy|rs|rupees?|lakhs?|lacs?|lpa|crores?)\b/.test(s) || /\bfigures?\b/.test(s)) return null;
  // Other currencies stay unread too, by code before or after the number, by symbol, or as a dollar of another country
  // ("CHF 150k", "150k CAD", "600 000 kr", "R$ 15000", "₪30,000") (#1908). "USD", "US$" and "$" are still dollars.
  if (OTHER_CURRENCY.test(str(v).toLowerCase())) return null;
  const AMOUNT = /(\d+(?:\.\d+)?)(?![\d.])\s*(k|mm|mil|million|m|bn|billion|b)?s?(?![a-z])/g;
  const found = [...s.matchAll(AMOUNT)].filter((a) => !NOT_PAY.test(s.slice(0, a.index)));
  // A tax form, a retirement plan or a year before the pay is not the pay: "1099 $90/hr", "401k + 150k", "2026 target:
  // 150k" (#1567). Only when another number follows, so "2000/month" alone is still read.
  const m = found.find((a) => !labelNumber(a, s.slice(a.index + a[0].length))) ?? found[0];
  if (!m) return null;
  const bare = parseFloat(m[1]);
  const rest = s.slice(m.index + m[0].length);
  const per = PER_UNIT.exec(rest);
  const unit = per && (per[1] || per[2]);
  if (!unit && OTHER_UNIT.test(rest)) return null;
  const n = unit
    ? bare * (m[2] ? SCALE[m[2][0]] : 1) * periods(unit)
    : bare * (m[2] ? SCALE[m[2][0]] : bare < 1000 ? 1e3 : 1);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
