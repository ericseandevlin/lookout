import { z } from "zod";

/**
 * SAM.gov Opportunities API (#272): federal solicitations for the rfp kind. Pure helpers here (query
 * building, mapping, filtering); the fetch and scoring live in src/lib/agent/rfp.ts. Needs SAM_API_KEY
 * (a free key from a SAM.gov account); without it rfp discovery stays off.
 */

export const SAM_URL = "https://api.sam.gov/opportunities/v2/search";
/** Solicitation, combined synopsis/solicitation, presolicitation: notices someone can still bid on. */
const PTYPES = "o,k,p";
const MAX_NAICS = 3;
const LOOKBACK_DAYS = 30;

/**
 * Certifications the rfp profile offers, as SAM.gov set-aside code prefixes (keepRfps matches by prefix, so "8A"
 * covers 8AN sole source and "SDVOSB" covers SDVOSBC and SDVOSBS). Each program requires small business status,
 * so it also opens total and partial small business set-asides (SBA, SBP); SDVOSB firms are veteran-owned too (#489).
 */
const SMALL = ["SBA", "SBP"];
const SET_ASIDES: [RegExp, string[]][] = [
  [/\b8\s*\(\s*a\s*\)|\b8a\b/i, ["8A", ...SMALL]],
  [/\bwosb\b|women[- ]owned/i, ["WOSB", ...SMALL]],
  [/\bsdvosb\b|service[- ]disabled/i, ["SDVOSB", "VSA", "VSS", ...SMALL]],
  [/\bhub\s*zone\b/i, ["HZ", ...SMALL]],
  [/small business/i, SMALL],
];

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : v ?? "");

/** Six-digit NAICS codes from the profile answer, at most three (one API call each). */
export function naicsCodes(answer: string | string[] | undefined) {
  return [...new Set(str(answer).match(/\b\d{6}\b/g) ?? [])].slice(0, MAX_NAICS);
}

/** Geo answers that mean "anywhere": no state filter, and the model still judges place fit. */
const ANYWHERE = /\b(nation\s*wide|nationwide|national|anywhere|all states|all 50 states|any state|remote)\b/i;
/** Two-letter place codes that are also common words: "OR" in caps is Oregon, "or" isn't. */
const WORDY_CODES = new Set(["or", "in", "me", "ok", "hi", "as", "id", "oh"]);
const STATE_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  "district of columbia": "DC", florida: "FL", georgia: "GA", guam: "GU", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN",
  iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI",
  minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH",
  "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "puerto rico": "PR", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", "virgin islands": "VI", virginia: "VA", washington: "WA",
  "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "american samoa": "AS", "northern mariana islands": "MP",
};
/** Census regions, for starter answers like "Northeast". Longest names match first, so "South Carolina" never reads as the South. */
const REGIONS: Record<string, string[]> = {
  northeast: ["CT", "ME", "MA", "NH", "RI", "VT", "NJ", "NY", "PA"],
  midwest: ["IL", "IN", "MI", "OH", "WI", "IA", "KS", "MN", "MO", "NE", "ND", "SD"],
  south: ["DE", "FL", "GA", "MD", "NC", "SC", "VA", "DC", "WV", "AL", "KY", "MS", "TN", "AR", "LA", "OK", "TX"],
  west: ["AZ", "CO", "ID", "MT", "NV", "NM", "UT", "WY", "AK", "CA", "HI", "OR", "WA"],
};
const CODE_SET = new Set(Object.values(STATE_NAMES));
const NAMES_RE = new RegExp(`\\b(${Object.keys(STATE_NAMES).sort((a, b) => b.length - a.length).join("|")})\\b`, "gi");
const REGIONS_RE = /\b(northeast|midwest|south|west)\b/gi;
const CODE_RE = /\b[a-z]{2}\b/gi;

/**
 * States the business can serve, from the geo answer (#272). Full names and Census regions always
 * count; a two-letter code that is also a word (OR, IN, ME, OK, HI, AS, ID, OH) counts only in caps,
 * so "WA, OR and ID" is three states and "ny or pa" is two. An answer that says the work can happen
 * anywhere (nationwide, remote) filters nothing and leaves place fit to the model.
 */
export function statesIn(answer: string | string[] | undefined) {
  const s = str(answer);
  if (!s || ANYWHERE.test(s)) return new Set<string>();
  const out = new Set<string>();
  let rest = s.replace(NAMES_RE, (m) => {
    out.add(STATE_NAMES[m.toLowerCase()]);
    return " ";
  });
  rest = rest.replace(REGIONS_RE, (m) => {
    for (const c of REGIONS[m.toLowerCase()]) out.add(c);
    return " ";
  });
  for (const m of rest.matchAll(CODE_RE)) {
    const code = m[0].toUpperCase();
    if (CODE_SET.has(code) && (m[0] === m[0].toUpperCase() || !WORDY_CODES.has(m[0].toLowerCase()))) out.add(code);
  }
  return out;
}

/** Set-aside codes the business qualifies for, from the certifications answer. */
export function setAsideCodes(answer: string | string[] | undefined) {
  const s = str(answer);
  return [...new Set(SET_ASIDES.filter(([re]) => re.test(s)).flatMap(([, codes]) => codes))];
}

