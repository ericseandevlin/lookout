import "server-only";
import { and, eq } from "drizzle-orm";
import { HttpError } from "@/lib/api";
import { track } from "@/lib/eventStore";
import { assertBudget, BudgetError } from "@/lib/ai/runs";
import { addByUrl, discover, isRunning } from "@/lib/agent/discover";
import { rateLimit } from "@/lib/ratelimit";
import { getAiConfig } from "@/lib/config";
import { db, schema } from "@/lib/db";
import { answeredCount, kindOf, kinds } from "@/lib/kinds";
import { searchBlocker } from "@/lib/ready";
import { searchOn } from "@/lib/sources";
import { getActiveSearch } from "@/lib/searches";
import { BRAND } from "@/lib/brand";

/**
 * Board actions shared by the app's routes and the MCP server (#2351), so an assistant gets exactly the
 * checks, limits and events the board does.
 */

export type FindPatch = {
  /** Which search's board this find is on (#8); the same posting can sit on two boards. */
  searchId?: string;
  pinned?: boolean;
  archived?: boolean;
  stage?: string;
  notes?: string;
  seen?: true;
  /** "Not a fit" reason; null clears it (e.g. on restore). */
  feedback?: string | null;
};

/** Pin, archive, move, note or mark a find. Throws 404 when it isn't on this person's board. */
export async function updateFind(userId: string, id: string, p: FindPatch) {
  const { seen, feedback, searchId, ...rest } = p;
  const set: Partial<typeof schema.userOpportunities.$inferInsert> = { ...rest };
  // A stage must be one its kind's stages, and an ended stage archives the find,
  // whichever client set it (#180, #8). Leaving one does not unarchive it; Restore does.
  if (rest.stage) {
    const [opp] = await db
      .select({ type: schema.opportunities.type })
      .from(schema.opportunities)
      .where(eq(schema.opportunities.id, id));
    const cfg = kindOf(opp?.type);
    if (!cfg.stages.includes(rest.stage)) throw new HttpError(400, "Not a stage for this find.");
    if (cfg.endedStages.includes(rest.stage)) set.archived = true;
    // closed_from marks a find the link check closed, so a repost can bring it back (#922). Once the person moves it to
    // another stage it is theirs: a later close of their own must not read as Lookout's (#2100).
    if (rest.stage !== "Closed") set.closedFrom = null;
  }
  if (feedback !== undefined) set.feedback = feedback ? { reason: feedback, at: new Date().toISOString() } : null;
  // Any interaction marks the find as seen, like opening it does.
  if (seen || Object.keys(rest).length || feedback !== undefined) set.seenAt = new Date();
  // The board is per search (#8): scope to that board when the client names it.
  const where = and(
    eq(schema.userOpportunities.userId, userId),
    eq(schema.userOpportunities.opportunityId, id),
    ...(searchId ? [eq(schema.userOpportunities.searchId, searchId)] : []),
  );
  const updated = await db.update(schema.userOpportunities).set(set).where(where).returning({ id: schema.userOpportunities.opportunityId });
  if (!updated.length) throw new HttpError(404, "Not found");
  if (rest.pinned !== undefined) await track(userId, "pin", id, { on: rest.pinned });
  if (rest.stage) await track(userId, "stage_change", id, { stage: rest.stage });
  if (feedback) await track(userId, "not_a_fit", id, { reason: feedback });
}

/** Manual add, to the active search's board (#8). Runs in the background; the board's run shows progress. */
export async function addFindByUrl(userId: string, url: string) {
  if (!await rateLimit(`add-url:${userId}`, 20, 24 * 3600_000)) throw new HttpError(429, "That's enough links for today.");
  const search = await getActiveSearch(userId);
  if (!search) throw new HttpError(409, "Create a search first.");
  // A kind without sources yet (rfp until SAM.gov lands, #8) can't be searched.
  if (!kindOf(search.kind).discovery) throw new HttpError(400, "Adding finds by link isn't on for this kind yet.");
  const ai = await getAiConfig();
  if (ai.provider !== "agent" && !ai.model) throw new HttpError(503, "Adding links isn't set up yet: no AI model is configured.");
  if (await isRunning(userId)) throw new HttpError(409, `${BRAND.name} is already working. Try again in a minute.`);
  await track(userId, "find_added");
  void addByUrl(search.id, url).catch((e) => {
    if (!(e instanceof BudgetError)) console.error("addByUrl", e);
  });
}

/** The same readiness rule the board shows, checked here too so a stale tab can't start an empty search (#255). */
async function blocker(userId: string) {
  const search = await getActiveSearch(userId);
  const resumes = await db
    .select({ status: schema.materials.status })
    .from(schema.materials)
    .where(and(eq(schema.materials.userId, userId), eq(schema.materials.kind, "resume")));
  const answered = search ? answeredCount(kinds[search.kind] ?? kinds.job, search.answers) : 0;
  return {
    search,
    blocker: searchBlocker(answered, resumes.some((r) => r.status === "done") ? "done" : resumes[0]?.status),
    kind: search?.kind ?? "job",
  };
}

/** "Search now". Limited to a few a day per person on top of the spend caps. Runs the active search (#8). */
export async function searchNow(userId: string) {
  if (await isRunning(userId)) throw new HttpError(409, "A search is already running.");
  const missing = await blocker(userId);
  if (!missing.search) throw new HttpError(409, "Create a search first.");
  if (missing.blocker) throw new HttpError(409, `${missing.blocker.text}.`);
  // A kind without a source can't be searched (rfp needs a SAM.gov key, #272).
  if (!searchOn(missing.kind)) throw new HttpError(400, `Searching for this isn't on yet. ${BRAND.name} will tell you when it is.`);
  try {
    await assertBudget(userId);
  } catch (e) {
    if (e instanceof BudgetError) throw new HttpError(429, e.message);
    throw e;
  }
  const ai = await getAiConfig();
  if (ai.provider !== "agent" && !ai.model) throw new HttpError(503, "Search isn't set up yet: no AI model is configured. An admin can set one under Admin > AI settings.");
  if (!await rateLimit(`run-now:${userId}`, 3, 24 * 3600_000)) throw new HttpError(429, "You can search on demand 3 times a day.");
  await track(userId, "search_run", "manual");
  void discover(missing.search.id, "manual").catch((e) => console.error("discover", e));
}
