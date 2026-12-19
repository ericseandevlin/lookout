import { createHash } from "node:crypto";
import { hashRoute, jobKey } from "@/lib/extension/match";

export type Scored = {
  score: number;
  reasonsMatch: string[];
  reasonsGap: string[];
  locationFit: boolean;
  dealbreaker: boolean;
  compMin: number | null;
  compMax: number | null;
};

// A gap already about pay. Whole words, so "Company is early stage" or "payments experience" don't count (#658).
const PAY_GAP = /\b(comp|compensation|pay|salary|salaries|wages?)\b/i;

/**
 * Em and en dashes become a comma: reasons are read as plain copy, and Lookout never writes one (#1531). A dash between
 * two numbers is a range, so it becomes a hyphen: "$180k–$220k" is "$180k-$220k", not "$180k, $220k" (#1766). A pay unit or
 * a time of day after the first number keeps it a range too: "$90/hr–$110/hr", "$60 an hour – $75", "10am–6pm" (#1807).
 * An en dash with no space between two letters or digits is a range in words: "Mon–Fri", "L5–L6", "Series A–B" (#1840).
 * Either end may carry a currency the pay reader knows: "US$150k – US$180k", "CHF 150k – CHF 170k", "¥8M – ¥10M",
 * "150k USD – 180k USD" (#1921). A spaced em dash is often a sentence break, so it stays a range only when the second number
 * is not smaller than the first or the first is a time of day: "$170k — $10k under your floor" is "$170k, $10k under your
 * floor" and "founded 2019 — 120 employees" is "founded 2019, 120 employees", but "$150k — $180k" is "$150k-$180k" (#2061).
 */
const CURRENCY_CODE = "USD|CAD|AUD|SGD|NZD|HKD|MXN|TWD|GBP|EUR|CHF|JPY|INR|PLN|SEK|NOK|DKK|BRL|KRW|ZAR|CNY";
const RANGE_START = new RegExp(
  String.raw`(\d[\d,.]*(?:[kKmMbBL%]|\s?[ap]\.?m\.?|\s?(?:\/\s?|an? |per )(?:hr|hour|yr|year|mo|month|wk|week)\b)?(?:\s?(?:${CURRENCY_CODE})\b)?)(\s*[\u2014\u2013]\s*)(?=(?:[A-Z]{1,2}\$|[$€£¥₹₩]|(?:${CURRENCY_CODE})\s?)?(\d[\d,.]*[kKmMbBL]?))`,
  "g",
);
const MULT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, l: 1e5 };
const amount = (n: string) => {
  const m = /^([\d,.]+?)\.?([kKmMbBL])?$/.exec(n.trim());
  if (!m) return NaN;
  return parseFloat(m[1].replace(/,/g, "")) * (m[2] ? MULT[m[2].toLowerCase()] : 1);
};
const sentenceBreak = (first: string, dash: string, second: string) =>
  dash.includes("\u2014") && /\s/.test(dash) && !/\d\s?[ap]\.?m/.test(first) && amount(second) < amount(first.match(/^\d[\d,.]*[kKmMbBL]?/)![0]);
export const noDashes = (s: string) =>
  s
    .replace(RANGE_START, (all, first: string, dash: string, second: string) => (sentenceBreak(first, dash, second) ? all : `${first}-`))
    .replace(/(?<=[\p{L}\p{N}])\u2013(?=[\p{L}\p{N}])/gu, "-")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/,\s*,/g, ",")
    .trim();

// A gap that already says the pay is under the floor. It must be about pay, so "Role is on the factory floor" doesn't count (#2368).
const FLOOR_GAP = (g: string) => /\bfloor\b/i.test(g) && (PAY_GAP.test(g) || /\$|\b(range|your floor)\b/i.test(g));

/**
 * Hard rules applied on top of the model's score. The model's score is a
 * ceiling candidate; rules can only lower it. Returns null when the find
 * should not be added at all.
 */
export function applyRules(s: Scored, floor: number | null) {
  if (s.dealbreaker) return null;
  let cap = 5;
  const gap = [...s.reasonsGap];
  const topComp = s.compMax ?? s.compMin; // One number counts as the top, even a starting pay (Eric, #877).
  if (floor && topComp && topComp < floor) {
    cap = Math.min(cap, 3);
    if (!gap.some(FLOOR_GAP)) gap.unshift("Top of the posted range is below your floor");
  }
  if (!s.locationFit) cap = Math.min(cap, 3);
  if (!topComp && !gap.some((g) => PAY_GAP.test(g))) gap.push("No comp posted");
  const score = Math.max(1, Math.min(5, Math.round(s.score), cap));
  return { score, reasonsMatch: s.reasonsMatch.slice(0, 5).map(noDashes), reasonsGap: gap.slice(0, 5).map(noDashes) };
}

/**
 * A stored find the board leaves off: its USD pay tops out under the floor (#1963). The search already cuts these when it
 * adds them (#740), but a find stored before that, or before the floor went up, is still there. Kept: no pay posted, pay
 * in another currency (the floor isn't converted, #1095), a link the person added, and a find they acted on.
 */
export function hiddenByFloor(
  f: { compMin: number | null; compMax: number | null; currency: string | null; addedVia: string; pinned: boolean; stage: string; applied: boolean },
  floor: number | null,
) {
  const top = f.compMax ?? f.compMin; // One number counts as the top, as in applyRules (#877).
  if (!floor || !top || top >= floor || (f.currency ?? "USD") !== "USD") return false;
  return f.addedVia !== "manual" && !f.pinned && f.stage === "Not applied" && !f.applied;
}

/**
 * Letters and digits from scripts other than Latin (Japanese, Cyrillic, Greek, Arabic and so on), which the a-z/0-9 key
 * drops. Latin letters (accented ones too) and ASCII digits are removed here, so text in Latin script alone adds nothing
 * and every key stored before #1075 stays the same.
 */
const otherScript = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{Script=Latin}0-9]\p{M}*/gu, " ")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();

/** Latin letters NFKD leaves whole, spelled the way a plain-ASCII page writes them. */
const FOLD: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };

/**
 * Accents dropped from Latin letters, so "Montréal" keys as "Montreal" whether the é is stored as one character or as e
 * plus a combining mark (#1269). Only the a-z pass uses it: non-Latin text keeps its marks in otherScript.
 */
const foldLatin = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (c) => FOLD[c]);

/** The a-z/0-9 words, then any non-Latin words, so "メルカリ" and "ソニー" no longer both normalize to "" (#1075). */
const withOtherScript = (s: string, fold = true) => {
  const latin = (fold ? foldLatin(s) : s.toLowerCase()).replace(/[^a-z0-9]+/g, " ").trim();
  const other = otherScript(s);
  return other ? `${latin} ${other}`.trim() : latin;
};

const normPart = (fold: boolean) => (s: string) => withOtherScript(s.replace(/\(.*?\)/g, " "), fold);

/** A title with its parentheticals kept, to tell "Designer (Payments)" from "Designer (Identity)" (#838). */
export const fullTitle = (t: string) => withOtherScript(t);

// A legal form after the name: "Acme, Inc." on the ATS page is "Acme" on LinkedIn (#1645). Only at the end, so "Co-op" and
// "Limited Brands" keep theirs; "Pty Ltd" goes as a pair.
const US_FORM = /(?:[\s,]+(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|ag|s\.a|sa|b\.v|bv|pty|llp|l\.p|lp)\.?)+\s*$/i;
// Forms from other countries too (#1831): "Acme Pvt Ltd" and "Acme Private Limited" (India), "Acme Pte Ltd" (Singapore),
// "Acme SE", "N.V.", "AB", "Oy", "A/S", "SAS", "S.p.A.", "S.r.l.", "S.L.", "Ltda", "K.K.", "Sdn Bhd", "GmbH & Co. KG", and
// "& Co." as a pair, so "Acme & Co." is not "Acme &". Forms that are also words ("spa", "as") only with their dots.
const FORMS = String.raw`inc|incorporated|llc|l\.l\.c|ltd|ltda|limited|private(?=\s+limited\b)|pvt|pte|corp|corporation|(?:(?:&|and)\s+)?co|(?:(?:&|and)\s+)?company|gmbh|kg|plc|ag|se|s\.a|sa|s\.a\.s|sas|s\.p\.a|s\.r\.l|srl|s\.l|n\.v|nv|b\.v|bv|ab|oyj?|a\/s|k\.k|sdn|bhd|pty|llp|l\.p|lp`;
// Before #2615, without the forms below: "Acme ApS" was keyed as "acme aps".
const LEGAL_FORM_UNTIL_2615 = new RegExp(String.raw`(?:[\s,]+(?:${FORMS})\.?)+\s*$`, "i");
// Denmark's "ApS", Norway's "ASA", Poland's "Sp. z o.o.", Czech and Slovak "s.r.o.", Hungary's "Kft." and "Zrt." and the
// Balkan "d.o.o." too (#2615). Norway's bare "AS" stays, as above.
const LEGAL_FORM = new RegExp(String.raw`(?:[\s,]+(?:${FORMS}|aps|asa|sp\.?\s*z\s*o\.?\s*o|s\.r\.o|kft|zrt|d\.o\.o)\.?)+\s*$`, "i");
export const bareCompany = (c: string) => c.replace(LEGAL_FORM, "").trim() || c;
const bareCompanyUntil2615 = (c: string) => c.replace(LEGAL_FORM_UNTIL_2615, "").trim() || c;
// "The Home Depot" on one site is "Home Depot" on another (#1914): a leading "The" goes from the key's company too, unless
// nothing would be left.
const withoutThe = (b: string) => b.replace(/^the\s+(?=\S)/i, "").trim() || b;
const plainCompany = (c: string) => withoutThe(bareCompany(c));
const plainCompanyUntil2615 = (c: string) => withoutThe(bareCompanyUntil2615(c));
/** The company as keyed from #1645 until #1831, with only the forms then known dropped. */
const usBareCompany = (c: string) => c.replace(US_FORM, "").trim() || c;