/** SAM.gov wants MM/dd/yyyy. */
export const samDate = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}/${d.getUTCFullYear()}`;

/** One URL per NAICS code (or one broad one when none are given), posted in the last 30 days. The key is added by the caller. */
export function samQueries(answers: Record<string, string | string[]>, now = new Date()) {
  const base = { postedFrom: samDate(new Date(now.getTime() - LOOKBACK_DAYS * 864e5)), postedTo: samDate(now), ptype: PTYPES, limit: "50" };
  const codes = naicsCodes(answers.naics);
  return (codes.length ? codes : [""]).map((ncode) => new URLSearchParams({ ...base, ...(ncode && { ncode }) }));
}

const Place = z.object({ city: z.object({ name: z.string().nullish() }).nullish(), state: z.object({ code: z.string().nullish(), name: z.string().nullish() }).nullish() }).nullish();
export const SamOpp = z.object({
  noticeId: z.string(),
  title: z.string(),
  fullParentPathName: z.string().nullish(),
  postedDate: z.string().nullish(),
  type: z.string().nullish(),
  typeOfSetAside: z.string().nullish(),
  typeOfSetAsideDescription: z.string().nullish(),
  responseDeadLine: z.string().nullish(),
  naicsCode: z.string().nullish(),
  active: z.string().nullish(),
  award: z.object({ amount: z.union([z.string(), z.number()]).nullish() }).nullish(),
  placeOfPerformance: Place,
  uiLink: z.string().nullish(),
});
export const SamResponse = z.object({ totalRecords: z.number().optional(), opportunitiesData: z.array(z.unknown()).default([]) });
export type SamOpportunity = z.infer<typeof SamOpp>;

export type RfpItem = {
  noticeId: string;
  title: string;
  agency: string;
  url: string;
  posted: string | null;
  due: string | null;
  setAside: string;
  setAsideCode: string;
  naics: string;
  place: string;
  stateCode: string;
  value: number | null;
  type: string;
  /** Where it came from: "sam.gov", or a city or state portal (#272). */
  source: string;
  /** Short plain-text description, when the source gives one. */
  summary?: string;
};

/** The opportunity fingerprint: SAM.gov IDs are bare, other sources prefix their own (for example "nycr:"). */
export const rfpFingerprint = (it: RfpItem) => (it.source === "sam.gov" ? `sam:${it.noticeId}` : it.noticeId);

const ymd = (s: string | null | undefined) => {
  const m = s?.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};

/** "DEPT OF DEFENSE.DEPT OF THE ARMY.W6QK ACC-RI" -> "Dept Of The Army": the sub-agency reads best on a board. */
function agencyOf(path: string | null | undefined) {
  const parts = (path ?? "").split(".").map((p) => p.trim()).filter(Boolean);
  const pick = parts[1] ?? parts[0] ?? "";
  return pick.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

/** One API record as a board item. Records that don't parse are dropped. */
export function toRfpItem(raw: unknown): RfpItem | null {
  const r = SamOpp.safeParse(raw);
  if (!r.success) return null;
  const o = r.data;
  const city = o.placeOfPerformance?.city?.name ?? "";
  const state = o.placeOfPerformance?.state?.code ?? o.placeOfPerformance?.state?.name ?? "";
  const amount = Number(o.award?.amount);
  return {
    noticeId: o.noticeId,
    title: o.title.trim(),
    agency: agencyOf(o.fullParentPathName),
    url: o.uiLink && /^https:\/\//.test(o.uiLink) ? o.uiLink : `https://sam.gov/opp/${encodeURIComponent(o.noticeId)}/view`,
    posted: ymd(o.postedDate),
    due: ymd(o.responseDeadLine),
    setAside: o.typeOfSetAsideDescription?.trim() ?? "",
    setAsideCode: o.typeOfSetAside?.trim() ?? "",
    naics: o.naicsCode?.trim() ?? "",
    place: [city, state].filter(Boolean).join(", "),
    stateCode: o.placeOfPerformance?.state?.code?.trim().toUpperCase() ?? "",
    value: Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null,
    type: o.type?.trim() ?? "",
    source: "sam.gov",
  };
}

/**
 * Notices still worth a look: active, not past due, not seen before, either open to everyone or
 * set aside for something the business holds, and in a state the geo answer names (notices without
 * a place of performance stay; the model judges those).
 */
export function keepRfps(raw: unknown[], opts: KeepOpts) {
  const open = raw.filter((r) => ((r as { active?: string } | null)?.active ?? "").toLowerCase() !== "no");
  return filterRfps(open.map(toRfpItem), opts);
}

type KeepOpts = { today: string; known: Set<string>; setAsides: string[]; states?: Set<string> };

/** The same checks for items from any source, already mapped (#272). */
export function filterRfps(items: (RfpItem | null)[], opts: KeepOpts) {
  const out: RfpItem[] = [];
  const seen = new Set(opts.known);
  for (const it of items) {
    if (!it || !it.title || seen.has(it.noticeId)) continue;
    if (it.due && it.due < opts.today) continue;
    if (it.setAsideCode && it.setAsideCode !== "NONE" && !opts.setAsides.some((c) => it.setAsideCode.startsWith(c))) continue;
    if (it.stateCode && opts.states?.size && !opts.states.has(it.stateCode)) continue;
    seen.add(it.noticeId);
    out.push(it);
  }
  return out;
}

/** Takes from each list in turn, so one busy source can't fill every scoring slot. */
export function interleave<T>(lists: T[][], max: number) {
  const out: T[] = [];
  for (let i = 0; out.length < max && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < max) out.push(l[i]);
  return out;
}

/** The text the scorer reads for one notice. */
export const rfpText = (it: RfpItem) =>
  [
    `Title: ${it.title}`,
    `Agency: ${it.agency || "(not stated)"}`,
    `Notice type: ${it.type || "(not stated)"}`,
    `NAICS: ${it.naics || "(not stated)"}`,
    `Set-aside: ${it.setAside || "None"}`,
    `Place of performance: ${it.place || "(not stated)"}`,
    `Response due: ${it.due ?? "(not stated)"}`,
    `Value: ${it.value ? `$${it.value.toLocaleString("en-US")}` : "(not posted)"}`,
    ...(it.summary ? [`Summary: ${it.summary}`] : []),
  ].join("\n");
