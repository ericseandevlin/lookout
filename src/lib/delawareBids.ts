import { z } from "zod";
import { statesIn, type RfpItem } from "@/lib/samGov";

/**
 * Delaware Bids (#272, first state portal): open solicitations on the state's bids site, published
 * weekly on Delaware Open Data (Socrata dataset 2hnj-zwix). State agencies, colleges and school
 * districts post there. Public, no key. Pure helpers here; the fetch lives in src/lib/agent/rfp.ts.
 */

export const DELAWARE_BIDS_URL = "https://data.delaware.gov/resource/2hnj-zwix.json";

/** Delaware is read when the geo answer names it (or a region that holds it). */
export function wantsDelawareBids(geo: string | string[] | undefined) {
  return statesIn(geo).has("DE");
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Bids whose deadline hasn't passed, newest first. The dataset only lists open bids, but it is refreshed weekly. */
export function delawareBidsQuery(now = new Date()) {
  return new URLSearchParams({
    $where: `deadlinedate >= '${day(now)}'`,
    $order: "opendate DESC",
    $limit: "100",
  });
}

/** The dataset gives agency codes only; these are the ones that post most. Others read "State of Delaware (CODE)". */
const AGENCIES: Record<string, string> = {
  AOA: "Delaware Auditor of Accounts",
  BSD: "Brandywine School District",
  CHR: "Christina School District",
  COL: "Colonial School District",
  DOC: "Delaware Department of Correction",
  DOE: "Delaware Department of Education",
  DOT: "Delaware Department of Transportation",
  DSU: "Delaware State University",
  DTCC: "Delaware Technical Community College",
  GSS: "Delaware Government Support Services",
  HSS: "Delaware Health and Social Services",
  JUD: "Delaware Judiciary",
  NAT: "Delaware Natural Resources and Environmental Control",
  OMB: "Delaware Office of Management and Budget",
  RCCD: "Red Clay Consolidated School District",
  STA: "Delaware Department of State",
  TRE: "Delaware State Treasurer",
};

export const DelawareBid = z.object({
  contractnumber: z.string(),
  contracttitle: z.string().nullish(),
  opendate: z.string().nullish(),
  deadlinedate: z.string().nullish(),
  agencycode: z.string().nullish(),
  unspsc: z.string().nullish(),
  bidurl: z.object({ url: z.string().nullish() }).nullish(),
});
export const DelawareBidsResponse = z.array(z.unknown());

const ymd = (s: string | null | undefined) => s?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;

/** One Delaware row as a board item. Rows that don't parse are dropped. */
export function toDelawareBidItem(raw: unknown): RfpItem | null {
  const r = DelawareBid.safeParse(raw);
  if (!r.success) return null;
  const o = r.data;
  const code = o.agencycode?.trim().toUpperCase() ?? "";
  const link = o.bidurl?.url ?? "";
  const unspsc = (o.unspsc ?? "").split(/[;,]/).map((c) => c.trim()).filter(Boolean);
  return {
    noticeId: `de:${o.contractnumber.trim()}`,
    title: (o.contracttitle ?? "").replace(/\s+/g, " ").trim(),
    agency: AGENCIES[code] ?? (code ? `State of Delaware (${code})` : "State of Delaware"),
    url: /^https:\/\/mmp\.delaware\.gov\//.test(link) ? link : "https://mmp.delaware.gov/Bids/",
    posted: ymd(o.opendate),
    due: ymd(o.deadlinedate),
    setAside: "",
    setAsideCode: "",
    naics: "",
    place: "Delaware",
    stateCode: "DE",
    value: null,
    type: "Solicitation",
    source: "delaware-bids",
    ...(unspsc.length && { summary: `Contract number ${o.contractnumber.trim()}. UNSPSC ${unspsc.join(", ")}.` }),
  };
}
