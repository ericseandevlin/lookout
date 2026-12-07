import { and, eq } from "drizzle-orm";
import { authed, HttpError, json } from "@/lib/api";
import { db, schema } from "@/lib/db";
import type { ApplicationStatus } from "@/lib/db/schema";
import { kindOf } from "@/lib/kinds";
import { getActiveSearch } from "@/lib/searches";

/**
 * The stage an application puts its find in (#1662): a sent one is Applied, one still being drafted or reviewed is
 * Auto-applying, so the board and Auto-apply's "Needs you" don't disagree after a reset. None, failed or canceled: null.
 */
function applicationStage(status: ApplicationStatus | null): string | null {
  if (!status || status === "failed" || status === "canceled") return null;
  return status === "submitted" ? "Applied" : "Auto-applying";
}

/** Reset the active search's board (#8): each find back to its own kind's first stage, or the stage its application says. */
export const POST = authed(async (_req, { user }) => {
  const search = await getActiveSearch(user.id);
  if (!search) throw new HttpError(409, "Create a search first.");
  const rows = await db
    .select({ opportunityId: schema.userOpportunities.opportunityId, type: schema.opportunities.type, app: schema.applications.status })
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .leftJoin(schema.applications, and(eq(schema.applications.userId, user.id), eq(schema.applications.opportunityId, schema.userOpportunities.opportunityId)))
    .where(eq(schema.userOpportunities.searchId, search.id));
  await db.transaction(async (tx) => {
    for (const r of rows) {
      await tx
        .update(schema.userOpportunities)
        .set({ pinned: false, archived: false, stage: applicationStage(r.app) ?? kindOf(r.type).defaultStage, notes: "", seenAt: null, closedFrom: null })
        .where(
          and(
            eq(schema.userOpportunities.searchId, search.id),
            eq(schema.userOpportunities.opportunityId, r.opportunityId),
          ),
        );
    }
  });
  return json({ ok: true });
});