// "Sr. Product Designer" on LinkedIn is "Senior Product Designer" on the ATS (#1828). Whole words of the folded title only.
const spellRank = (t: string) => t.replace(/\b(?:sr|snr)\b/g, "senior").replace(/\bjr\b/g, "junior");

// More of one title written two common ways (#1913): "VP", "V.P.", "SVP", "EVP" and "AVP" are vice presidents, "Mgr" a manager and
// "Dir" a director. "VP of Design" is "VP, Design": an "of" right after the leading role goes, so "Head of Design" is
// "Head, Design" too. "Designer II" is "Designer 2", and I, III and IV likewise; "Designer I" stays apart from "Designer II".
const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4" };
const spellTitleUntil2616 = (t: string) =>
  spellRank(t)
    .replace(/\bsvp\b/g, "senior vice president")
    .replace(/\bevp\b/g, "executive vice president")
    .replace(/\bavp\b/g, "assistant vice president")
    .replace(/\b(?:vp|v p)\b/g, "vice president")
    .replace(/\bmgr\b/g, "manager")
    .replace(/\bdir\b/g, "director")
    .replace(/^((?:(?:senior|executive|assistant|associate|group) )*(?:vice president|director|head|manager)) of (?=\S)/, "$1 ")
    .replace(/\b(?:i{1,3}|iv)\b/g, (r) => ROMAN[r]);
// "User Experience" is "UX" and "User Interface" is "UI" (#2616): "Lead User Experience Designer" is "Lead UX Designer".
const spellTitleUntil2703 = (t: string) => spellTitleUntil2616(t).replace(/\buser experience\b/g, "ux").replace(/\buser interface\b/g, "ui");
// "UI/UX Designer" is "UX/UI Designer" (#2703), and so are "UI & UX" and "UX and UI": the pair in one order.
const spellTitle = (t: string) => spellTitleUntil2703(t).replace(/\b(?:ui (?:and )?ux|ux and ui)\b/g, "ux ui");

type Bare = (c: string) => string;
const asWritten: Bare = (c) => c;
type Spell = (t: string) => string;
const unspelled: Spell = (t) => t;

// One city written two common ways (#1830): "New York City" and "NYC" are "New York", "St. Louis" is "Saint Louis", "Ft.
// Lauderdale" is "Fort Lauderdale", "Mt. Vernon" is "Mount Vernon", and "Washington D.C." is "Washington" as in
// "Washington, DC". The whole folded city only, and the short forms only as its first word.
const spellCity = (l: string) =>
  l
    .replace(/^(?:nyc|new york city)$/, "new york")
    .replace(/^st (?=\S)/, "saint ")
    .replace(/^ft (?=\S)/, "fort ")
    .replace(/^mt (?=\S)/, "mount ")
    .replace(/^washington d ?c$/, "washington");

// A metro area where the other site writes the city (#2298): LinkedIn's "New York City Metropolitan Area", "Greater Boston",
// "San Francisco Bay Area" and "Greater Toronto Area" are New York, Boston, San Francisco and Toronto. A leading "Greater"
// and a trailing "Metropolitan Area", "Metro Area", "Metro", "Area" or "Bay Area" go from the whole folded city, before the
// spellings above. "Bay Area" alone names no city and stays, and so does a city with nothing left.
const withoutMetro = (l: string) => {
  if (l === "bay area") return l;
  const m = l
    .replace(/^greater (?=\S)/, "")
    .replace(/(?<=\S) (?:bay area|(?:metropolitan|metro) area|metropolitan|metro|metroplex|area)$/, "")
    .trim();
  return m || l;
};
const spellMetroCity = (l: string) => spellCity(withoutMetro(l));

// A work mode written before the place (#2302): "Hybrid - New York, NY", "On-site: Austin, TX" and "Hybrid in New York" are
// New York and Austin, as "New York, NY (Hybrid)" already is. Only with a dash, colon, bar or "in" after it, so a place
// that starts with one of these words stays. Remote stays with remoteFirst, which keeps the country it names.
const LEADING_MODE = /^\s*(?:hybrid|on[\s-]?site|in[\s-]?office)(?:\s*[-–—:|]\s*|\s+in\s+)(?=\S)/i;
const withoutLeadingMode = (location: string) => location.replace(LEADING_MODE, "");

// The first of several places, as region() reads it (#2384): "New York; San Francisco", "NYC | SF" and "New York / Remote"
// are New York, as "New York, NY; San Francisco, CA" already was. A mode after the city goes like one before it: "San
// Francisco - Hybrid" is San Francisco, and so is "Remote - San Francisco, CA". "Remote - US" stays with remoteFirst.
const TRAILING_MODE = /\s*[-–—:]\s*(?:hybrid|on[\s-]?site|in[\s-]?office)\s*$/i;
const LEADING_REMOTE = /^\s*remote\s*[-–—:]\s*(?=[^,]+,)/i;
const onePlace = (location: string) => {
  if (/^Remote, /.test(location)) return location;
  const first = location.split(OTHER_PLACES)[0].replace(LEADING_REMOTE, "");
  const i = first.indexOf(",");
  return i < 0 ? first.replace(TRAILING_MODE, "") : first.slice(0, i).replace(TRAILING_MODE, "") + first.slice(i);
};

// The country first, as iCIMS and Taleo write it (#2396): "US-NY-New York" and "CA-ON-Toronto" are "New York, NY" and
// "Toronto, ON", and "USA - New York" is "New York", as LinkedIn writes them. The middle code must be a state of that
// country, and a work mode ("USA - Remote") stays as it is.
const CODED_PLACE = /^\s*(us|usa|ca|can)\s*-\s*([a-z]{2})\s*-\s*([^-–—,;|/]+?)\s*$/i;
const COUNTRY_THEN_CITY = /^\s*(?:us|usa|united states)\s*[-–—]\s*([^-–—,;|/]+?)\s*$/i;
// Taleo also writes the names in full (#2415): "United States-Texas-Dallas" and "USA-Texas-Dallas" are "Dallas, TX", and
// "Canada - Toronto" is "Toronto". The state or province must be one of that country's, by code or by name.
const NAMED_PLACE = /^\s*(us|usa|united states(?: of america)?|ca|can|canada)\s*-\s*([a-z][a-z .]*?)\s*-\s*([^-–—,;|/]+?)\s*$/i;
const NAMED_COUNTRY_THEN_CITY = /^\s*(?:us|usa|united states(?: of america)?|canada)\s*[-–—]\s*([^-–—,;|/]+?)\s*$/i;
const cityFirst = (location: string, names: boolean) => {
  const c = (names ? NAMED_PLACE : CODED_PLACE).exec(location);
  const country = c && (/^(?:us|united)/i.test(c[1]) ? "us" : "ca");
  const state = c && STATES.get(c[2].toLowerCase().replace(/\s+/g, " "));
  if (c && state?.startsWith(`${country}-`) && (names || state === `${country}-${c[2].toLowerCase()}`)) return `${c[3]}, ${state.slice(3).toUpperCase()}`;
  const t = (names ? NAMED_COUNTRY_THEN_CITY : COUNTRY_THEN_CITY).exec(location);
  if (t && !/\b(?:remote|hybrid|on[\s-]?site|in[\s-]?office|anywhere)\b/i.test(t[1])) return t[1];
  return location;
};

