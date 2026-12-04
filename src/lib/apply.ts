import "server-only";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import type { ApplicationStatus, AutoApplySettings } from "@/lib/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { kick } from "@/lib/application/run";
import { track } from "@/lib/eventStore";
import { autoSubmitOn, submitMode, type SubmitMode } from "@/lib/application/submitMode";

/** Auto-apply is a beta, open to every signed-in account (#1953). Each person turns it on for themselves. */
// Off unless FEATURE_AUTO_APPLY=on in the server's .env.
export const canUseAutoApply = (user: SessionUser) => Boolean(user) && process.env.FEATURE_AUTO_APPLY === "on";

const DEFAULT_AUTO_APPLY: AutoApplySettings = { enabled: false, threshold: 5, dailyCap: 3 };

export async function getAutoApplySettings(userId: string): Promise<AutoApplySettings> {
  const [s] = await db.select({ a: schema.settings.autoApply }).from(schema.settings).where(eq(schema.settings.userId, userId));
  return { ...DEFAULT_AUTO_APPLY, ...(s?.a ?? {}) };
}

export async function saveAutoApplySettings(userId: string, patch: Partial<AutoApplySettings>) {
  const prev = await getAutoApplySettings(userId);
  const next = { ...prev, ...patch };
  await db
    .insert(schema.settings)
    .values({ userId, autoApply: next })
    .onConflictDoUpdate({ target: schema.settings.userId, set: { autoApply: next } });
  if (next.enabled !== prev.enabled) await track(userId, next.enabled ? "auto_apply_on" : "auto_apply_off");
  return next;
}

export type ApplicationRow = {
  id: string;
  findId: string;
  company: string;
  role: string;
  url: string | null;
  score: number | null;
  status: ApplicationStatus;
  queuedBy: "user" | "auto";
  ats: string | null;
  submit: SubmitMode;
  createdAt: string;
  submittedAt: string | null;
  items: number;
  error: string | null;
};

export async function listApplications(userId: string): Promise<ApplicationRow[]> {
  const rows = await db
    .select({ a: schema.applications, o: schema.opportunities, u: schema.userOpportunities })
    .from(schema.applications)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.applications.opportunityId))
    .leftJoin(
      schema.userOpportunities,
      and(eq(schema.userOpportunities.opportunityId, schema.applications.opportunityId), eq(schema.userOpportunities.userId, userId)),
    )
    .where(eq(schema.applications.userId, userId))
    .orderBy(desc(schema.applications.createdAt));
  const counts = await db
    .select({ id: schema.applicationItems.applicationId, n: sql<number>`count(*)::int` })
    .from(schema.applicationItems)
    .innerJoin(schema.applications, eq(schema.applications.id, schema.applicationItems.applicationId))
    .where(eq(schema.applications.userId, userId))
    .groupBy(schema.applicationItems.applicationId);
  const n = new Map(counts.map((c) => [c.id, c.n]));
  return rows.map(({ a, o, u }) => ({
    id: a.id,
    findId: o.id,
    company: o.company,
    role: o.title,
    url: o.sourceUrl,
    score: u?.score ?? null,
    status: a.status,
    queuedBy: a.queuedBy,
    ats: a.ats,
    submit: submitMode({ ats: a.ats, url: o.sourceUrl, autoSubmit: autoSubmitOn(), captcha: a.report.fill?.captcha }),
    createdAt: a.createdAt.toISOString(),
    submittedAt: a.submittedAt?.toISOString() ?? null,
    items: n.get(a.id) ?? 0,
    error: a.status === "failed" ? (a.report.error ?? "Something went wrong") : null,
  }));
}

/** Queue a find for auto-apply. Idempotent: queuing the same find again returns the existing application. */
export async function queueApplication(userId: string, opportunityId: string, by: "user" | "auto") {
  const [onBoard] = await db
    .select({ id: schema.userOpportunities.opportunityId })
    .from(schema.userOpportunities)
    .where(and(eq(schema.userOpportunities.userId, userId), eq(schema.userOpportunities.opportunityId, opportunityId)));
  if (!onBoard) return null;
  const [row] = await db
    .insert(schema.applications)
    .values({ userId, opportunityId, queuedBy: by })
    .onConflictDoUpdate({
      target: [schema.applications.userId, schema.applications.opportunityId],
      // Re-queuing a canceled or failed one starts it over; anything further along is left as is.
      set: { updatedAt: new Date() },
    })
    .returning();
  if (row.status === "canceled" || row.status === "failed") {
    await db.update(schema.applications).set({ status: "queued", queuedBy: by, updatedAt: new Date() }).where(eq(schema.applications.id, row.id));
    row.status = "queued";
  }
  if (row.status !== "submitted") await setAutoApplying(userId, opportunityId, true);
  return row;
}

/**
 * The board's Auto-applying stage follows the application (#182): queuing moves a Not applied find to it, canceling
 * moves it back. A stage the user picked is never overwritten; submitting moves it to Applied elsewhere.
 */
export async function setAutoApplying(userId: string, opportunityId: string, on: boolean) {
  await db
    .update(schema.userOpportunities)
    .set({ stage: on ? "Auto-applying" : "Not applied" })
    .where(and(eq(schema.userOpportunities.userId, userId), eq(schema.userOpportunities.opportunityId, opportunityId), eq(schema.userOpportunities.stage, on ? "Not applied" : "Auto-applying")));
}

/**
 * After a search: queue the new finds that meet the user's auto-apply threshold, best first,
 * within the daily cap. Only for users who have the beta and turned it on.
 */
export async function autoQueue(userId: string, newFinds: { id: string; score: number }[]) {
  if (!newFinds.length) return 0;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user || !canUseAutoApply(user)) return 0;
  const s = await getAutoApplySettings(userId);
  if (!s.enabled) return 0;
  const since = new Date(Date.now() - 24 * 3600_000);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.applications)
    .where(and(eq(schema.applications.userId, userId), eq(schema.applications.queuedBy, "auto"), gte(schema.applications.createdAt, since)));
  const room = Math.max(0, s.dailyCap - n);
  // A posting a second search finds is a new find there, but auto-apply never restarts one the person already has an
  // application for: queueApplication would bring a canceled or failed one back (#822). Only the person restarts those.
  const had = await db
    .select({ id: schema.applications.opportunityId })
    .from(schema.applications)
    .where(and(eq(schema.applications.userId, userId), inArray(schema.applications.opportunityId, newFinds.map((f) => f.id))));
  const skip = new Set(had.map((a) => a.id));
  // Nor one the person passed on (Nope, Not a fit) or applied to by hand on another search's board (#2122). A row the
  // link check closed counts as the stage it was closed from, so a gone posting they hadn't touched can still be applied to.
  const uo = schema.userOpportunities;
  const rows = await db
    .select({ id: uo.opportunityId, stage: uo.stage, archived: uo.archived, closedFrom: uo.closedFrom })
    .from(uo)
    .where(and(eq(uo.userId, userId), inArray(uo.opportunityId, newFinds.map((f) => f.id))));
  for (const r of rows) {
    const linkClosed = r.stage === "Closed" && !!r.closedFrom;
    const stage = linkClosed ? r.closedFrom : r.stage;
    if (stage !== "Not applied" || (r.archived && !linkClosed)) skip.add(r.id);
  }
  const picks = newFinds.filter((f) => f.score >= s.threshold && !skip.has(f.id)).sort((a, b) => b.score - a.score).slice(0, room);
  for (const f of picks) {
    const row = await queueApplication(userId, f.id, "auto");
    if (row?.status === "queued") kick(row.id);
  }
  return picks.length;
}
