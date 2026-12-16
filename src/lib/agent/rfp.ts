import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { completeJSON, emptyUsage, type Usage } from "@/lib/ai/llm";
import { traceAs } from "@/lib/ai/trace";
import { startBudgetedRun, finishRun, progress } from "@/lib/ai/runs";
import { emptyTally } from "./report";
import { applyRules } from "./rules";
import { kindOf } from "@/lib/kinds";
import { samConfigured } from "@/lib/sources";
import { filterRfps, interleave, keepRfps, rfpFingerprint, rfpText, SAM_URL, samQueries, SamResponse, setAsideCodes, statesIn, type RfpItem } from "@/lib/samGov";
import { CITY_RECORD_URL, CityRecordResponse, cityRecordQuery, toCityRecordItem, wantsCityRecord } from "@/lib/cityRecord";
import { LA_RAMP_URL, LaRampResponse, laRampQuery, toLaRampItem, wantsLaRamp } from "@/lib/laRamp";
import { DELAWARE_BIDS_URL, DelawareBidsResponse, delawareBidsQuery, toDelawareBidItem, wantsDelawareBids } from "@/lib/delawareBids";
import { loadContext, makeReport, profileBlock, type Context } from "./discover";
import { ensureSearchProfile } from "./searchProfile";
import { BRAND } from "@/lib/brand";
import { dayKey } from "@/lib/spend";
import { env } from "@/lib/env";

/**
 * RFP discovery (#272): SAM.gov, plus city and state portals the geo answer points at (NYC City Record
 * for New York, LA RAMP for Los Angeles and California, Delaware Bids for Delaware). All give structured notices, so there is no web search or page reading: fetch, filter, score in batches, save
 * to the search's board.
 */

const BATCH = 6;
const MAX_SCORED = 30;
// The app's local date, not UTC's (#2444), as discover uses (#1388).
const today = () => dayKey(new Date(), env.timezone);