// A title that ends in its own place (#1915): "Senior Product Designer - New York" on the ATS is "Senior Product Designer" in
// New York on a job board. After a spaced dash, an en or em dash, a bar or a comma, a rest that is the posting's own city
// (its first part, so "- New York, NY" counts) or a work mode ("Remote", "Hybrid", "Remote US") goes from the title. Any
// other rest stays: "Designer, Payments" and "Designer - Growth" are other jobs. "Front-End Designer" has no spaced dash.
// The rule as first written took any word beside a mode, so "Designer, Growth - Remote" ("growth remote") lost its team and
// keyed as "Designer", like "Designer, Payments - Remote" (#2056). Kept only for the frozen key below.
const LOOSE_WORK_MODE = /^(?:(?:fully|100) )?(?:remote|hybrid|onsite|on site|in office)(?: [a-z]{2,})?$|^[a-z]{2,} (?:remote|hybrid)$/;
// Now the word beside a mode must be a place ("Remote US", "EMEA Remote") or say more about the mode ("Remote First").
// "Remote Sensing" and "Hybrid Cloud" are work, not a mode.
const MODE_WORD = /^(?:first|friendly|only|ok|optional|eligible|available|possible|eu|emea|apac|latam|europe|americas|north america|global|worldwide|anywhere)$/;
const workMode = (rest: string) => {
  const m = /^(?:(?:fully|100) )?(?:remote|hybrid|onsite|on site|in office)(?: (.+))?$/.exec(rest) ?? /^(.+) (?:remote|hybrid)$/.exec(rest);
  return !!m && (!m[1] || MODE_WORD.test(m[1]) || known(m[1]));
};
const TITLE_SPLIT = /\s+-\s+|\s*[–—|]\s*|\s*,\s*/g;
type Own = ReturnType<typeof region> | null;
// The posting's own state or country at the end of the title goes too (#2414): "Senior Product Designer - US" in "Remote,
// US", "- Canada" in "Remote, Canada" and "- NY" in "New York, NY" are "Senior Product Designer" there. Only the place the
// posting itself is in, so "Designer - Canada" in "Remote, US" keeps it, and "Designer - US" and "Designer - Canada" stay
// two jobs (placesDiffer tells their places apart).
const ownPlace = (rest: string, own: Own) => {
  if (!own) return false;
  const r = rest.replace(/\b([a-z]) (?=[a-z]\b)/g, "$1");
  const state = STATES.get(r);
  const country = COUNTRIES.get(r);
  const abroad = COUNTRY_NAME[r.replace(/^the (?=\S)/, "")] ?? r.replace(/^the (?=\S)/, "");
  return (!!state && state === own.state) || (!!country && country === own.country) || (!state && !country && ABROAD.has(abroad) && abroad === own.country);
};
// An employment type at the end goes too (#2618): "Product Designer - Contract", "Product Designer, Full-time" and "| Part-time"
// are "Product Designer", as "Product Designer (Contract)" already was with its bracket dropped.
const EMPLOYMENT_TYPE =
  /^(?:(?:\d+ (?:month|mo|week|wk)s? )?contract(?:or)?(?: (?:to hire|to perm|to permanent|role|position))?|full time|fulltime|part time|parttime|temporary|temp|freelance|permanent|perm|fixed term)$/;
const placelessTitle = (title: string, city: string, loose = false, own: Own = null, renamed = false, types = false) => {
  for (const m of title.matchAll(TITLE_SPLIT)) {
    const head = title.slice(0, m.index).trim();
    const rest = title.slice(m.index + m[0].length);
    if (!normPart(true)(head)) continue;
    const spelledPlace = spellCity(normPart(true)(rest.split(",")[0]));
    const place = renamed ? cityName(spelledPlace) : spelledPlace;
    const mode = normPart(true)(rest);
    if ((city && place === city) || (loose ? LOOSE_WORK_MODE.test(mode) : workMode(mode)) || ownPlace(mode, own) || (types && EMPLOYMENT_TYPE.test(mode))) return head;
  }
  return title;
};

const key = (
  company: string,
  title: string,
  location: string,
  fold: boolean,
  bare: Bare = fold ? plainCompany : asWritten,
  spell: Spell = fold ? spellTitle : unspelled,
  city: boolean | "metro" | "mode" | "places" | "coded" | "named" | "spaced" | "remote" | "renamed" = fold && "renamed",
  // true drops a city or work mode at the end of the title (#1915), "loose" with the rule as first written (#2056), and
  // "region" also the posting's own state or country (#2414), and "types" also an employment type (#2618).
  titlePlace: boolean | "loose" | "region" | "types" = fold && "types",
) => {
  const renamed = city === "renamed";
  const anyRemote = city === "remote" || renamed;
  const spaced = city === "spaced" || anyRemote;
  const late = city === "mode" || city === "places" || city === "coded" || city === "named" || spaced;
  const place = late ? withoutLeadingMode(anyRemote ? withoutFully(location) : location) : location;
  const where = fold ? remoteFirst(place) : place;
  const one = city === "places" ? onePlace(where) : city === "coded" || city === "named" || spaced ? cityFirst(onePlace(where), city !== "coded") : where;
  const [c, l1] = [bare(company), one.split(",")[0]].map(normPart(fold));
  const l0 = spaced ? withoutSpacedState(l1).city : l1;
  // true spells the city as it was keyed before #2298, with a metro area kept; "metro" drops that too, "mode" also
  // drops a work mode written before the place (#2302), "places" keeps only the first place, without a mode after it (#2384),
  // "coded" also reads a country-first place as its city (#2396), "named" reads one with full names too (#2415), and
  // "spaced" drops a state code written after the city without a comma (#2527), and "remote" reads "Fully Remote" and
  // "Remote - Worldwide" as "Remote" (#2533), and "renamed" keys a city with two names under one (#2534).
  const spelled = city === "metro" || late ? spellMetroCity(l0) : city ? spellCity(l0) : l0;
  const plain = anyRemote ? plainRemote(spelled) : spelled;
  const l = renamed ? cityName(plain) : plain;
  const t = normPart(fold)(titlePlace ? placelessTitle(title, l, titlePlace === "loose", titlePlace === "region" || titlePlace === "types" ? region(one, spaced) : null, renamed, titlePlace === "types") : title);
  return (
    // nosemgrep: javascript.lang.security.audit.node-sha1.node_sha1 -- SHA-1 here only fingerprints postings for dedupe, not security
    createHash("sha1")
      // The legacy key (fold false) keeps the location as written, so postings stored before #1514 are still matched.
      .update([c, spell(t), l].join("|"))
      .digest("hex")
  );
};

// A requisition number written in the title (#2705): "Product Designer [REQ-1234]", "Product Designer - JR12345", "Product
// Designer | Req #4410", "Product Designer #123" and "R0123456 Product Designer" are "Product Designer" on a job board that
// drops the number. A number in parentheses already went with them. Only at the start or end, and only with a req, job, ref
// or ID word, a "#", a Workday-style R or JR code, or 5 or more digits after a separator, so "Designer 2", "Intern 2025" and
// "Designer, Level 3" keep theirs.
const REQ_CODE = String.raw`(?:(?:req(?:uisition)?|job|ref(?:erence)?|posting)(?:\s*(?:id|no\.?|number|code))?\s*[:#]?\s*[a-z]{0,3}[-_]?\d[\w-]*|(?:id|no\.?)\s*[:#]\s*[a-z]{0,3}[-_]?\d[\w-]*|#\s*[a-z]{0,3}[-_]?\d[\w-]*|j?r[-_]?\d{4,}|\d{5,}|\d{4}-\d{3,})`;
const TRAILING_REQ = new RegExp(String.raw`(?:\s*[-–—|:,]\s*|\s+)[\[(]?\s*${REQ_CODE}\s*[\])]?\s*$`, "i");
const BRACKETED_REQ = new RegExp(String.raw`\s*\[\s*${REQ_CODE}\s*\]\s*$`, "i");
const LEADING_REQ = new RegExp(String.raw`^\s*[\[(]?\s*${REQ_CODE}\s*[\])]?(?:\s*[-–—|:,]\s*|\s+)(?=\S)`, "i");
const withoutReqId = (title: string) => {
  const t = title.replace(BRACKETED_REQ, "").replace(TRAILING_REQ, "").replace(LEADING_REQ, "").trim();
  return t || title;
};

// A bracketed part of the title goes before the title is split at its commas and dashes (#2714): "Designer (New York, NY)" split
// inside the bracket and kept "designer new york", and "Head of Design (Remote - US)" kept "head of design remote". Square
// brackets go like round ones, so "Designer [Remote]" is "Designer (Remote)". fullTitle still keeps them to tell two jobs apart (#838).
const withoutBrackets = (title: string) => title.replace(/\([^()]*\)|\[[^[\]]*\]/g, " ").replace(/\s+/g, " ").trim() || title;

export const fingerprint = (company: string, title: string, location: string) => key(company, withoutBrackets(withoutReqId(title)), location, true);

