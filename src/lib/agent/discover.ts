import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { parseMoney } from "@/lib/kinds";
import { fetchPage, FetchError, pageToText } from "@/lib/ai/fetchPage";
import { stripHidden } from "@/lib/application/posting";
import { findPay, foreignPayOnly, type Pay } from "@/lib/ai/pay";
import { APPLICATION_STATUSES, type RunReport, type RunTally, type SearchProfile } from "@/lib/db/schema";
import { ensureSearchProfile, loadRawInputs, renderSearchProfile } from "./searchProfile";
import { buildTips, emptyTally } from "./report";
import { doneStep, GONE_LINK } from "./runOutcome";
import { autoQueue } from "@/lib/apply";
import { completeJSON, emptyUsage, type Usage } from "@/lib/ai/llm";
import { traceAs } from "@/lib/ai/trace";
import { startBudgetedRun, finishRun, progress, startRun } from "@/lib/ai/runs";
import { webSearch, type SearchHit } from "@/lib/ai/search";
import { getAiConfig } from "@/lib/config";
import { applyRules, bracketFingerprint, codedPlaceFingerprint, jobSiteQuery, commaStateFingerprint, remoteFingerprint, spacedStateFingerprint, ownRegionTitleFingerprint, fingerprint, formFingerprint, pairFingerprint, reqFingerprint, typeFingerprint, uxFingerprint, fullTitle, jobPageUrl, leadingModeFingerprint, modeBeforeFingerprint, onePlaceFingerprint, legacyFingerprint, listPage, looseModeFingerprint, metroAreaFingerprint, normUrl, placeId, placedTitleFingerprint, placesDiffer, rankOnlyFingerprint, suffixedFingerprint, unspelledCityFingerprint, unspelledFingerprint, usFormFingerprint, withTheFingerprint } from "./rules";
import { closeGonePostings } from "./linkCheck";
import { findEventsIfDue } from "./networking";
import { featureOn } from "@/lib/features";
import { discoverRfp } from "./rfp";
import { jobKey } from "@/lib/extension/match";
import { boardSaysClosed, CLOSED_NOTE_SQL, repostedNote } from "./linkState";
import { dayKey } from "@/lib/spend";
import { env } from "@/lib/env";
import { BRAND } from "@/lib/brand";

/**
 * Discovery pipeline, built to work with small, cheap models:
 *  1. the model writes search queries from the profile
 *  2. we run them against the search backend and dedupe
 *  3. the model picks the hits that look like real, single postings
 *  4. we fetch those pages ourselves (SSRF-safe) and extract text + JobPosting data
 *  5. the model scores them a few at a time; hard rules run on top
 */

const MAX_QUERIES = 6;
const MAX_PICKS = 15;
const BATCH = 4;

export type Context = {
  /** The search being run (#8); its kind decides what the queries hunt for. */
  searchId: string;
  /** The search's kind id ("job", "rfp"); report tips word themselves by it (#300). */
  kind: string;
  userId: string;
  brief: string;
  resume: string;
  /** Text of the profile PDF from LinkedIn's Save to PDF, if uploaded. */
  linkedin: string;
  /** Text read from the user's other links (portfolio, site, writing). */
  links: { url: string; text: string }[];
  /** The saved search profile; when present it stands in for the raw materials. */
  searchProfile: SearchProfile | null;
  /** Recent "Not a fit" calls, so searches stop suggesting the same kind of role. */
  rejected: string[];
  floor: number | null;
  knownUrls: string[];
  answers: Record<string, string | string[]>;
  hasResume: boolean;
};

export async function loadContext(searchId: string): Promise<Context> {
  const raw = await loadRawInputs(searchId);
  const userId = raw.stored!.userId;
  const rows = await db
    .select({
      url: schema.opportunities.sourceUrl,
      title: schema.opportunities.title,
      company: schema.opportunities.company,
      feedback: schema.userOpportunities.feedback,
      stage: schema.userOpportunities.stage,
      closedFrom: schema.userOpportunities.closedFrom,
      attributes: schema.opportunities.attributes,
    })
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .where(eq(schema.userOpportunities.searchId, searchId));
  const rejected = rows
    .filter((r) => r.feedback)
    .sort((a, b) => (b.feedback!.at > a.feedback!.at ? 1 : -1))
    .slice(0, 12)
    .map((r) => `${r.title} at ${r.company}: ${r.feedback!.reason}`);
  return {
    searchId,
    kind: raw.stored!.kind,
    userId,
    brief: raw.brief,
    resume: raw.resume,
    linkedin: raw.linkedin,
    links: raw.links,
    searchProfile: raw.stored?.searchProfile ?? null,
    rejected,
    floor: parseMoney(raw.answers.floor),
    // A find Lookout closed whose posting is live again (another board saved the repost) isn't "already on the board":
    // the run has to reach save() to bring it back here too (#2070).
    knownUrls: rows
      .filter((k) => !repostedHere(k))
      .map((k) => k.url)
      .filter((u): u is string => !!u),
    answers: raw.answers,
    hasResume: raw.sources.resume || raw.sources.linkedin,
  };
}

export const profileBlock = (c: Context) =>
  `<profile>\n${c.brief}\n</profile>\n` +
  (c.searchProfile
    ? `<search_profile>\n${renderSearchProfile(c.searchProfile)}\n</search_profile>` +
      // The summary drops details, and a gap must not contradict the resume, so its text goes along too (#1531).
      (c.resume ? `\n<resume>\n${c.resume.slice(0, 6000)}\n</resume>` : "")
    : `<resume>\n${c.resume || "(no resume uploaded)"}\n</resume>` +
      (c.linkedin ? `\n<linkedin_profile>\n${c.linkedin}\n</linkedin_profile>` : "") +
      (c.links.length ? `\n<their_links>\n${c.links.map((l) => `${l.url}\n${l.text}`).join("\n---\n")}\n</their_links>` : "")) +
  (c.rejected.length ? `\n<marked_not_a_fit>\nThey said these roles were not a fit. Avoid similar ones.\n${c.rejected.join("\n")}\n</marked_not_a_fit>` : "");

// The app's own date, not UTC: after 7pm in New York UTC is already tomorrow (#1388).
const today = () => dayKey(new Date(), env.timezone);

// --- 1. queries --------------------------------------------------------------

const Queries = z.object({ queries: z.array(z.string()).describe("4 to 6 web search queries") });

/**
 * Trimmed, blank ones out, and one of each: a repeat that differs only in case or spacing runs the same search again and
 * takes a slot from a real query, so it goes before the cap (#1476).
 */
