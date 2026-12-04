import { z } from "zod";
import { statesIn, type RfpItem } from "@/lib/samGov";

/**
 * Los Angeles RAMP (#272, second city portal): open bids on the Regional Alliance Marketplace for
 * Procurement, published on the City of LA's open data (Socrata dataset hf3r-utnq). City departments,
 * LA County, LAUSD and the ports post there. Public, no key. Pure helpers here; the fetch lives in
 * src/lib/agent/rfp.ts.
 */

export const LA_RAMP_URL = "https://data.lacity.org/resource/hf3r-utnq.json";
/** Requests for information award nothing; SAM.gov's and City Record's are left out too. */
const SKIP_TYPES = /^RFI\b|request for information/i;
/** Bare "LA" is Louisiana to statesIn, so only longer names count here. */
const LA = /\b(los angeles|l\.a\.|la county|long beach|southern california|so ?cal)\b/i;

/** RAMP is read when the geo answer names Los Angeles or California. "Nationwide" alone doesn't add it. */
export function wantsLaRamp(geo: string | string[] | undefined) {
  const s = Array.isArray(geo) ? geo.join(", ") : geo ?? "";
  return LA.test(s) || statesIn(s).has("CA");
}

/** Open and amended bids that haven't closed, newest first. Times in the dataset are UTC. */
export function laRampQuery(now = new Date()) {
  return new URLSearchParams({
    $where: `stagename in ('Open', 'Amended') AND closedate >= '${now.toISOString().slice(0, 19)}'`,
    $order: "bidpost DESC",
    $limit: "100",
  });
}

export const LaRampBid = z.object({
  rampid: z.string(),
  title: z.string().nullish(),
  stagename: z.string().nullish(),
  category: z.string().nullish(),
  type: z.string().nullish(),
  bidpost: z.string().nullish(),
  closedate: z.string().nullish(),
  department: z.string().nullish(),
  url: z.object({ url: z.string().nullish() }).nullish(),
});
export const LaRampResponse = z.array(z.unknown());

/** A UTC timestamp as the date in Los Angeles, so a 5pm close isn't read as the next day. */
function laDate(s: string | null | undefined) {
  if (!s) return null;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
}
/** "None" is RAMP's empty value. */
const val = (s: string | null | undefined) => (s && s.trim() !== "None" ? s.trim() : "");
/** Some titles end with the closing time, which the board shows as the due date. */
const cleanTitle = (s: string) => s.replace(/\s*-\s*Closing:.*$/i, "").replace(/\s+/g, " ").trim();

/** One RAMP row as a board item. Rows that don't parse, and RFIs, are dropped. */
export function toLaRampItem(raw: unknown): RfpItem | null {
  const r = LaRampBid.safeParse(raw);
  if (!r.success) return null;
  const o = r.data;
  const type = val(o.type);
  if (SKIP_TYPES.test(type)) return null;
  const link = o.url?.url ?? "";
  return {
    noticeId: `ramp:${o.rampid}`,
    title: cleanTitle(o.title ?? ""),
    agency: val(o.department) || "City of Los Angeles",
    url: /^https:\/\/www\.rampla\.org\//.test(link) ? link : "https://www.rampla.org/s/",
    posted: laDate(o.bidpost),
    due: laDate(o.closedate),
    setAside: "",
    setAsideCode: "",
    naics: "",
    place: "Los Angeles, CA",
    stateCode: "CA",
    value: null,
    type: [type, val(o.category)].filter(Boolean).join(", "),
    source: "la-ramp",
  };
}