/**
 * The key stored from #2705 until #2714, with a bracket that holds a comma or a dash split ("designer new york") and a
 * square bracket kept. The same as fingerprint for a title without one. baseKey looks it up so a posting saved under it is
 * matched, not saved again.
 */
export const bracketFingerprint = (company: string, title: string, location: string) => key(company, withoutReqId(title), location, true);

/**
 * The key stored until #2705, with a requisition number in the title kept ("product designer jr12345"). The same as
 * fingerprint for a title without one. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const reqFingerprint = (company: string, title: string, location: string) => key(company, title, location, true);

// Remote with nothing that limits where (#2533): "Fully Remote", "100% Remote" and "Remote - US" with "fully" are "Remote"
// and "Remote - US", and "Remote - Worldwide", "Worldwide" and "Anywhere" are "Remote", as "Remote (Worldwide)" already was.
// Only before the word "remote", so a place stays as it is.
const withoutFully = (location: string) => location.replace(/^\s*(?:fully|completely|100\s*%|100 percent)\s+(?=remote\b)/i, "");
const plainRemote = (folded: string) =>
  /^remote (?:worldwide|anywhere|global(?:ly)?|everywhere)$|^(?:worldwide|anywhere|global|everywhere)(?: remote)?$/.test(folded) ? "remote" : folded;

// One city with an old and a new name, or an English and a local one (#2534): "Bangalore" is "Bengaluru", "Gurgaon" is
// "Gurugram", "Bombay" is "Mumbai", "Calcutta" is "Kolkata", "Madras" is "Chennai", "München" and "Muenchen" are "Munich",
// and "Köln" is "Cologne". The whole folded city only.
const CITY_NAMES: Record<string, string> = {
  bangalore: "bengaluru",
  gurgaon: "gurugram",
  bombay: "mumbai",
  calcutta: "kolkata",
  madras: "chennai",
  munchen: "munich",
  muenchen: "munich",
  koln: "cologne",
  koeln: "cologne",
};
const cityName = (folded: string) => (Object.hasOwn(CITY_NAMES, folded) ? CITY_NAMES[folded] : folded);

/**
 * The key stored from #2618 until #2703, with "UI/UX" and "UX/UI" in the title in the order written. The same as
 * fingerprint for a title with neither. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const pairFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompany, spellTitleUntil2703);

/**
 * The key stored from #2616 until #2618, with an employment type after a dash, comma or bar kept in the title ("product
 * designer contract"). The same as fingerprint for a title without one. baseKey looks it up so a posting saved under it is
 * matched, not saved again.
 */
export const typeFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompany, spellTitleUntil2703, "renamed", "region");

/**
 * The key stored from #2615 until #2616, with "User Experience" and "User Interface" in the title as written. The same as
 * fingerprint for a title with neither. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const uxFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompany, spellTitleUntil2616, "renamed", "region");

/**
 * The key stored from #2534 until #2615, with "ApS", "ASA", "Sp. z o.o.", "s.r.o.", "Kft.", "Zrt." and "d.o.o." kept in the
 * company ("acme aps"). The same as fingerprint for a company with none. baseKey looks it up so a posting saved under it is
 * matched, not saved again.
 */
export const formFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "renamed", "region");

/**
 * The key stored from #2533 until #2534, with a city's other name keyed as written ("bangalore" and "bengaluru"). The same
 * as fingerprint for any other place. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const remoteFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "remote", "region");

/**
 * The key stored from #2527 until #2533, with "Fully Remote" and "Remote - Worldwide" keyed as written. The same as
 * fingerprint for any other place. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const spacedStateFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "spaced", "region");

/**
 * The key stored from #2414 until #2527, with a state code written after the city without a comma kept in the city ("austin
 * tx" for "Austin TX"). The same as fingerprint for any other place. baseKey looks it up so a posting saved under it is
 * matched, not saved again.
 */
export const commaStateFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "named", "region");

// A state or province code after the city with no comma between (#2527): "Austin TX", "New York NY 10001", "Sydney NSW". Codes
// only, never a state's name ("Kansas City" stays), and only after a word of the city's own. Australia's three short codes
// are read as SUBDIVISION reads them.
const SPACED_STATE = /^(.*[a-z].*?) ([a-z]{2,3})(?: \d+)?$/;
const withoutSpacedState = (folded: string): { city: string; code: string | null } => {
  const m = SPACED_STATE.exec(folded);
  if (!m || !(US_STATES[m[2]] || CA_PROVINCES[m[2]] || /^(?:nsw|vic|qld)$/.test(m[2]))) return { city: folded, code: null };
  return { city: m[1], code: m[2] };
};

/**
 * The key stored from #2415 until #2414, with the posting's own state or country at the end of the title kept ("senior
 * product designer us" for "Senior Product Designer - US" in "Remote, US"). The same as fingerprint for a title without
 * one. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const ownRegionTitleFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "named", true);

/**
 * The key stored from #2396 until #2415, with a country-first place read only in codes ("United States-Texas-Dallas" keyed
 * as written). The same as fingerprint for any other place. baseKey looks it up so a posting saved under it is matched, not
 * saved again.
 */
export const codedPlaceFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "coded", true);

/**
 * The key stored from #2384 until #2396, with a country-first place kept as written ("us ny new york" for "US-NY-New
 * York"). The same as fingerprint for any other place. baseKey looks it up so a posting saved under it is matched, not
 * saved again.
 */
export const onePlaceFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "places", true);

/**
 * The key stored from #2302 until #2384, with every place up to the first comma and a mode after the city kept ("new york
 * san francisco" for "New York; San Francisco"). The same as fingerprint for one place. baseKey looks it up so a posting
 * saved under it is matched, not saved again.
 */
export const modeBeforeFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "mode", true);

/**
 * The key stored from #2298 until #2302, with a work mode before the place kept ("hybrid new york" for "Hybrid - New
 * York, NY"). The same as fingerprint for a location without one. baseKey looks it up so a posting saved under it is
 * matched, not saved again.
 */
export const leadingModeFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, "metro", true);

/**
 * The key stored until #2298, with a metro area kept as written ("greater boston" for "Greater Boston"). The same as
 * fingerprint for a city with no metro words. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const metroAreaFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, true, true);

/**
 * The key stored from #1915 until #2056, with any word beside a work mode taken as part of the mode ("Designer, Growth -
 * Remote" keyed as "designer"). The same as fingerprint for every other title. baseKey looks it up so a posting saved under
 * it is matched, not saved again.
 */
export const looseModeFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, true, "loose");

/**
 * The key stored from #1645 until #1828, with "Sr." and "Jr." in the title as written. The same as fingerprint for a title
 * with neither. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const unspelledFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, usBareCompany, unspelled, false, false);

/**
 * The key stored from #1914 until #1915, with a place at the end of the title kept ("senior product designer new york").
 * The same as fingerprint for a title without one. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const placedTitleFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, plainCompanyUntil2615, spellTitleUntil2616, true, false);

/**
 * The key stored from #1913 until #1914, with a leading "The" kept in the company ("the home depot"). The same as
 * fingerprint for a company without it. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const withTheFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, bareCompanyUntil2615, spellTitleUntil2616, true, false);

/**
 * The key stored from #1830 until #1913, with only "Sr." and "Jr." spelled out in the title ("vp of design" as written). The
 * same as fingerprint for a title with none of the newer forms. baseKey looks it up so a posting saved under it is matched,
 * not saved again.
 */
export const rankOnlyFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, bareCompanyUntil2615, spellRank, true, false);

/**
 * The key stored from #1831 until #1830, with the city as written ("new york city", "st louis"). The same as
 * fingerprint for a city with no other spelling. baseKey looks it up so a posting saved under it is matched, not saved again.
 */
export const unspelledCityFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, bareCompanyUntil2615, spellRank, false, false);

/**
 * The key stored from #1828 until #1831, with only US and a few other legal forms dropped ("acme pvt" for "Acme Pvt Ltd").
 * The same as fingerprint for a company with none of the newer forms. baseKey looks it up so a posting saved under it is
 * matched, not saved again.
 */
export const usFormFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, usBareCompany, spellRank, false, false);

/**
 * The key stored from #1269 until #1645, with the company's legal form kept ("acme inc"). The same as fingerprint for a
 * company with none. postingKey looks it up so a posting saved under it is matched, not saved again.
 */
export const suffixedFingerprint = (company: string, title: string, location: string) => key(company, title, location, true, asWritten, unspelled, false, false);

/**
 * The key stored before #1269, when an accented letter became a space ("montr al"). The same as fingerprint for text with
 * no accents. postingKey looks it up so a posting saved under it is matched, not saved again.
 */
export const legacyFingerprint = (company: string, title: string, location: string) => key(company, title, location, false);