const distinct = (list: string[]) => {
  const seen = new Set<string>();
  return list
    .map((q) => jobSiteQuery(q.trim()))
    .filter((q) => {
      const k = q.toLowerCase().replace(/\s+/g, " ");
      return q && !seen.has(k) && !!seen.add(k);
    });
};

async function makeQueries(ctx: Context, usage: Usage) {
  const out = await completeJSON({
    name: "queries",
    schema: Queries,
    usage,
    maxTokens: 1000,
    system: "You write web search queries that surface currently open job postings for one candidate.",
    user: `${profileBlock(ctx)}

Write 4 to 6 search queries for open roles that fit. Mix:
- plain queries a person would type, e.g. "Director of Events jobs New York"
- queries aimed at employer job pages, on the sites this field's employers really post on. Companies: "Director of Events" New York site:greenhouse.io OR site:lever.co OR site:myworkdayjobs.com OR site:ashbyhq.com. Schools and districts: site:schoolspring.com OR site:applitrack.com OR site:k12jobspot.com. Government: site:governmentjobs.com OR site:usajobs.gov. Hospitals and health systems: their own careers pages, e.g. "ICU nurse" careers Denver hospital. Hotels and restaurants: site:harri.com OR site:culinaryagents.com OR site:poachedjobs.com OR site:hcareers.com, or a hotel brand's careers page.
Use the candidate's target titles, close variants, and their city. Keep each under 120 characters.`,
  });
  const queries = distinct(out.queries).slice(0, MAX_QUERIES);
  if (queries.length) return queries;
  // No usable queries from the model: search the profile's target titles instead (#609).
  const titles = distinct(ctx.searchProfile?.targetTitles ?? []).slice(0, MAX_QUERIES);
  if (!titles.length) throw new Error("Couldn't plan any searches from your profile. Try again, or add target titles to your profile.");
  return titles.map((t) => `${t} jobs`);
}

// --- 2+3. search and pick ----------------------------------------------------

type Report = (pct: number, step: string) => Promise<void>;

/**
 * One key per job on Greenhouse, Lever, Ashby, Workday, iCIMS, Paylocity (#1435), SmartRecruiters (#1520), Workable and Teamtailor (#1522), Dayforce (#1671), Oracle Recruiting Cloud (#1708), Rippling (#1901), BambooHR (#1903), whatever host or path the link uses. A posting is saved
 * under the URL it redirected to, and search often returns the old one (boards.greenhouse.io for job-boards.greenhouse.io),
 * so text alone missed it and the run read and scored it again (#670). Other sites keep the exact URL match.
 */
const atsKey = (u: string) => {
  const k = jobKey(u);
  return k && !k.startsWith("url:") ? k : null;
};

async function gatherHits(ctx: Context, queries: string[], usage: Usage, report: Report) {
  const known = new Set([...ctx.knownUrls.map(normUrl), ...ctx.knownUrls.map(atsKey).filter((k): k is string => !!k)]);
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  // Results already on the board, counted once each: a run that only finds those says so, not "nothing matched" (#1125).
  const onBoard = new Set<string>();
  const results: PromiseSettledResult<SearchHit[]>[] = [];
  let fallbacks = 0;
  const onFallback = () => void fallbacks++;
  for (const [i, q] of queries.entries()) {
    await report(10 + (25 * i) / queries.length, `Searching “${q}”`);
    results.push(await webSearch(q, usage, undefined, { onFallback }).then((value) => ({ status: "fulfilled" as const, value }), (reason) => ({ status: "rejected" as const, reason })));
  }
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const hit of r.value) {
      // A board search link that names one job is that job (#1813).
      const h = { ...hit, url: jobPageUrl(hit.url) };
      const keys = [normUrl(h.url), atsKey(h.url)].filter((k): k is string => !!k);
      if (listPage(h.url) || keys.some((k) => seen.has(k))) continue;
      if (keys.some((k) => known.has(k))) {
        for (const k of keys) seen.add(k);
        onBoard.add(keys[0]);
        continue;
      }
      for (const k of keys) seen.add(k);
      hits.push(h);
    }
  }
  if (!hits.length && results.length && results.every((r) => r.status === "rejected")) {
    throw (results[0] as PromiseRejectedResult).reason;
  }
  return { hits: hits.slice(0, 60), onBoard: onBoard.size, fallbacks };
}

const Picks = z.object({ picks: z.array(z.number().int()).describe("Indexes of the most promising single job postings") });

async function pickHits(ctx: Context, hits: SearchHit[], usage: Usage) {
  if (hits.length <= MAX_PICKS) return hits;
  const list = hits.map((h, i) => `[${i}] ${h.title}\n${h.url}\n${h.snippet.slice(0, 200)}`).join("\n\n");
  // A bad answer here shouldn't sink the whole search; fall back to the top results.
  const out = await completeJSON({
    name: "picks",
    schema: Picks,
    usage,
    maxTokens: 800,
    system: "You triage search results for a recruiter.",
    user: `${profileBlock(ctx)}\n\n<results>\n${list}\n</results>\n\nPick up to ${MAX_PICKS} results that are most likely a single, currently open job posting that fits this candidate. Skip list pages (a careers home, or a category, area or city page such as "Nursing careers" or "Jobs in Columbus"), articles, salary guides, staffing agency pitches and expired posts. Return their indexes.`,
  }).catch((e) => {
    console.warn("[discover] picks failed, using top results", e instanceof Error ? e.message : e);
    return { picks: [] as number[] };
  });
  const chosen = [...new Set(out.picks)].filter((i) => i >= 0 && i < hits.length).map((i) => hits[i]);
  return chosen.length ? topUpPicks(hits, chosen.slice(0, MAX_PICKS)) : hits.slice(0, MAX_PICKS);
}

const MIN_PICKS = 8;

/**
 * A short pick list is filled from the results nobody picked, in search order (2026-12-01 walkthrough, #1662): the model
 * picked 4 of 60, all on one site that answered "gone", and a first search added nothing. Sites not picked yet go first.
 */
export function topUpPicks<T extends { url: string }>(hits: T[], chosen: T[]): T[] {
  if (chosen.length >= MIN_PICKS) return chosen;
  const taken = new Set(chosen.map((h) => h.url));
  const used = new Set(chosen.map((h) => host(h.url)));
  const rest = hits.filter((h) => !taken.has(h.url));
  const fresh = rest.filter((h) => !used.has(host(h.url)));
  const again = rest.filter((h) => used.has(host(h.url)));
  return [...chosen, ...fresh, ...again].slice(0, MIN_PICKS);
}