async function fetchSam(params: URLSearchParams) {
  params.set("api_key", process.env.SAM_API_KEY ?? "");
  const res = await fetch(`${SAM_URL}?${params}`, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  // Never log the URL: it carries the key.
  if (!res.ok) throw new Error(`SAM.gov answered ${res.status}`);
  return SamResponse.parse(await res.json()).opportunitiesData;
}

/** Keyless city and state portals (#272). Each is read only when the geo answer names its place. */
const PORTALS = [
  { name: "NYC City Record", state: "NY", wants: wantsCityRecord, url: () => `${CITY_RECORD_URL}?${cityRecordQuery()}`, parse: CityRecordResponse, toItem: toCityRecordItem },
  { name: "LA RAMP", state: "CA", wants: wantsLaRamp, url: () => `${LA_RAMP_URL}?${laRampQuery()}`, parse: LaRampResponse, toItem: toLaRampItem },
  { name: "Delaware Bids", state: "DE", wants: wantsDelawareBids, url: () => `${DELAWARE_BIDS_URL}?${delawareBidsQuery()}`, parse: DelawareBidsResponse, toItem: toDelawareBidItem },
];
type Portal = (typeof PORTALS)[number];

async function fetchPortal(p: Portal) {
  const res = await fetch(p.url(), { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${p.name} answered ${res.status}`);
  return p.parse.parse(await res.json());
}

/** "A", "A or B", "A, B or C". */
const either = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);
const both = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const RfpScore = z.object({
  finds: z.array(
    z.object({
      index: z.number().int(),
      score: z.number().int().min(1).max(5).describe("Fit: 5 = a bid they should make, 3 = possible, 1 = not their work"),
      reasons_match: z.array(z.string()).describe("Up to 4 short, specific reasons it fits the business, addressed as 'you'"),
      reasons_gap: z.array(z.string()).describe("Up to 3 short, specific reasons it may not fit"),
      location_fit: z.boolean().describe("True if the place of performance is somewhere they can serve (or none given)"),
      dealbreaker: z.boolean().describe("True only if it clearly hits something they ruled out"),
    }),
  ),
});

// Built per call: a module constant would keep the date the server started.
const rfpSystem = () => `You score government solicitations for one business. Today is ${today()}.
Only use the facts given for each notice; never invent values or dates. Reasons are read on a phone: short and concrete.`;

/**
 * One failed batch is skipped, but when every batch fails the run fails, so a model outage isn't reported as
 * "no new solicitations" and counted as today's search (#1359, as #920 did for jobs).
 */
async function scoreRfps(ctx: Context, items: RfpItem[], usage: Usage) {
  const out: { item: RfpItem; s: z.infer<typeof RfpScore>["finds"][number] }[] = [];
  let failed = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    try {
      const res = await completeJSON({
        name: "score_rfps",
        schema: RfpScore,
        usage,
        maxTokens: 3000,
        system: rfpSystem(),
        user: `${profileBlock(ctx)}\n\n<notices>\n${batch.map((it, j) => `[${j}]\n${rfpText(it)}`).join("\n\n")}\n</notices>\n\nReturn one entry per notice, using its [n] as index.`,
      });
      // One entry per notice: small models sometimes repeat an index, which saved it twice and counted it as known (#1284, like #612).
      const seen = new Set<number>();
      // Notices go out as [0] to [n-1]. A reply with an entry at [n] and none at [0] counted from 1, and read as written
      // it dropped the first notice and put each score on the notice after its own (#2506, as #1477 did for jobs).
      const shift = !res.finds.some((f) => f.index === 0) && res.finds.some((f) => f.index === batch.length) ? 1 : 0;
      for (const s of res.finds) {
        const item = batch[s.index - shift];
        if (seen.has(s.index) || !item) continue;
        seen.add(s.index);
        out.push({ item, s });
      }
    } catch (e) {
      console.error("[rfp] scoring batch failed", e);
      failed++;
    }
  }
  const batches = Math.ceil(items.length / BATCH);
  if (batches && failed === batches) throw new Error(`${BRAND.name} found ${items.length} ${items.length === 1 ? "notice" : "notices"} but couldn't score any of them. It will try again later.`);
  return out;
}

async function saveRfps(ctx: Context, scored: Awaited<ReturnType<typeof scoreRfps>>) {
  const t = emptyTally();
  for (const { item, s } of scored) {
    t.postings++;
    const ruled = applyRules({ score: s.score, reasonsMatch: s.reasons_match, reasonsGap: s.reasons_gap, locationFit: s.location_fit, dealbreaker: s.dealbreaker, compMin: item.value, compMax: item.value }, ctx.floor);
    if (!ruled) {
      t.dealbreaker++;
      continue;
    }
    // Under the floor: left off (#740).
    if (ctx.floor && item.value && item.value < ctx.floor) {
      t.belowFloor++;
      continue;
    }
    if (!s.location_fit) t.offLocation++;
    const [opp] = await db
      .insert(schema.opportunities)
      .values({
        type: "rfp",
        company: (item.agency || (item.source === "sam.gov" ? "Federal agency" : "Public agency")).slice(0, 200),
        title: item.title.slice(0, 300),
        location: item.place.slice(0, 200),
        postedAt: item.posted,
        sourceUrl: item.url,
        description: rfpText(item).slice(0, 2000),
        attributes: { due: item.due ?? "", setAside: item.setAside, ...(item.value && { value: item.value }), naics: item.naics, noticeId: item.noticeId, source: item.source },
        fingerprint: rfpFingerprint(item),
      })
      .onConflictDoUpdate({ target: schema.opportunities.fingerprint, set: { sourceUrl: item.url } })
      .returning();
    const inserted = await db
      .insert(schema.userOpportunities)
      .values({ userId: ctx.userId, searchId: ctx.searchId, opportunityId: opp.id, score: ruled.score, reasonsMatch: ruled.reasonsMatch, reasonsGap: ruled.reasonsGap, addedVia: "agent", stage: kindOf("rfp").defaultStage })
      .onConflictDoNothing()
      .returning();
    if (inserted.length) t.added++;
    else t.known++;
  }
  return t;
}

/** Notice IDs already on this search's board, so the same notice isn't scored twice. Portal IDs keep their own prefix ("nycr:", "ramp:", "de:"). */
async function knownNotices(searchId: string) {
  const rows = await db
    .select({ fp: schema.opportunities.fingerprint })
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .where(eq(schema.userOpportunities.searchId, searchId));
  return new Set(rows.map((r) => r.fp.replace(/^sam:/, "")));
}

/** One rfp search: SAM.gov and the portals the geo answer points at, filtered to what the business can bid on, scored and saved. */
export async function discoverRfp(searchId: string, userId: string, trigger: "scheduled" | "manual") {
  if (!samConfigured()) throw new Error("RFP search needs a SAM.gov API key (SAM_API_KEY).");
  const run = await startBudgetedRun(userId, trigger, { searchId });
  traceAs("rfp-search", userId, run.id);
  const usage = emptyUsage();
  try {
    await progress(run.id, 5, "Reading your profile");
    const ctx = await loadContext(searchId);
    ctx.searchProfile = (await ensureSearchProfile(searchId, usage)).profile;
    const queries = samQueries(ctx.answers);
    const portals = PORTALS.filter((p) => p.wants(ctx.answers.geo));
    const sources = ["SAM.gov", ...portals.map((p) => p.name)];
    await progress(run.id, 15, `Searching ${both(sources)} for open solicitations`);
    // One failed query is skipped; when every query fails (SAM.gov down or a bad key, and every portal read
    // down too), the run fails instead of reading as "no new solicitations" (#1359).
    const [samResults, portalResults] = await Promise.all([Promise.allSettled(queries.map((q) => fetchSam(q))), Promise.allSettled(portals.map(fetchPortal))]);
    for (const r of samResults) if (r.status === "rejected") console.error("[rfp] SAM.gov", r.reason instanceof Error ? r.reason.message : r.reason);
    portalResults.forEach((r, i) => {
      if (r.status === "rejected") console.error(`[rfp] ${portals[i].name}`, r.reason instanceof Error ? r.reason.message : r.reason);
    });
    const all = [...samResults, ...portalResults];
    if (all.length && all.every((r) => r.status === "rejected")) throw new Error(`${BRAND.name} couldn't reach ${either(sources)} just now. It will try again later.`);
    const raw = samResults.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    const portalRaw = portalResults.map((r) => (r.status === "fulfilled" ? r.value : []));
    // Notices outside the geographies the geo answer names are dropped before scoring (#272); "nationwide" or "remote" filters nothing.
    // A portal read because the answer names its city ("NYC, NJ") keeps that city's state too.
    const states = statesIn(ctx.answers.geo);
    if (states.size) for (const p of portals) states.add(p.state);
    // Sources take turns for the scoring slots, so a busy SAM.gov day still leaves room for the portals.
    const opts = { today: today(), known: await knownNotices(searchId), setAsides: setAsideCodes(ctx.answers.certs), states };
    const items = interleave([keepRfps(raw, opts), ...portals.map((p, i) => filterRfps(portalRaw[i].map(p.toItem), opts))], MAX_SCORED);
    await progress(run.id, 40, `Found ${items.length} open ${items.length === 1 ? "notice" : "notices"} you can bid on. Scoring them`);
    const scored = await scoreRfps(ctx, items, usage);
    await progress(run.id, 95, "Saving new finds");
    const tally = await saveRfps(ctx, scored);
    // A notice from a failed batch or one the reply skipped got no score; the report says so, as for jobs (#2506, like #1456).
    // scoreRfps keeps one entry per notice, so the difference is the count.
    tally.unscored = items.length - scored.length;
    await progress(run.id, 100, tally.added ? `Added ${tally.added} new ${tally.added === 1 ? "solicitation" : "solicitations"}` : "No new solicitations this time");
    const searched = [...queries.map((q) => `SAM.gov ${q.get("ncode") ? `NAICS ${q.get("ncode")}` : "all NAICS"}`), ...portals.map((p) => `${p.name} open solicitations`)];
    const report = makeReport(ctx, { queries: searched, results: raw.length + portalRaw.flat().length, picked: items.length, read: items.length, tally });
    await finishRun(run.id, usage, { found: tally.postings, added: tally.added, report });
    return { found: tally.postings, added: tally.added, runId: run.id };
  } catch (e) {
    await finishRun(run.id, usage, { error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}