const US_STATES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut",
  de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois",
  in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland",
  ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska",
  nv: "nevada", nh: "new hampshire", nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina",
  nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island",
  sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia",
  wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming", pr: "puerto rico",
};
// None of these codes is also a US state's.
const CA_PROVINCES: Record<string, string> = {
  ab: "alberta", bc: "british columbia", mb: "manitoba", nb: "new brunswick", nl: "newfoundland and labrador",
  ns: "nova scotia", nt: "northwest territories", nu: "nunavut", on: "ontario", pe: "prince edward island",
  qc: "quebec", sk: "saskatchewan", yt: "yukon",
};
/** A state or province, by code or name, as "us-ny" or "ca-on". "CA" is California, the way US postings write it. */
const STATES = new Map<string, string>(
  (
    [
      ["us", US_STATES],
      ["ca", CA_PROVINCES],
    ] as const
  ).flatMap(([c, m]) => Object.entries(m).flatMap(([code, name]) => [[code, `${c}-${code}`] as const, [name, `${c}-${code}`] as const])),
);
const COUNTRIES = new Map<string, string>([
  ...["us", "usa", "u s", "u s a", "united states", "united states of america", "america"].map((n) => [n, "us"] as const),
  ...["uk", "u k", "gb", "united kingdom", "great britain", "britain", "england", "scotland", "wales", "northern ireland"].map((n) => [n, "gb"] as const),
  ["canada", "ca"],
]);

// Words that say how someone works in a place, not which place. "or", "in" and "on" alone are Oregon, Indiana and
// Ontario, so they go only as a joining word ("NY or Remote") or as "in office" and "on site".
const QUALIFIER = /\b(?:remote|hybrid|on ?site|in ?office|metro(?:politan)?|area|only|based)\b/g;
const withoutQualifier = (p: string) =>
  p
    .replace(QUALIFIER, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:or|and) (?=\S)|(?<=\S) (?:or|and)$/g, "");

// Words in "Remote (...)" that are terms of the job, not a place (#1555).
const NOT_PLACE = /^(?:(?:full|part) ?time|contract(?:or)?|temporary|temp|permanent|freelance|flexible|anywhere|ft|pt)$/;

const known = (p: string) => STATES.has(p) || COUNTRIES.has(p);

// Countries whose ISO code is also a US state's or Canadian province's: ATS feeds write "Berlin, DE" and LinkedIn
// writes "Berlin, Germany", and DE alone reads as Delaware (#1561). Each code with the names that country goes by.
const ISO_CLASH: Record<string, string[]> = {
  al: ["albania"], ar: ["argentina"], az: ["azerbaijan"], co: ["colombia"], de: ["germany", "deutschland"],
  ga: ["gabon"], id: ["indonesia"], il: ["israel"], in: ["india"], ky: ["cayman islands"], la: ["laos"],
  ma: ["morocco"], md: ["moldova"], me: ["montenegro"], mn: ["mongolia"], mo: ["macao", "macau"], mt: ["malta"],
  nc: ["new caledonia"], ne: ["niger"], nl: ["netherlands", "the netherlands", "holland"], pa: ["panama"],
  pe: ["peru"], sc: ["seychelles"], sd: ["sudan"], sk: ["slovakia"], tn: ["tunisia"], va: ["vatican", "vatican city"],
};

// Two-letter country codes that are not also a state's or province's, and a few second names, as the name region()
// reads for that country: ATS feeds write "Paris, FR" and LinkedIn writes "Paris, France" (#1677). Only region() reads
// these, so the fingerprint and remoteFirst are unchanged.
const COUNTRY_NAME: Record<string, string> = {
  ae: "united arab emirates", at: "austria", au: "australia", be: "belgium", bg: "bulgaria", br: "brazil",
  ch: "switzerland", cl: "chile", cn: "china", cr: "costa rica", cz: "czech republic", dk: "denmark", ee: "estonia",
  eg: "egypt", es: "spain", fi: "finland", fr: "france", gr: "greece", hk: "hong kong", hr: "croatia", hu: "hungary",
  ie: "ireland", is: "iceland", it: "italy", jp: "japan", ke: "kenya", kr: "south korea", lt: "lithuania",
  lu: "luxembourg", lv: "latvia", mx: "mexico", my: "malaysia", ng: "nigeria", no: "norway", nz: "new zealand",
  ph: "philippines", pk: "pakistan", pl: "poland", pt: "portugal", ro: "romania", rs: "serbia", se: "sweden",
  sg: "singapore", si: "slovenia", th: "thailand", tr: "turkey", tw: "taiwan", ua: "ukraine", uy: "uruguay",
  vn: "vietnam", za: "south africa",
  uae: "united arab emirates", czechia: "czech republic", turkiye: "turkey", korea: "south korea",
  "republic of korea": "south korea",
  // A country's own name and a second English one: "Berlin, Deutschland" and "Amsterdam, Holland" against the English
  // name LinkedIn writes (#1677).
  holland: "netherlands", deutschland: "germany", espana: "spain", italia: "italy", brasil: "brazil",
  osterreich: "austria", schweiz: "switzerland", suisse: "switzerland", svizzera: "switzerland", polska: "poland",
  sverige: "sweden", norge: "norway", danmark: "denmark", suomi: "finland", nippon: "japan", nihon: "japan",
  "republic of ireland": "ireland", eire: "ireland", "people s republic of china": "china", prc: "china",
};

// States and regions outside the US and Canada, as the country region() reads for them: ATS feeds write "Munich,
// Bavaria" and LinkedIn writes "Munich, Germany" (#1702). Names as normPart folds them; no code that is also a US
// state's or a Canadian province's.
const SUBDIVISION: Record<string, string> = Object.fromEntries(
  (
    [
      ["australia", ["new south wales", "nsw", "victoria", "vic", "queensland", "qld", "western australia", "south australia", "tasmania", "australian capital territory", "northern territory"]],
      ["germany", ["bavaria", "bayern", "berlin", "hamburg", "hesse", "hessen", "baden wurttemberg", "baden wuerttemberg", "north rhine westphalia", "nordrhein westfalen", "lower saxony", "niedersachsen", "saxony", "sachsen", "brandenburg", "schleswig holstein", "rhineland palatinate", "rheinland pfalz", "thuringia", "thuringen", "bremen"]],
      ["india", ["karnataka", "maharashtra", "tamil nadu", "telangana", "delhi", "nct of delhi", "haryana", "uttar pradesh", "west bengal", "gujarat", "kerala", "andhra pradesh", "rajasthan", "ka", "mh", "tg", "ts", "dl", "up", "wb", "gj", "kl", "ap", "rj"]],
      ["spain", ["catalonia", "catalunya", "cataluna", "community of madrid", "comunidad de madrid", "andalusia", "andalucia", "valencian community", "comunidad valenciana", "basque country", "pais vasco"]],
      ["netherlands", ["north holland", "noord holland", "south holland", "zuid holland", "north brabant", "noord brabant"]],
      ["france", ["ile de france", "auvergne rhone alpes", "provence alpes cote d azur", "occitanie", "nouvelle aquitaine", "hauts de france"]],
      ["italy", ["lombardy", "lombardia", "lazio", "piedmont", "piemonte", "emilia romagna", "tuscany", "toscana", "veneto"]],
      ["ireland", ["county dublin", "co dublin", "leinster", "county cork", "co cork"]],
      ["brazil", ["sao paulo", "rio de janeiro", "minas gerais"]],
      ["mexico", ["jalisco", "nuevo leon", "cdmx", "ciudad de mexico"]],
      ["poland", ["masovia", "masovian", "mazowieckie", "lesser poland", "malopolskie"]],
      ["japan", ["tokyo", "osaka", "kanagawa"]],
      ["china", ["guangdong", "zhejiang", "jiangsu"]],
    ] as const
  ).flatMap(([country, names]) => names.map((n) => [n, country])),
);

// Every country name region() reads outside the US and Canada, so a state code beside one is known to be that country's.
const ABROAD = new Set([...Object.values(COUNTRY_NAME), ...Object.values(ISO_CLASH).flat(), ...Object.values(SUBDIVISION)].map((n) => n.replace(/^the (?=\S)/, "")));

/**
 * "Remote - US", "US Remote", "USA (Remote)" and "Remote – United States" as "Remote, US", the way "Remote, US" and
 * "Remote (US)" already key: the fingerprint keeps only the text before the first comma, so one remote job written two
 * ways was two finds (#1514). Only a known country: "New York (Remote)" names a city and stays as it is.
 */
