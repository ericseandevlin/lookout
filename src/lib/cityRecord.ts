import { z } from "zod";
import { statesIn, type RfpItem } from "@/lib/samGov";

/**
 * NYC City Record Online (#272, first city portal): the city's procurement notices, published on NYC Open
 * Data (Socrata dataset dg92-zbpx). Public, no key. Pure helpers here; the fetch lives in src/lib/agent/rfp.ts.
 */

export const CITY_RECORD_URL = "https://data.cityofnewyork.us/resource/dg92-zbpx.json";
const LOOKBACK_DAYS = 30;
/** Requests for information award nothing; SAM.gov's equivalent (sources sought) is left out too. */
const SKIP_METHODS = /request for information/i;
const NYC = /\b(nyc|new york city|five boroughs|manhattan|brooklyn|queens|bronx|staten island)\b/i;

/** City Record is read when the geo answer names New York (state or city). "Nationwide" alone doesn't add it. */
export function wantsCityRecord(geo: string | string[] | undefined) {
  const s = Array.isArray(geo) ? geo.join(", ") : geo ?? "";
  return NYC.test(s) || statesIn(s).has("NY");
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Open solicitations posted in the last 30 days, newest first. */
export function cityRecordQuery(now = new Date()) {
  const from = day(new Date(now.getTime() - LOOKBACK_DAYS * 864e5));
  return new URLSearchParams({
    $where: `section_name='Procurement' AND type_of_notice_description='Solicitation' AND start_date >= '${from}' AND (due_date IS NULL OR due_date >= '${day(now)}')`,
    $order: "start_date DESC",
    $limit: "100",
  });
}

export const CityRecordNotice = z.object({
  request_id: z.string(),
  short_title: z.string().nullish(),
  agency_name: z.string().nullish(),
  start_date: z.string().nullish(),
  due_date: z.string().nullish(),
  category_description: z.string().nullish(),
  selection_method_description: z.string().nullish(),
  contract_amount: z.string().nullish(),
  additional_description_1: z.string().nullish(),
});
export const CityRecordResponse = z.array(z.unknown());

const ymd = (s: string | null | undefined) => s?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
/** Notice text is HTML, with a SUB character (\u001a) where an apostrophe was. */
const plain = (s: string | null | undefined) =>
  (s ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\u001a/g, "'")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** One City Record row as a board item. Rows that don't parse, and RFIs, are dropped. */
export function toCityRecordItem(raw: unknown): RfpItem | null {
  const r = CityRecordNotice.safeParse(raw);
  if (!r.success) return null;
  const o = r.data;
  const method = o.selection_method_description?.trim() ?? "";
  if (SKIP_METHODS.test(method)) return null;
  const amount = Number(o.contract_amount);
  const summary = plain(o.additional_description_1);
  return {
    noticeId: `nycr:${o.request_id}`,
    title: plain(o.short_title),
    agency: o.agency_name?.trim() || "City of New York",
    url: `https://a856-cityrecord.nyc.gov/RequestDetail/${encodeURIComponent(o.request_id)}`,
    posted: ymd(o.start_date),
    due: ymd(o.due_date),
    setAside: "",
    setAsideCode: "",
    naics: "",
    place: "New York, NY",
    stateCode: "NY",
    value: Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null,
    type: [method, o.category_description?.trim()].filter(Boolean).join(", "),
    source: "nyc-city-record",
    ...(summary && { summary: summary.length > 600 ? `${summary.slice(0, 597)}...` : summary }),
  };
}