// --- 4. fetch ------------------------------------------------------------------

type Page = { url: string; text: string; pay: Pay | null };

/**
 * A page's text as a reader sees it, for the scorer. A career site template can ship a hidden "this job has been filled"
 * banner on every posting and show it only once the job closes (Phenom, used by many health systems); read anyway, the
 * scorer called live jobs filled and a nurse's first search added nothing (2026-12-16 walkthrough, #2349). The link
 * check already reads the visible page (#1733). A page whose whole body is hidden until a script runs keeps its text.
 */
export function pageText(html: string, maxChars: number): string {
  const visible = pageToText(stripHidden(html).html, maxChars);
  return visible.replace(/^[\s\S]*?\nTEXT:\n/, "").trim().length > 300 ? visible : pageToText(html, maxChars);
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/**
 * Results to read in place of picks that would not open (#1662). One site answered "gone" for 6 of 7 picks, and a
 * first search ended with 1 find while 53 results went unread. As many as failed, in search order, from results that
 * were not picked, and none from a site where every pick failed: it will not open the next one either.
 */
export function replacements(hits: { url: string }[], picked: string[], failed: string[]): string[] {
  if (!failed.length) return [];
  const bad = new Set(failed);
  const dead = new Set(failed.map(host).filter((h) => picked.every((u) => host(u) !== h || bad.has(u))));
  const taken = new Set(picked);
  return hits.map((h) => h.url).filter((u) => !taken.has(u) && !dead.has(host(u))).slice(0, failed.length);
}

/** failed: collects the URLs that gave no readable page, so the run can read others in their place (#1662). */
async function fetchAll(urls: string[], report?: Report, failed?: string[]): Promise<Page[]> {
  const out: Page[] = [];
  const queue = [...urls];
  let done = 0;
  const worker = async () => {
    for (let u = queue.shift(); u; u = queue.shift()) {
      await report?.(40 + (35 * done) / urls.length, `Reading ${host(u)}`);
      done++;
      try {
        const { url, html } = await fetchPage(u);
        const text = pageText(html, 7000);
        if (text.length > 300) out.push({ url, text, pay: findPay(html) });
        // Usually a page that needs JavaScript. Logged so a host the reader can't read shows up (#724).
        else {
          failed?.push(u);
          console.warn(`[fetch] ${host(u)}: too little text (${text.length} chars), skipped`);
        }
      } catch (e) {
        failed?.push(u);
        // Dead, blocked or non-HTML pages are skipped, but logged so a broken reader shows up.
        console.warn(`[fetch] ${host(u)}: ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : e}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

// --- 5. score ------------------------------------------------------------------

const Scored = z.object({
  index: z.number().int().describe("The [n] of the page this entry is about"),
  is_open_job_posting: z.boolean().describe("True only if the page is one specific job that still looks open"),
  // Optional so the search agent's older answers still read (#1662).
  is_job_posting: z.boolean().optional().describe("True if the page is one specific job posting, open or closed. False for an article, a company page, a list of jobs or anything else"),
  company: z.string(),
  title: z.string(),
  location: z.string().describe("City and state, plus (on-site), (hybrid) or (remote) when known"),
  work_mode: z.enum(["On-site", "Hybrid", "Remote", "Unknown"]),
  comp_min: z.number().nullable().describe("Annual base salary low end in USD, null if not posted"),
  comp_max: z.number().nullable().describe("Annual base salary high end in USD, null if not posted"),
  posted_at: z.string().nullable().describe("YYYY-MM-DD the posting went up, null if unknown"),
  description: z.string().describe("Two plain sentences on the role"),
  score: z.number().int().min(1).max(5).describe("Fit: 5 = bullseye, 4 = strong with one gap, 3 = sideways, 2 = weak, 1 = poor"),
  reasons_match: z.array(z.string()).describe("Up to 4 short, specific reasons it fits, addressed to the candidate as 'you'"),
  reasons_gap: z.array(z.string()).describe("Up to 3 short, specific reasons it may not fit. Each one counts against the fit; never something the posting does not ask for (#1662)"),
  location_fit: z.boolean().describe("True if location and work mode fit the stated preferences (or none were given)"),
  dealbreaker: z.boolean().describe("True only if it clearly hits something the candidate ruled out"),
});
export const ScoredList = z.object({ finds: z.array(Scored) });
/** currency: set only when the page's own pay read found a currency other than USD (#1095). */
export type ScoredT = z.infer<typeof Scored> & { url: string; currency?: string };

// Built per call: the server runs for days between deploys, and the date decides what still looks open (#608).
const scorerSystem = () => `You score job postings for one candidate. Today is ${today()}.
Only use facts on the page. Never invent pay or dates; use null when the page doesn't state them. A pay range the job site marks as its own estimate is not posted pay: use null. Annualize hourly pay only if it is clearly full time.
Reasons are read on a phone: short, concrete, no filler. No em dashes.
Read the resume before you write a reason it may not fit. Never claim a gap the resume contradicts: if it lists an iOS app, the person is not "web only".`;

/**
 * strict: a failed scoring call throws instead of skipping the batch, for a single page someone added (#628).
 * One failed batch is skipped, but when every batch fails the run fails, so an outage isn't reported as "no matching
 * roles" and counted as today's search (#920).
 */
/** The progress line for one scoring batch. "of 12" keeps "postings 1 to 4" from reading as a 1-to-4 score (#2349). */
// "Pages", not "postings": a page is only a posting once the scorer says so, and the report says how many were (walkthrough 12-19).
export const scoringStep = (start: number, size: number, total: number) =>
  `Scoring ${total === 1 ? "the page" : size === 1 ? `page ${start + 1} of ${total}` : `pages ${start + 1} to ${start + size} of ${total}`} against your profile`;

export async function scorePages(ctx: Context, pages: Page[], usage: Usage, report?: Report, strict = false): Promise<ScoredT[]> {
  const out: ScoredT[] = [];
  const batches = Math.ceil(pages.length / BATCH);
  let failed = 0;
  for (let i = 0; i < pages.length; i += BATCH) {
    const batch = pages.slice(i, i + BATCH);
    const n = i / BATCH + 1;
    await report?.(75 + (20 * (n - 1)) / Math.max(1, batches), scoringStep(i, batch.length, pages.length));
    const body = batch.map((p, j) => `[${j}] URL: ${p.url}\n${p.text}`).join("\n\n=====\n\n");
    try {
      const res = await completeJSON({
        name: "score",
        schema: ScoredList,
        usage,
        maxTokens: 4000,
        system: scorerSystem(),
        user: `${profileBlock(ctx)}\n\n<pages>\n${body}\n</pages>\n\nReturn one entry per page, using its [n] as index.`,
      });
      // One entry per page: small models sometimes repeat an index, which would count the posting twice (#612).
      const seen = new Set<number>();
      // Pages go out as [0] to [n-1]. A reply with an entry at [n] and none at [0] counted from 1, and read as written it
      // put each score on the posting before its own (#1477).
      const shift = !res.finds.some((f) => f.index === 0) && res.finds.some((f) => f.index === batch.length) ? 1 : 0;
      for (const f of res.finds) {
        if (seen.has(f.index)) continue;
        seen.add(f.index);
        const page = batch[f.index - shift];
        // The model sometimes misses pay even when it's on the page, or gives the hourly rate of a part-time role (#702);
        // the deterministic read fills the gap. It also replaces a range missing one end: a lone low end read as the top
        // and cut the find as below the floor (#851).
        const comp = { comp_min: annualPay(f.comp_min), comp_max: annualPay(f.comp_max) };
        if (!page) continue;
        // Pay posted in another currency: the model copies the posted numbers as dollars, so the page's read and its
        // currency win, and the USD floor leaves it alone (#1095).
        if (page.pay && page.pay.currency !== "USD") out.push({ ...f, comp_min: page.pay.min, comp_max: page.pay.max, currency: page.pay.currency, url: page.url });
        // Pay in a currency the page reader can't parse ("70-90k € brutto", "¥8,000,000"): the model's numbers aren't
        // dollars, so the find keeps no pay rather than be cut by the USD floor or shown as "$" in the email (#1709).
        else if (!page.pay && foreignPayOnly(page.text)) out.push({ ...f, comp_min: null, comp_max: null, url: page.url });
        else out.push({ ...f, ...comp, url: page.url, ...((comp.comp_min == null || comp.comp_max == null || unconverted(comp, page.pay)) && page.pay && { comp_min: page.pay.min, comp_max: page.pay.max }) });
      }
    } catch (e) {
      console.error("[discover] scoring batch failed", e);
      if (strict) throw new Error(`${BRAND.name} couldn't score that posting just now. Try adding it again.`);
      failed++;
    }
  }
  if (batches && failed === batches) throw new Error(`${BRAND.name} read ${pages.length} postings but couldn't score any of them. It will try again later.`);
  return out;
}

/** How many read pages got no score: scorePages gives each scored page one entry, carrying the page's URL (#1456). */
export const unscoredCount = (pages: Pick<Page, "url">[], scored: Pick<ScoredT, "url">[]) => {
  const got = new Set(scored.map((s) => s.url));
  return pages.filter((p) => !got.has(p.url)).length;
};

// --- save ----------------------------------------------------------------------

/**
 * A real calendar day, or null: "2026-02-30" passes a pattern check but Postgres rejects it and the run fails (#626).
 * "2026-11-00" or "2026-13-01" make an invalid Date, whose toISOString throws, and year 0 is no date Postgres takes (#1057).
 * A posting can't go up in the future: a date past tomorrow is the deadline read as the posted day, and it would read
 * "today" on the board until then and stick there (#1718). A timestamp keeps its day.
 */
export const realDate = (raw: string | null, now = Date.now()) => {
  const d = raw?.match(/^(\d{4}-\d{2}-\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/)?.[1];
  if (!d || Number(d.slice(0, 4)) < 1900) return null;
  const t = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d) return null;
  return t.getTime() <= now + 864e5 ? d : null;
};

/**
 * An annual salary, or null. Under $10,000 is an hourly or monthly rate, not a year's pay: stored as annual it read as
 * below the floor and capped the score (#702). Over the integer column is a range in cents (#626).
 */
/**
 * The model copied a monthly, biweekly, weekly, daily or hourly range as written ("$12,000 - $15,000 per month" as 12000-15000),
 * and the page's own read already turned it into a year. Both ends times one pay period give the page's range (#1636).
 */
function unconverted(comp: { comp_min: number | null; comp_max: number | null }, pay: { min: number; max: number } | null): boolean {
  if (!pay || comp.comp_min == null || comp.comp_max == null || comp.comp_max >= pay.min) return false;
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.02 * b;
  return [12, 24, 26, 52, 260, 2080].some((k) => near(comp.comp_min! * k, pay.min) && near(comp.comp_max! * k, pay.max));
}

const annualPay = (n: number | null) => (n != null && Number.isFinite(n) && n >= 10_000 && n < 2 ** 31 ? Math.round(n) : null);

/**
 * The link check still counts the posting gone: it read gone, or read unknown since (a maintenance page or a timeout
 * keeps goneSince, and the next gone result closes it at once). Read unknown as open and a repost was missed (#2094).
 */
function stillGone(attributes: unknown) {
  const lc = (attributes as { linkCheck?: { state?: string; goneSince?: string } } | null)?.linkCheck;
  return lc?.state === "gone" || !!lc?.goneSince;
}

/** In an insert's conflict update: the shared row's link check still counts it gone and the new find is at another URL (#830, #2094). */
const goneSql = sql`(${schema.opportunities.attributes} -> 'linkCheck' ->> 'state' = 'gone' or ${schema.opportunities.attributes} -> 'linkCheck' ->> 'goneSince' is not null)`;
const reposted = sql`(${goneSql} and excluded.source_url is distinct from ${schema.opportunities.sourceUrl})`;

/** In an insert's conflict update: the shared row has no pay stored (#846). */
const noPay = sql`(${schema.opportunities.compMin} is null and ${schema.opportunities.compMax} is null)`;

/**
 * The fingerprint, or an older key a posting is stored under when none is under the new one: the key from before #2714
 * ("Designer (New York, NY)" keyed as "designer new york"), then the one from before #2705
 * ("Product Designer - JR12345" keyed with its requisition number), then the one from before #2703
 * ("UI/UX Designer" keyed apart from "UX/UI Designer"), then the one from before #2618
 * ("Designer - Contract" keyed with its type), then the one from before #2616
 * ("User Experience Designer" keyed as written), then the one from before #2615
 * ("Acme ApS" keyed with its legal form), then the one from before #2534
 * ("Bangalore" keyed apart from "Bengaluru"), then the one from before #2533 ("Fully Remote" keyed with its "fully"), then the one from before #2527
 * ("Austin TX" keyed with its state code in the city), then the one from before #2414
 * ("Designer - US" in "Remote, US" keyed with its country), then the one from before #2415
 * ("United States-Texas-Dallas" keyed as written), then the one from before #2396
 * ("US-NY-New York" keyed as written), then the one from before #2384
 * ("New York; San Francisco" keyed with both places), then the one from before #2302
 * ("Hybrid - New York, NY" keyed with its mode), then the one from before #2298
 * ("Greater Boston" keyed as written), then the one from before #2056
 * ("Designer, Growth - Remote" keyed as "Designer"), then the one from before #1915
 * ("Designer - New York" keyed with its place), then the one from before #1914
 * ("The Home Depot" keyed with its "The"), then the one from before #1913
 * ("VP of Design" keyed as written), then the one from before #1830
 * ("New York City" keyed as written), then the one from before #1831 ("Acme Pvt Ltd" keyed as "acme pvt"), then the one from before #1828
 * ("Sr. Designer" keyed with "sr"), then the one from before #1645 ("Acme, Inc." keyed with its legal form), then the one
 * from before #1269 ("Montréal" saved with the é as a space). So a posting saved last week is matched, not saved again.
 */
async function baseKey(f: { company: string; title: string; location: string }) {
  const fp = fingerprint(f.company, f.title, f.location);
  const keys = [
    ...new Set([
      fp,
      bracketFingerprint(f.company, f.title, f.location),
      reqFingerprint(f.company, f.title, f.location),
      pairFingerprint(f.company, f.title, f.location),
      typeFingerprint(f.company, f.title, f.location),
      uxFingerprint(f.company, f.title, f.location),
      formFingerprint(f.company, f.title, f.location),
      remoteFingerprint(f.company, f.title, f.location),
      spacedStateFingerprint(f.company, f.title, f.location),
      commaStateFingerprint(f.company, f.title, f.location),
      ownRegionTitleFingerprint(f.company, f.title, f.location),
      codedPlaceFingerprint(f.company, f.title, f.location),
      onePlaceFingerprint(f.company, f.title, f.location),
      modeBeforeFingerprint(f.company, f.title, f.location),
      leadingModeFingerprint(f.company, f.title, f.location),
      metroAreaFingerprint(f.company, f.title, f.location),
      looseModeFingerprint(f.company, f.title, f.location),
      placedTitleFingerprint(f.company, f.title, f.location),
      withTheFingerprint(f.company, f.title, f.location),
      rankOnlyFingerprint(f.company, f.title, f.location),
      unspelledCityFingerprint(f.company, f.title, f.location),
      usFormFingerprint(f.company, f.title, f.location),
      unspelledFingerprint(f.company, f.title, f.location),
      suffixedFingerprint(f.company, f.title, f.location),
      legacyFingerprint(f.company, f.title, f.location),
    ]),
  ];
  if (keys.length === 1) return fp;
  const rows = await db
    .select({ fp: schema.opportunities.fingerprint, company: schema.opportunities.company, title: schema.opportunities.title, location: schema.opportunities.location })
    .from(schema.opportunities)
    .where(inArray(schema.opportunities.fingerprint, keys));
  // An older key counts only for a row saved under it: a row whose own key today is that key is another job. "Designer,
  // Growth - Remote" had the old key "designer", which is a "Designer" row's key now, and the new job was saved onto it (#2505).
  return keys.find((k) => rows.some((r) => r.fp === k && (k === fp || fingerprint(r.company, r.title, r.location) !== k))) ?? fp;
}

/**
 * The posting's dedupe key. The fingerprint drops title parentheticals, so "Designer (Payments)" and "Designer (Identity)"
 * at one company and city share it, and the second job was saved onto the first's row and never shown (#838). When the
 * titles differ and both links name a different job on the same site, the second gets a key of its own. A key from a job
 * board next to one from an ATS says nothing about whether they are two jobs: "Designer (Remote)" on Greenhouse and
 * "Designer" on LinkedIn are one, so the fingerprint stands, or the split row whose full title it shares (#1679).
 */
type KeyRow = { title: string; sourceUrl: string | null; location: string };

async function postingKey(f: { company: string; title: string; location: string; url: string }, cut: Map<string, KeyRow> = new Map()) {
  // A posting this run cut is never stored, so a lookalike is judged against what was cut, as against a stored row (#2114).
  const stored = async (k: string): Promise<KeyRow | undefined> =>
    (
      await db
        .select({ title: schema.opportunities.title, sourceUrl: schema.opportunities.sourceUrl, location: schema.opportunities.location })
        .from(schema.opportunities)
        .where(eq(schema.opportunities.fingerprint, k))
    )[0] ?? cut.get(k);
  const base = await baseKey(f);
  const first = await stored(base);
  // The fingerprint keeps only the city, so "Remote, US" and "Remote, Canada" share it. A posting in another state or
  // country than the one stored under it gets its region added to the key, so neither overwrites the other (#1285). The
  // first stays under the plain key, so every posting stored before is still matched.
  const fp = first && placesDiffer(first.location, f.location) ? `${base}@${placeId(f.location)}` : base;
  const mine = atsKey(f.url);
  if (!mine) return fp;
  const hit = fp === base ? first : await stored(fp);
  const theirs = hit?.sourceUrl ? atsKey(hit.sourceUrl) : null;
  if (!hit || !theirs || theirs === mine || fullTitle(hit.title) === fullTitle(f.title)) return fp;
  if (site(theirs) === site(mine)) return `${fp}:${mine}`;
  const split = await db
    .select({ title: schema.opportunities.title, fingerprint: schema.opportunities.fingerprint })
    .from(schema.opportunities)
    .where(sql`starts_with(${schema.opportunities.fingerprint}, ${`${fp}:`})`);
  return split.find((o) => fullTitle(o.title) === fullTitle(f.title))?.fingerprint ?? fp;
}

/** The site a job key names: "greenhouse" for "greenhouse:4001234005", "linkedin" for "linkedin:3901234567". */
const site = (key: string) => key.slice(0, key.indexOf(":"));

/** Finds the link check closed before they applied: a repost brings these back (Eric, #922). */
const REOPENABLE = ["Not applied", "Auto-applying"];

/**
 * This board's find was closed by the link check before they applied, but the shared posting is no longer marked gone:
 * another board saved the repost first, which moved the shared row to the new link and dropped the check (#2070).
 */
function repostedHere(r: { stage: string; closedFrom: string | null; attributes: unknown }) {
  if (r.stage !== "Closed" || !r.closedFrom || !REOPENABLE.includes(r.closedFrom)) return false;
  return !stillGone(r.attributes);
}

/**
 * A job the link check closed came back at a new link (#922). On this board, a find closed before they applied is back as
 * "Not applied", unarchived and without Lookout's closed line; returns its score, or null. One closed after they applied
 * (Ghosted, Not selected) stays closed with a note of the new link.
 */
async function reopenReposted(searchId: string, opportunityId: string, url: string): Promise<number | null> {
  const uo = schema.userOpportunities;
  const mine = and(eq(uo.searchId, searchId), eq(uo.opportunityId, opportunityId), eq(uo.stage, "Closed"));
  const [back] = await db
    .update(uo)
    .set({
      stage: "Not applied",
      archived: false,
      closedFrom: null,
      notes: sql`btrim(regexp_replace(regexp_replace(${uo.notes}, ${CLOSED_NOTE_SQL}, '', 'gn'), '\n{3,}', '\n\n', 'g'), E' \t\r\n')`,
      // Added again now: the run counts it as new, so the finds email, which takes finds added since the last one, has it too (#1363).
      addedAt: new Date(),
    })
    .where(and(mine, inArray(uo.closedFrom, REOPENABLE)))
    .returning({ score: uo.score, userId: uo.userId });
  if (back) {
    await resumeAutoApply(searchId, back.userId, opportunityId);
    return back.score;
  }
  // Closed before #922 recorded the stage: Lookout's closed line says it was Lookout's, so it gets the note, not a guess.
  const line = repostedNote(dayKey(new Date(), env.timezone), url);
  await db
    .update(uo)
    .set({ notes: sql`case when ${uo.notes} ~ '\\S' then regexp_replace(${uo.notes}, '\\s+$', '') || ${`\n\n${line}`} else ${line} end` })
    .where(and(mine, sql`(${uo.closedFrom} is not null or ${uo.notes} ~ ${`(?n)${CLOSED_NOTE_SQL}`})`));
  return null;
}

/** Application statuses still in progress: the board shows these as Auto-applying (#182). */
const IN_PROGRESS = APPLICATION_STATUSES.filter((s) => !["canceled", "failed", "submitted"].includes(s));

/**
 * A reopened repost had an application (#2098). One the link check canceled while queued starts again; the scheduler's
 * sweep, or opening Applications, picks it up. One still in progress stays. Either way the find is Auto-applying again,
 * as before it closed. One the person canceled, or one that failed, stays as it is (#822).
 */
async function resumeAutoApply(searchId: string, userId: string, opportunityId: string) {
  const a = schema.applications;
  const [app] = await db.select().from(a).where(and(eq(a.userId, userId), eq(a.opportunityId, opportunityId)));
  if (!app) return;
  if (app.status === "canceled" && app.report.canceledGone) {
    const restarted = await db
      .update(a)
      .set({ status: "queued", updatedAt: new Date(), report: sql`${a.report} - 'canceledGone'` })
      .where(and(eq(a.id, app.id), eq(a.status, "canceled")))
      .returning({ id: a.id });
    if (!restarted.length) return;
  } else if (!IN_PROGRESS.includes(app.status)) return;
  const uo = schema.userOpportunities;
  await db
    .update(uo)
    .set({ stage: "Auto-applying" })
    .where(and(eq(uo.searchId, searchId), eq(uo.opportunityId, opportunityId), eq(uo.stage, "Not applied")));
}

/** A link's URL text and, on a known ATS, its job key: both say "already on the board" (#670, #1146). */
const keysOf = (u: string) => [normUrl(u), atsKey(u)].filter((k): k is string => !!k);

/**
 * One page per address the reads landed on, and none that landed on a find already on the board. Search results are
 * deduped before reading, but a redirect can send two of them to one page (closed postings that all go to the careers
 * home) or one to a find already saved, and each was scored again (#1475). onBoard counts the second kind.
 */
export function uniquePages<P extends { url: string }>(pages: P[], knownUrls: string[]) {
  const known = new Set(knownUrls.flatMap(keysOf));
  const seen = new Set<string>();
  const out: P[] = [];
  let onBoard = 0;
  for (const p of pages) {
    const keys = keysOf(p.url);
    if (keys.some((k) => seen.has(k))) continue;
    for (const k of keys) seen.add(k);
    if (keys.some((k) => known.has(k))) onBoard++;
    else out.push(p);
  }
  return { pages: out, onBoard };
}

export async function save(ctx: Context, finds: ScoredT[], via: "agent" | "manual"): Promise<RunTally & { newFinds: { id: string; score: number }[] }> {
  // Same check as gatherHits: in agent mode this is the only one, so a board job sent back at another link for the same
  // ATS job (boards.greenhouse.io for job-boards, a company ?gh_jid= page) is known, not a second find (#1146).
  const known = new Set(ctx.knownUrls.flatMap(keysOf));
  // Added in this run: a second copy of one of these is a repeat, not something already on the board (#1531).
  const fresh = new Set<string>();
  const freshIds = new Set<string>();
  // Posting keys cut in this run, by the rules or the floor: one job at two links is cut once, not twice (#1637).
  const cut = new Map<string, KeyRow>();
  const t = emptyTally();
  const newFinds: { id: string; score: number }[] = [];
  for (const raw of finds) {
    // A reply with the ends the wrong way round ($200,000 low, $150,000 high) is one range: the top judges the floor (#1526).
    const [lo, hi] = [annualPay(raw.comp_min), annualPay(raw.comp_max)];
    // In agent mode the model may send back a board search link that names one job: save that job's own page (#1813).
    const f = { ...raw, ...(via === "agent" ? { url: jobPageUrl(raw.url) } : {}), ...(lo != null && hi != null && lo > hi ? { comp_min: hi, comp_max: lo } : { comp_min: lo, comp_max: hi }) };
    // In agent mode this is the only list-page check gatherHits would have made; a link the person added is theirs (#1631).
    if (!f.is_open_job_posting || !f.company || !f.title || (via === "agent" && listPage(f.url))) {
      t.notPostings++;
      continue;
    }
    if (keysOf(f.url).some((k) => fresh.has(k))) continue;
    t.postings++;
    if (via === "agent" && keysOf(f.url).some((k) => known.has(k))) {
      t.known++;
      continue;
    }
    const key = await postingKey(f, cut);
    // A copy of a find this run already cut by the rules or the floor isn't a second posting (#1637).
    if (cut.has(key)) {
      t.postings--;
      continue;
    }
    // A shared posting keeps the pay already stored (#846), so the rules and the floor judge that pay, not this read's (#879).
    const [stored] = await db
      .select({
        id: schema.opportunities.id,
        min: schema.opportunities.compMin,
        max: schema.opportunities.compMax,
        currency: schema.opportunities.currency,
        sourceUrl: schema.opportunities.sourceUrl,
        attributes: schema.opportunities.attributes,
      })
      .from(schema.opportunities)
      .where(eq(schema.opportunities.fingerprint, key));
    // The shared posting row: new, or an existing one that takes what this read adds.
    const upsert = async () =>
      (
        await db
          .insert(schema.opportunities)
          .values({
            type: "job",
            company: f.company.slice(0, 200),
            title: f.title.slice(0, 300),
            location: f.location.slice(0, 200),
            workMode: f.work_mode === "Unknown" ? null : f.work_mode,
            compMin: f.comp_min,
            compMax: f.comp_max,
            currency: f.currency ?? "USD",
            postedAt: realDate(f.posted_at),
            sourceUrl: f.url.slice(0, 1000),
            description: f.description.slice(0, 2000),
            fingerprint: key,
          })
          // The row is shared by everyone who has this find: keep its link and summary, only fill what's missing (#585, #846).
          // A posting the link check found gone and the company put up again at a new URL takes the new link, summary and
          // date, and drops the old check, so the repost isn't shown with the dead link and closed at once on its next check (#830).
          .onConflictDoUpdate({
            target: schema.opportunities.fingerprint,
            set: {
              sourceUrl: sql`case when ${reposted} then excluded.source_url else coalesce(${schema.opportunities.sourceUrl}, excluded.source_url) end`,
              description: sql`case when ${reposted} then excluded.description else coalesce(nullif(${schema.opportunities.description}, ''), excluded.description) end`,
              postedAt: sql`case when ${reposted} then coalesce(excluded.posted_at, ${schema.opportunities.postedAt}) else coalesce(${schema.opportunities.postedAt}, excluded.posted_at) end`,
              // A first read that missed the pay, date or work mode takes them from a later read; stored values stay (#846).
              // Pay fills as a pair, so a stored range is never half replaced.
              compMin: sql`case when ${noPay} then excluded.comp_min else ${schema.opportunities.compMin} end`,
              compMax: sql`case when ${noPay} then excluded.comp_max else ${schema.opportunities.compMax} end`,
              currency: sql`case when ${noPay} then excluded.currency else ${schema.opportunities.currency} end`,
              workMode: sql`coalesce(${schema.opportunities.workMode}, excluded.work_mode)`,
              attributes: sql`case when ${reposted} then ${schema.opportunities.attributes} - 'linkCheck' else ${schema.opportunities.attributes} end`,
            },
          })
          .returning()
      )[0];
    // Already on this board at another link: it is known, not a dealbreaker, under the floor or off location (#1109).
    // The shared row still takes this read, so a repost's new link reaches the board (#830).
    if (stored && freshIds.has(stored.id)) {
      t.postings--;
      continue;
    }
    if (stored) {
      const [mine] = await db
        .select({ id: schema.userOpportunities.opportunityId, stage: schema.userOpportunities.stage, closedFrom: schema.userOpportunities.closedFrom })
        .from(schema.userOpportunities)
        .where(and(eq(schema.userOpportunities.searchId, ctx.searchId), eq(schema.userOpportunities.opportunityId, stored.id)));
      if (mine) {
        // Same test as `reposted` in the upsert, read before the upsert drops the old check (#922).
        // Or another board already saved the repost, so only this board's own closed row still says so (#2070).
        const isRepost = (stillGone(stored.attributes) && stored.sourceUrl !== f.url.slice(0, 1000)) || repostedHere({ ...mine, attributes: stored.attributes });
        await upsert();
        const score = isRepost ? await reopenReposted(ctx.searchId, stored.id, f.url.slice(0, 1000)) : null;
        if (score != null) {
          t.added++;
          newFinds.push({ id: stored.id, score });
        } else t.known++;
        for (const k of keysOf(f.url)) known.add(k);
        continue;
      }
    }
    const pay = stored && (stored.min != null || stored.max != null) ? stored : { min: f.comp_min, max: f.comp_max, currency: f.currency ?? "USD" };
    // The floor is in US dollars; pay in another currency isn't converted, so the floor doesn't judge it (#1095).
    const floor = pay.currency === "USD" ? ctx.floor : null;
    const ruled = applyRules(
      {
        score: f.score,
        reasonsMatch: f.reasons_match,
        reasonsGap: f.reasons_gap,
        locationFit: f.location_fit,
        dealbreaker: via === "manual" ? false : f.dealbreaker,
        compMin: pay.min,
        compMax: pay.max,
      },
      floor,
    );
    if (!ruled) {
      t.dealbreaker++;
      cut.set(key, { title: f.title, sourceUrl: f.url, location: f.location });
      continue;
    }
    // A range that tops out under the floor does not make the board (#740). A link the person adds still goes on, marked down.
    // One number counts as the top, so a lone starting pay like "$150,000+" under the floor is cut too (Eric, #877).
    const top = pay.max ?? pay.min;
    if (floor && top && top < floor) {
      t.belowFloor++;
      if (via !== "manual") {
        cut.set(key, { title: f.title, sourceUrl: f.url, location: f.location });
        continue;
      }
    }
    if (!f.location_fit) t.offLocation++;
    const opp = await upsert();
    const inserted = await db
      .insert(schema.userOpportunities)
      .values({
        userId: ctx.userId,
        searchId: ctx.searchId,
        opportunityId: opp.id,
        score: ruled.score,
        reasonsMatch: ruled.reasonsMatch,
        reasonsGap: ruled.reasonsGap,
        addedVia: via,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted.length) {
      t.added++;
      newFinds.push({ id: opp.id, score: ruled.score });
      freshIds.add(opp.id);
      for (const k of keysOf(f.url)) fresh.add(k);
    } else if (freshIds.has(opp.id)) t.postings--;
    else t.known++;
    for (const k of keysOf(f.url)) known.add(k);
  }
  return { ...t, newFinds };
}

/** The funnel, queries and tips shown after a search. */
export function makeReport(ctx: Context, r: Omit<RunReport, "tips">): RunReport {
  const floor = typeof ctx.answers.floor === "string" ? ctx.answers.floor.trim() : "";
  return { ...r, tips: buildTips(r, { answers: ctx.answers, hasResume: ctx.hasResume, floor, kind: ctx.kind }) };
}

// --- entry points ----------------------------------------------------------------

/** The search row a run belongs to (#8): every run is for one of the account's searches. */
async function searchOf(searchId: string) {
  const [s] = await db.select().from(schema.searches).where(eq(schema.searches.id, searchId));
  if (!s) throw new Error("Search not found");
  return s;
}

/** Scheduled (or "Search now") discovery for one search (#8). */
export async function discover(searchId: string, trigger: "scheduled" | "manual" = "scheduled") {
  const search = await searchOf(searchId);
  // RFP searches read SAM.gov's API instead of the web (#272).
  if (search.kind === "rfp") return discoverRfp(searchId, search.userId, trigger);
  if ((await getAiConfig()).provider === "agent") {
    const run = await startRun(search.userId, trigger, { searchId, status: "queued", request: { type: "discover", searchId } });
    await progress(run.id, 0, "Queued. Waiting for the search agent to pick this up");
    return { found: 0, added: 0, queued: true };
  }
  const run = await startBudgetedRun(search.userId, trigger, { searchId });
  traceAs("search", search.userId, run.id);
  const usage = emptyUsage();
  try {
    const report: Report = (pct, step) => progress(run.id, pct, step);
    await report(3, "Reading your profile and materials");
    const ctx = await loadContext(searchId);
    const sp = await ensureSearchProfile(searchId, usage);
    if (sp.rebuilt) await report(5, "Updated your search profile from your latest changes");
    ctx.searchProfile = sp.profile;
    await report(6, "Planning searches");
    const queries = await makeQueries(ctx, usage);
    const { hits, onBoard, fallbacks } = await gatherHits(ctx, queries, usage, report);
    await report(37, `Found ${hits.length} new results. Picking the most promising`);
    const picks = await pickHits(ctx, hits, usage);
    const failed: string[] = [];
    const opened = await fetchAll(picks.map((h) => h.url), report, failed);
    // Picks that would not open are replaced once from the results nobody picked (#1662).
    const more = replacements(hits, picks.map((h) => h.url), failed);
    if (more.length) opened.push(...(await fetchAll(more, report)));
    const landed = uniquePages(opened, ctx.knownUrls);
    const pages = landed.pages;
    await report(75, `Read ${pages.length} ${pages.length === 1 ? "page" : "pages"}`);
    const scored = await scorePages(ctx, pages, usage, report);
    await report(97, "Saving new finds");
    const { newFinds, ...tally } = await save(ctx, scored, "agent");
    tally.known += onBoard + landed.onBoard;
    // Pages a failed batch or the model skipped have no entry. They aren't saved, so the next search reads them again,
    // but this run says so rather than calling everything "already on your board" (#1456).
    tally.unscored = unscoredCount(pages, scored);
    const { added, postings: found } = tally;
    await autoQueue(search.userId, newFinds).catch((e) => console.error("[auto-apply] queue failed", e));
    await report(98, "Checking that your open finds are still posted");
    tally.closed = await closeGonePostings(search.userId).catch((e) => (console.error("[links] check failed", e), 0));
    // Networking events (#7): only for people who set event interests, on their weekly or monthly schedule (#265); never fails the job search.
    const events = !featureOn("EVENTS") ? null : await findEventsIfDue(ctx, usage, (step) => report(99, step)).catch((e) => (console.error("[events] failed", e), null));
    const eventsNote = events ? `, plus ${events} ${events === 1 ? "event" : "events"}` : "";
    await progress(run.id, 100, doneStep(tally) + eventsNote);
    // A page that opened onto a find already on the board was still read: without it, a run whose every pick redirects
    // to the board reported read 0, told the person no page could be opened, and counted as failed in Metrics (#1649).
    const summary = makeReport(ctx, { queries, results: hits.length + onBoard, picked: picks.length, read: pages.length + landed.onBoard, tally, ...(fallbacks ? { fallbacks } : {}), ...(failed.length ? { unopened: failed.length } : {}) });
    await finishRun(run.id, usage, { found, added, report: summary });
    return { found, added, runId: run.id };
  } catch (e) {
    await finishRun(run.id, usage, { error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/**
 * Save a link the person added and finish its run: the first find only, under the URL they typed, kept even when
 * the scorer calls it closed. The in-process read and the search agent's answer both come through here (#876).
 */
export async function saveAddedLink(ctx: Context, runId: string, url: string, scored: ScoredT[], usage: Usage) {
  // A closed posting is kept; a page that is not a job at all (an article about warehouses) is not (#1662).
  const one = scored.slice(0, 1).map((s) => ({ ...s, url, is_open_job_posting: s.is_job_posting !== false && (s.is_open_job_posting || !!s.title) }));
  // save() counts an entry with no company or title as not a posting; only a counted posting can be "already on your board" (#668).
  const { added, postings } = await save(ctx, one, "manual");
  if (postings) await progress(runId, 100, added ? `Added ${one[0].title} at ${one[0].company}` : "That posting is already on your board");
  await finishRun(runId, usage, { found: postings, added, error: postings ? null : "That page didn't look like a job posting" });
  return { added, found: postings };
}

/** Manual add: read one posting by URL, score it, add it to the search's board (#8). */
export async function addByUrl(searchId: string, url: string) {
  const search = await searchOf(searchId);
  const userId = search.userId;
  if ((await getAiConfig()).provider === "agent") {
    const run = await startRun(userId, "url", { searchId, status: "queued", request: { type: "url", url } });
    await progress(run.id, 0, "Queued. Waiting for the search agent to read the posting");
    return { added: 0, queued: true };
  }
  const run = await startBudgetedRun(userId, "url", { searchId });
  traceAs("add-link", userId, run.id);
  const usage = emptyUsage();
  try {
    await progress(run.id, 10, `Opening ${host(url)}`);
    const ctx = await loadContext(searchId);
    let page: Page;
    try {
      const { url: finalUrl, html, redirects } = await fetchPage(url);
      page = { url: finalUrl, text: pageText(html, 12000), pay: findPay(html) };
      // A closed Greenhouse or Workable job lands on the company's job list, which is not "not a job posting" (walkthrough 12-19).
      if (boardSaysClosed(finalUrl, redirects)) throw new FetchError(GONE_LINK);
    } catch (e) {
      throw new Error(e instanceof FetchError ? e.message : "Couldn't load that page");
    }
    await progress(run.id, 45, "Reading the posting and scoring it against your profile");
    const scored = await scorePages(ctx, [page], usage, undefined, true);
    return { added: (await saveAddedLink(ctx, run.id, url, scored, usage)).added };
  } catch (e) {
    await finishRun(run.id, usage, { error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

export async function isRunning(userId: string) {
  const r = await db
    .select({ id: schema.runs.id })
    .from(schema.runs)
    .where(and(eq(schema.runs.userId, userId), inArray(schema.runs.status, ["queued", "running"])))
    .limit(1);
  return r.length > 0;
}