export function remoteFirst(location: string) {
  const i = location.indexOf(",");
  const first = i < 0 ? location : location.slice(0, i);
  if (!/\bremote\b/i.test(first)) return location;
  const rest = normPart(true)(first.replace(/[()]/g, " "))
    .replace(/\bremote\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b([a-z]) (?=[a-z]\b)/g, "$1");
  // "US-based", "anywhere in the US", "US East Coast": the same filler region() drops after a comma.
  const place = withoutZone(withPlace(withoutQualifier(rest)));
  if (!COUNTRIES.has(place)) return location;
  return `Remote, ${place}${i < 0 ? "" : location.slice(i)}`;
}

/** "anywhere in the us" and "within the united states" name a known place once their filler goes (#1466); anything else stays as it is. */
const withPlace = (p: string) => {
  const t = p.replace(/^(?:anywhere )?(?:in |within |across |throughout )?(?:the )?(?=\S)/, "");
  return known(t) ? t : p;
};

// A coast, part of the country or time zone after a known place: "US - East Coast", "United States, Eastern Time",
// "US (PST)" (#1510). Whole trailing words only, so "North Carolina" and "West Virginia" stay the states they are.
const ZONE =
  /^(.+?) (?:(?:east(?:ern)?|west(?:ern)?|central|mountain|pacific|atlantic|midwest(?:ern)?|(?:north|south)(?:east|west)?(?:ern)?)(?: (?:coast|time(?: ?zones?)?|time ?zones?|region|states|us))?|[ecmp][sd]?t)$/;
const withoutZone = (p: string) => {
  const m = p.match(ZONE);
  return m && known(m[1]) ? m[1] : p;
};

/**
 * The state and country after a location's first comma: "Portland, OR" is { state: "us-or", country: "us" }, "Remote,
 * Canada" is { country: "ca" }. A country not known here stands as its own text, so "Remote, Mexico" still differs from
 * "Remote, US". ZIP codes are dropped ("NY 10001").
 * A job listed at several places is read by its first, the one the fingerprint keeps: "New York, NY; San Francisco, CA"
 * is New York, not California (#1700). "Portland, OR or Remote" has no second place, and a list in brackets stays whole.
 */
// Postcodes with letters drop like ZIP codes (#2358): Canadian "M5V 3L9" and UK "EC1A 1BB", "M1 1AE". Without this,
// "Toronto, ON M5V 3L9" was an unknown country, not Ontario, and one posting became two finds.
const POSTCODE = /\b(?:[a-z]\d[a-z] ?\d[a-z]\d|[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2})\b/g;
const OTHER_PLACES = /\s*[;|]\s*(?![^()]*\))|\s+\/\s+(?![^()]*\))|\s+(?:or|and)\s+(?=[^,()]+,)(?![^()]*\))/;
export function region(raw: string, spaced = true) {
  // "Fully Remote - US" names the US like "Remote - US" (#2533).
  const location = remoteFirst(withoutFully(raw.split(OTHER_PLACES)[0]));
  let state: string | null = null;
  let country: string | null = null;
  let other: string | null = null;
  let code: string | null = null;
  // A state code after the city with no comma names the place like one after a comma: "Portland OR" is Oregon, not the
  // Portland in Maine (#2527). spaced false reads the place as frozen keys before #2527 did.
  const glued = spaced ? withoutSpacedState(normPart(true)(location.split(",")[0])).code : null;
  // A known state or country in parentheses names the place too: "Remote (US)" is not "Remote (Canada)" (#1426). Other
  // words there ("(hybrid)", "(NYC)") say nothing, so they never make two places of one. After "Remote" or nothing, an
  // unknown word is the place itself: "Remote (Germany)" is not "Remote (US)" (#1555).
  const parts = [
    ...(glued ? [{ text: glued, paren: false, open: false }] : []),
    ...location.split(",").slice(1).map((text) => ({ text, paren: false, open: false })),
    ...[...location.matchAll(/\(([^()]*)\)/g)].map((m) => ({
      text: m[1],
      paren: true,
      open: /^(?:remote)?$/i.test(location.slice(0, m.index).split(",").pop()!.replace(/[^\p{L}]+/gu, "")),
    })),
  ];
  for (const { text: part, paren, open } of parts) {
    // Dotted codes come out of normPart as single letters: "D.C." is "d c", read as "dc" (#1303).
    const p = normPart(true)(part)
      .replace(POSTCODE, " ")
      .replace(/\b\d+\b/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b([a-z]) (?=[a-z]\b)/g, "$1");
    if (!p) continue;
    // A work mode or "metro area" after a known place is not part of it: "NY - Hybrid", "IL Metro Area", "US-based" (#1374).
    const q = known(p) ? p : withoutZone(withPlace(withoutQualifier(p)));
    // A work mode on its own ("New York, Remote") or after an unknown country ("Germany - Hybrid") is not a place (#1385).
    if (!q || (paren && !known(q) && (!open || NOT_PLACE.test(q)))) continue;
    const s = STATES.get(q);
    if (s) {
      if (!state && q.length === 2) code = q;
      state ??= s;
    } else if (COUNTRIES.has(q)) country ??= COUNTRIES.get(q)!;
    else {
      // "The Netherlands" and "Netherlands", "The Philippines" and "Philippines" are one country (#1677).
      const n = q.replace(/^the (?=\S)/, "");
      other = SUBDIVISION[n] ?? COUNTRY_NAME[n] ?? n;
    }
  }
  // A state code beside a country outside the US and Canada is that country's own state: "Chennai, TN, India" is Tamil
  // Nadu, not Tennessee, and "Barcelona, CT, Spain" is Catalonia (#2299). A state written out ("Delaware") stays a state.
  if (code && !country && other && ABROAD.has(other)) return { state: null, country: other, code: null };
  return { state, country: country ?? state?.slice(0, 2) ?? other, code: country ? null : code };
}

/** "DE" on one side, with no country named beside it, and "Germany" on the other, with no state on that side: one place written two ways (#1561). */
const isoMatch = (x: ReturnType<typeof region>, y: ReturnType<typeof region>) =>
  !!x.code && !y.state && !!y.country && !!ISO_CLASH[x.code]?.includes(y.country);

/**
 * Two locations that share the fingerprint's city but are in different places: both name a country and they differ, or
 * both name a state and those differ. "New York, NY" and "New York, New York" are one place; "Remote, US" and "Remote,
 * Canada", or "Portland, OR" and "Portland, ME", are two (#1285). A location with no region differs from none.
 */
export function placesDiffer(a: string, b: string) {
  const x = region(a);
  const y = region(b);
  if (isoMatch(x, y) || isoMatch(y, x)) return false;
  return (!!x.country && !!y.country && x.country !== y.country) || (!!x.state && !!y.state && x.state !== y.state);
}

/** The region a posting is keyed under when it shares a city with a posting somewhere else: the state, else the country. */
export const placeId = (location: string) => {
  const r = region(location);
  return r.state ?? r.country ?? "";
};

// Tracking params only, matched by exact name, so job IDs like referenceId or refnum stay in the key (#487). Ad and email
// click IDs too: Google, Meta, Microsoft, LinkedIn, Instagram, HubSpot, Mailchimp, Marketo and the Google linker (#1193).
// Jobvite's source tags __jvst and __jvsd (#1252). Google's result tag srsltid, the older _ga linker, gad_source, the
// TikTok, X, Yandex, Reddit and Pinterest click IDs, and Lever's share tag lever-via (#1615).
const TRACKING =
  /^(utm_.*|gh_src|source|src|ref|refid|ref_src|referrer|trk|trackingid|lever-source|lever-origin|lever-via|gclid|gbraid|wbraid|dclid|fbclid|msclkid|li_fat_id|igshid|_hsenc|_hsmi|mc_cid|mc_eid|mkt_tok|_gl|_ga|gad_source|srsltid|ttclid|twclid|yclid|rdt_cid|epik|__jvst|__jvsd)$/i;

/** A query pair's name, decoded when it can be. An array name ("lever-source[]", Lever's shared links) is its plain name (#1431). */
const pairName = (p: string) => {
  const k = p.split("=")[0].replace(/\+/g, " ");
  let name = k;
  try {
    name = decodeURIComponent(k);
  } catch {
    // keep the raw name
  }
  return name.replace(/\[\]$/, "");
};

export function normUrl(u: string) {
  try {
    const url = new URL(u);
    // Drop tracking pairs from the query text itself: URLSearchParams.delete rewrote the rest in form encoding ("%20" as
    // "+", "," as "%2C"), so a link with a tracking tag no longer matched the same link stored without one (#1166).
    const kept = url.search.slice(1).split("&").filter((p) => p && !TRACKING.test(pairName(p)));
    const query = kept.length ? `?${kept.join("&")}` : "";
    return (url.host.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + query + hashRoute(url)).toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

// LinkedIn's /jobs/view/<id> is one posting with a public page, not a list (#1547).
// Job board search and list pages, on any country site (indeed.co.uk, ca.linkedin.com): /jobs, /q-<title>-jobs.html,
// Indeed's /l-<place>-jobs.html, the mobile /m/jobs; Glassdoor's /Job/...-SRCH_... pages; any /search? page or path
// that ends in /jobs (#1537). Wellfound's /role/ and /location/ pages ("Product Designer Jobs in New York") (#1577).
const AGGREGATOR =
  /(indeed|linkedin|glassdoor|ziprecruiter|simplyhired|monster|careerbuilder)\.[a-z]{2,3}(\.[a-z]{2})?\/(jobs(?!\/view\/)|q-|l-|m\/jobs)|glassdoor\.[a-z]{2,3}(\.[a-z]{2})?\/(job\/|.*SRCH_)|wellfound\.com\/(role|location)s?\/|\/search\?|\/jobs\/?$/i;

// ZipRecruiter's one posting, /jobs/<company>-<8 hex>/<title>-<8 hex> (#2676). Its lists, /jobs-search?, /Jobs/<Title> and
// /Jobs/<Title>/-in-<City>, stay lists.
const ZIP_POSTING = /^https?:\/\/(?:[a-z]+\.)?ziprecruiter\.[a-z]{2,3}(?:\.[a-z]{2})?\/jobs\/[^/?#]+-[0-9a-f]{8}\/(?!-)[^/?#]+\/?(?:[?#]|$)/i;

// Other boards' list pages (#1614): Built In's /jobs/<category> on any city site, Dice's /jobs search, YC's /jobs and
// /jobs/role/<role>, RemoteOK's /remote-<tag>-jobs and We Work Remotely's /categories/. Their postings are /job/<slug>/<id>,
// /job-detail/<id>, /companies/<co>/jobs/<id>, /remote-jobs/<id> and /remote-jobs/<slug>.
const BOARD_LIST =
  /^(?:[a-z]+\.)?builtin[a-z]*\.com\/jobs(?:[/?]|$)|^dice\.com\/jobs(?:[/?]|$)|^ycombinator\.com\/jobs(?:[/?]|$)|^remoteok\.(?:com|io)\/remote-[^/?]+-jobs(?:[/?]|$)|^weworkremotely\.com\/categories\//i;

// School and government boards discovery searches (#1662), their list pages (#2438): USAJOBS' /search/results, one agency's
// governmentjobs.com/careers/<agency> (its postings are .../jobs/<id>/<slug>), K12JobSpot's /Search/ (postings /Job/<id>), and
// an AppliTrack district's onlineapp page with no ?AppliTrackJobId=.
const PUBLIC_LIST =
  /^usajobs\.gov\/search\/|^governmentjobs\.com\/careers\/[^/?]+\/?(?:\?|$)|^k12jobspot\.com\/search\/|(?:^|\.)applitrack\.com\/(?:[^/?]+\/)?onlineapp\/(?:default\.aspx)?(?:\?(?!(?:[^#]*&)?applitrackjobid=)|$)/i;

// UK, Australian and German boards, The Muse and Jooble (#2492). Reed's search is /jobs/<title>-jobs (postings
// /jobs/<slug>/<id>), Totaljobs, CWJobs and StepStone search at /jobs/ (postings /job/... and /stellenangebote--...), Seek at
// /<title>-jobs and /jobs? (postings /job/<id>), The Muse at /search/, Jooble at /SearchResult and /jobs-<title> (postings /desc/<id>).
const INTL_LIST =
  /^reed\.co\.uk\/jobs(?:\/[^/?]+)?\/?(?:\?|$)|^(?:totaljobs\.com|cwjobs\.co\.uk|stepstone\.[a-z]{2,3}(?:\.[a-z]{2})?)\/jobs(?:[/?]|$)|^seek\.(?:com\.au|co\.nz)\/(?:[^/?]+-jobs|jobs)(?:[/?]|$)|^themuse\.com\/search(?:[/?]|$)|^(?:[a-z]{2}\.)?jooble\.org\/(?:searchresult|jobs-)/i;

// Board category pages named for the jobs they list (#2572): Naukri's /<title>-jobs and /<title>-jobs-in-<city>, startup.jobs'
// /<title>-jobs, Careerjet's /<title>-jobs.html, Jobspresso's /remote-<tag>-jobs/, Jobsora's /jobs-<title>. A posting on these
// boards carries an ID ("...-011224001234", "...-123456"), so a path with a long number stays a posting.
const JOBS_SLUG = /\/[^/?#]+-jobs(?:-in-[^/?#]+)?(?:\.html?)?\/?$|\/jobs-[^/?#]+\/?$/i;
const slugList = (url: URL) => JOBS_SLUG.test(url.pathname) && !NAMES_ID.test(url.pathname + url.search);
// Remotive's /remote-jobs/<category> (postings /remote-jobs/<category>/<slug>-<id>) and Adzuna's /jobs/<title> (postings
// /details/<id> or /jobs/details/<id>) (#2572).
const CATEGORY_LIST = /^remotive\.com\/remote-jobs\/[^/?]+\/?(?:\?|$)|^adzuna\.[a-z]{2,3}(?:\.[a-z]{2})?\/jobs(?!\/details\/)(?:[/?]|$)/i;

// Search pages on Swiss, Spanish, Brazilian, Latin American, Danish and Swedish boards and on Himalayas (#2588): jobs.ch's
// /<lang>/vacancies/?term= (postings /vacancies/detail/<id>/), InfoJobs' /ofertas-trabajo/<title> (postings
// /<city>/<slug>/of-i<id>), Catho's /vagas/<title>/ with no number (postings carry one), Computrabajo's /trabajo-de-<title> and
// /empleos-en-<place> (postings /ofertas-de-trabajo/...), Jobindex's /jobsoegning, Platsbanken's /annonser?q= (postings
// /annonser/<id>), and Himalayas' /jobs/<category> (postings /companies/<co>/jobs/<slug>).
const EURO_LIST =
  /^jobs\.ch\/(?:[a-z]{2}\/)?(?:vacancies|stellenangebote|offres-emplois|offerte-lavoro)\/?(?:\?|$)|^infojobs\.net\/ofertas-trabajo(?:\/[^/?]+)?\/?(?:\?|$)|^catho\.com\.br\/vagas(?:\/[^/?\d]+)*\/?(?:\?|$)|^(?:[a-z]{2}\.)?computrabajo\.com\/(?:trabajo-de-|empleos-(?:en|de)-)[^/?]*\/?(?:\?|$)|^jobindex\.dk\/jobsoegning(?:[/?]|$)|^arbetsformedlingen\.se\/platsbanken\/annonser\/?(?:\?|$)|^himalayas\.app\/jobs(?:\/[^/?]+){1,2}\/?(?:\?|$)/i;

// Remote boards' category and search pages (#2665): remote.co's /remote-jobs/<category>/ (postings /job/<slug>/), FlexJobs'
// /remote-jobs/... and /search (postings /publicjobs/<slug>-<id> and /HostedJob.aspx?id=), Remote Rocketship's /jobs/<category>
// (postings /company/<co>/jobs/<slug>) and Authentic Jobs' home with a search (postings /job/<id>/<slug>/).
const REMOTE_LIST =
  /^remote\.co\/remote-jobs(?:\/[^/?]+)?\/?(?:\?|$)|^flexjobs\.com\/(?:remote-jobs|search)(?:[/?]|$)|^remoterocketship\.com\/jobs(?:[/?]|$)|^authenticjobs\.com\/?(?:\?|$)/i;

// ATS hosts where every posting has an ID jobKey reads, so an address there without one is the board, not a job.
/**
 * A site: filter on a host that holds no postings, swapped for the one that does (walkthrough 12-17 and 12-18): Workday
 * postings live on myworkdayjobs.com, so "site:workday.com" searched the vendor's marketing pages.
 */
export function jobSiteQuery(q: string): string {
  return q.replace(/\bsite:(?:www\.)?workday\.com\b/gi, "site:myworkdayjobs.com");
}

const ATS_HOST = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com)$/i;

// More ATS hosts whose postings jobKey keys by ID (#1613). Their other job pages (SmartRecruiters' one-click form,
// Workable's old /jobs/<id>, Taleo Business Edition's viewRequisition?rid=) still hold a long number or a UUID, so only
// an address with neither is the board. jobs.workable.com is Workable's own job board: its postings have no /j/ code.
// Dayforce too (#1671).
const ATS_MORE = /(^|\.)(smartrecruiters\.com|workable\.com|teamtailor\.com|icims\.com|taleo\.net|dayforcehcm\.com)$/i;
const NAMES_ID = /\d{4,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// Paylocity's board for one company is /Recruiting/Jobs/All/<company id>.
const PAYLOCITY_BOARD = /(^|\.)paylocity\.com\/recruiting\/jobs\/all(\/|$)/i;
// ATS hosts whose postings sit under one path part (#1812, #1856): BambooHR /careers/<id>, Recruitee /o/<slug>, Personio
// /job/<id>, JazzHR /apply/<code>/<slug>, Jobvite /<company>/job/<id>. Any other address there is the company's board.
const ATS_POSTING: [RegExp, RegExp][] = [
  [/(^|\.)bamboohr\.com$/i, /^\/careers\/\d+(?:\/|$)|^\/jobs\/view\.php$/i],
  [/(^|\.)recruitee\.com$/i, /^\/(?:[a-z]{2}\/)?o\/[^/]+/i],
  [/(^|\.)jobs\.personio\.(?:de|com)$/i, /^\/job\/\d+(?:\/|$)/i],
  [/(^|\.)applytojob\.com$/i, /^\/apply\/(?!jobs\/?$)[0-9a-z]{6,}(?:\/|$)/i],
  [/^jobs\.jobvite\.com$/i, /^\/[^/]+\/job\/[0-9a-z]+(?:\/|$)/i],
  // Gem /<company>/<id>, Breezy HR /p/<id>-<slug>, Pinpoint /postings/<uuid> (a locale may come first), Polymer
  // /<company>/<id>, Trakstar Hire /jobs/<code> (#1856).
  [/^jobs\.gem\.com$/i, /^\/[^/]+\/[^/]+/i],
  [/(^|\.)breezy\.hr$/i, /^\/p\/[^/]+/i],
  [/(^|\.)pinpointhq\.com$/i, /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?postings\/[^/]+/i],
  [/^jobs\.polymer\.co$/i, /^\/[^/]+\/\d+(?:\/|$)/i],
  [/(^|\.)hire\.trakstar\.com$/i, /^\/jobs\/[^/]+/i],
  // Rippling /[<locale>/]<company>/jobs/<uuid> (#1902): "ats.rippling.com/acme" and "/en-GB/acme" are the board.
  [/^ats\.rippling\.com$/i, /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/[^/]+\/jobs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i],
  // Oracle Recruiting Cloud's board, ".../CandidateExperience/en/sites/CX" and its "/requisitions" search, beside postings at
  // /job/<id> and /requisitions/preview/<id> (#1708). Other Oracle Cloud apps are left alone. Avature's board is
  // /careers/SearchJobs; its postings are /careers/JobDetail and the form /careers/ApplicationMethods (#1881).
  [/(^|\.)oraclecloud\.com$/i, /^(?!\/hcmui\/candidateexperience\/)|\/(?:job|requisitions\/(?:preview|job))\/\d+(?:\/|$)/i],
  [/(^|\.)avature\.net$/i, /^(?:\/[a-z]{2}(?:[-_][a-z]{2})?)?\/careers\/(?:jobdetail|applicationmethods)(?:\/|$)/i],
];
// A query pair that names one job: "?jobId=", "?id=", "?gh_jid=", "?req=", "?posting=" (#1806).
const JOB_PARAM = /^(?:.*id|job|req|requisition|posting|position)$/i;

/**
 * A company's own job search with a query: "acme.com/jobs?location=NYC", "metacareers.com/jobs?q=designer", "/jobs/?page=2"
 * (#1806). The bare "/jobs" was already a list; its query only filters it. A query with a job ID or a long number names one job.
 */
// A company's careers home and its search too, with or without a query (#1820): "acme.com/careers", "/careers/search",
// "/job-search?q=designer", "/open-positions", "/en/careers/open-roles", and the root of careers.acme.com or jobs.acme.com.
// "/careers?gh_jid=4001234005" is one job (Greenhouse's embed), and a hash route ("#/jobs/123") is left alone.
// Phenom's search ("/us/en/search-results"), "/jobs/search", "/careers/all-jobs", "/job-listings" and "/positions" too, and
// a careers host's locale root ("careers.acme.com/us/en", "/en-gb"), Phenom's home (#1857). A bare "/search/" with a
// query too: SuccessFactors career sites search at "careers.acme.com/search/?q=designer" (#1882). Google's and others' search at
// "/jobs/results?q=designer"; a posting there is "/jobs/results/<id>-<slug>" (#2664).
const LIST_PATH =
  /\/(?:jobs|careers|search|careers\/search|jobs\/search|job-?search|search-jobs|search-results|(?:jobs|careers|search-jobs)(?:\/search)?\/results|search\/results|all-jobs|job-listings|positions|open-positions|open-roles|openings|job-openings|current-openings)\/?$/i;
const CAREERS_HOST = /^(?:careers|jobs)\.[^.]+\.[a-z.]+$/i;
const LOCALE_ROOT = /^(?:\/[a-z]{2}(?:[-_][a-z]{2})?){0,2}\/?$/i;
const jobsSearch = (url: URL) =>
  (LIST_PATH.test(url.pathname) || (CAREERS_HOST.test(url.hostname) && LOCALE_ROOT.test(url.pathname))) &&
  !url.hash.includes("/") &&
  !NAMES_ID.test(url.search) &&
  !url.search
    .slice(1)
    .split("&")
    .some((p) => JOB_PARAM.test(pairName(p)));

/**
 * A career site's category, area or place page: "/career-areas/nursing", "/careers/whats-your-passion/nursing-careers",
 * "/jobs/location/OH/Columbus/", a staffing agency's ".../state/ohio/city/columbus/". Health
 * systems' careers sites return these for "ICU nurse Columbus", they took every pick, and a nurse's first search read
 * 8 pages and added nothing (2026-12-16 walkthrough, #2349). One that names a job ID is a posting.
 */
const AREA_PATH = /\/(?:career-areas?|job-categor(?:y|ies)|categor(?:y|ies)|departments?|job-famil(?:y|ies)|locations?|city|state)\/[^/?#]+/i;
const AREA_PAGE = /\/[^/]*-(?:careers|jobs)\/?$/i;
// The ID must be in the path or a job parameter: a page number ("?from=1350") names no job.
const areaPage = (url: URL) => {
  if (NAMES_ID.test(url.pathname) || url.search.slice(1).split("&").some((p) => JOB_PARAM.test(pairName(p)))) return false;
  return AREA_PATH.test(url.pathname) || AREA_PAGE.test(url.pathname);
};

/**
 * A job board search link that names one job, as that job's own page on the same country site (#1813): LinkedIn's
 * ?currentJobId= beside a search or collection, Indeed's ?vjk= on a search page, Glassdoor's ?jl= on a listing page. These
 * are read and deduped like any other copy of the job; listPage would drop them as searches. Any other link is unchanged.
 */
export function jobPageUrl(u: string): string {
  const key = jobKey(u);
  const m = key?.match(/^(linkedin|indeed|glassdoor):(.+)$/);
  if (!m) return u;
  const url = new URL(u);
  const id = encodeURIComponent(m[2]);
  const page =
    m[1] === "linkedin"
      ? `/jobs/view/${id}/`
      : m[1] === "indeed"
        ? `/viewjob?jk=${id}`
        : `/partner/jobListing.htm?jobListingId=${id}`;
  // Already the job's own page ("/jobs/view/<title>-<id>", "viewjob?jk=", "jobListing.htm"): keep the link as written.
  if (m[1] === "linkedin" ? /\/jobs\/view\//i.test(url.pathname) : m[1] === "indeed" ? /^\/viewjob\/?$/i.test(url.pathname) : /joblisting\.htm$/i.test(url.pathname)) return u;
  return `${url.protocol}//${url.host}${page}`;
}

/**
 * A search result that lists jobs rather than being one: a job board search page, or an ATS board home such as
 * jobs.lever.co/acme or acme.wd1.myworkdayjobs.com/External (#1537). Dropped before triage so it doesn't take a pick.
 */
export function listPage(u: string): boolean {
  if (ZIP_POSTING.test(u)) return false;
  if (AGGREGATOR.test(u)) return true;
  let host: string;
  try {
    const url = new URL(u);
    host = url.hostname;
    const page = host.replace(/^www\./i, "") + url.pathname + url.search;
    if (BOARD_LIST.test(page) || PUBLIC_LIST.test(page) || INTL_LIST.test(page) || CATEGORY_LIST.test(page) || EURO_LIST.test(page) || REMOTE_LIST.test(page)) return true;
    if (slugList(url)) return true;
  } catch {
    return false;
  }
  if (!jobKey(u)?.startsWith("url:")) return false;
  if (ATS_HOST.test(host)) return true;
  const url = new URL(u);
  if (jobsSearch(url) || areaPage(url)) return true;
  const { pathname, search } = url;
  if (PAYLOCITY_BOARD.test(host + pathname)) return true;
  const ats = ATS_POSTING.find(([h]) => h.test(host));
  if (ats) return !ats[1].test(pathname);
  return ATS_MORE.test(host) && !/^jobs\.workable\.com$/i.test(host) && !NAMES_ID.test(pathname + search);
}
