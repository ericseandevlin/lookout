import "server-only";
import { and, desc, eq, gt, gte, inArray, isNotNull, lte, max, not } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { emailShell, escapeHtml, sendMail } from "@/lib/email";
import { unsubscribeParts } from "@/lib/bulkMail";
import { env } from "@/lib/env";
import { goLink } from "./digestLinks";
import { dueLabel, pickDueSoon, stillDue } from "./digestDue";
import { compLabel } from "./digestComp";
import { color } from "@/lib/tokens";
import { scheduleLabel } from "./firstWeek";
import { kinds } from "./kinds";
import { BRAND } from "@/lib/brand";

/** Every kind's ended stages: a find at one of them is over, so it is never a new find. */
const ENDED = new Set(Object.values(kinds).flatMap((k) => k.endedStages));

/** Email the finds a search added in the last day, plus pinned finds due in the next week (#304), if the user has the summary turned on. Links go through /go so clicks count (#34).
 * Due-soon finds alone send it too, but at most once a day, since this runs after every scheduled search. */
export async function sendDigest(userId: string, runId?: string) {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  const [s] = await db.select().from(schema.settings).where(eq(schema.settings.userId, userId));
  if (!u || !s?.digest) return;
  // New since the last finds email, at most a day back: a run less than 24h after the last one must not repeat it (#586).
  const [last] = await db.select({ at: max(schema.digests.sentAt) }).from(schema.digests).where(eq(schema.digests.userId, userId));
  const dayAgo = new Date(Date.now() - 24 * 3600_000);
  const since = last?.at && last.at > dayAgo ? last.at : dayAgo;
  const scored = await db
    .select()
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .where(and(eq(schema.userOpportunities.userId, userId), gt(schema.userOpportunities.addedAt, since), eq(schema.userOpportunities.archived, false)))
    .orderBy(desc(schema.userOpportunities.score));
  // A posting two of their searches found is one find, shown with its best score (#657).
  // A posting already on the board from another search before this window isn't new, even if a later search added it (#823).
  // A row the link check closed doesn't count: a repost brought back on one board is new until the others catch up (#2101).
  const uo = schema.userOpportunities;
  const earlier = scored.length
    ? await db
        .select({ id: uo.opportunityId })
        .from(uo)
        .where(
          and(
            eq(uo.userId, userId),
            lte(uo.addedAt, since),
            inArray(uo.opportunityId, scored.map((r) => r.opportunities.id)),
            not(and(eq(uo.stage, "Closed"), isNotNull(uo.closedFrom))!),
          ),
        )
    : [];
  // Only finds a search added count (#1127): links they added by hand or imported are already on their board, even if a search found them too.
  const own = scored.filter((r) => r.user_opportunities.addedVia !== "agent").map((r) => r.opportunities.id);
  // A find they already passed on (Nope) or that ended (Not selected, Ghosted, Closed by hand) isn't new, on any board (#2123).
  // Ending a find in the app also archives it, so this reads every row, archived or not; the link check's closes don't count (#2128).
  const passed = scored.length
    ? await db
        .select({ id: uo.opportunityId })
        .from(uo)
        .where(
          and(
            eq(uo.userId, userId),
            inArray(uo.opportunityId, scored.map((r) => r.opportunities.id)),
            inArray(uo.stage, [...ENDED]),
            not(and(eq(uo.stage, "Closed"), isNotNull(uo.closedFrom))!),
          ),
        )
    : [];
  const seen = new Set<string>([...earlier.map((r) => r.id), ...own, ...passed.map((r) => r.id)]);
  const rows = scored.filter((r) => r.user_opportunities.addedVia === "agent" && !seen.has(r.opportunities.id) && !!seen.add(r.opportunities.id));
  const pinned = await db
    .select()
    .from(schema.userOpportunities)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.userOpportunities.opportunityId))
    .where(and(eq(schema.userOpportunities.userId, userId), eq(schema.userOpportunities.pinned, true), eq(schema.userOpportunities.archived, false)));
  const newIds = new Set(rows.map((r) => r.opportunities.id));
  // A find pinned on two searches is one deadline. One already applied to or submitted has nothing left due (#1539).
  const pinnedFinds = [...new Map(pinned.filter((r) => stillDue(r.user_opportunities.stage)).map((r) => [r.opportunities.id, r.opportunities])).values()];
  const due = pickDueSoon(pinnedFinds.filter((o) => !newIds.has(o.id)), Date.now(), env.timezone);
  if (!rows.length && !due.length) return;
  if (!rows.length) {
    const [recent] = await db
      .select({ id: schema.digests.id })
      .from(schema.digests)
      .where(and(eq(schema.digests.userId, userId), gte(schema.digests.sentAt, new Date(Date.now() - 20 * 3600_000))))
      .limit(1);
    if (recent) return;
  }
  const items = rows.slice(0, 15).map(({ opportunities: o, user_opportunities: uo }) => {
    const posted = compLabel(o.compMin, o.compMax, o.currency);
    return { o, uo, comp: posted ?? "No comp posted", posted: !!posted };
  });
  const n = rows.length;
  // The list stops at 15; the rest are named, so the count in the subject adds up (#931).
  const more = n - items.length;
  // Unsubscribe link, postal address and one-click headers, as for any bulk mail (#28).
  const { footer, headers } = unsubscribeParts("digest", u.email, `You get this because the finds email is on in your ${BRAND.name} settings.`);
  const [dg] = await db.insert(schema.digests).values({ userId, runId: runId ?? null, finds: n }).returning({ id: schema.digests.id });
  const link = (target: string) => goLink(env.appUrl, dg.id, target);
  const moreLabel = `${more} more on your board`;
  const moreHtml = more > 0 ? `<div style="font-size:14px;padding:12px 0;border-top:1px solid ${color.border}"><a href="${link("board")}" style="color:#99220F;font-weight:600">${moreLabel}</a></div>` : "";
  const dueHtml = due.length
    ? `<div style="font-size:13px;font-weight:700;letter-spacing:.04em;color:#6B6358;margin:${n ? "28px" : "0"} 0 4px">DUE SOON</div>
<table width="100%" cellpadding="0" cellspacing="0">${due
        .map(
          ({ row: o, days }) => `<tr><td style="padding:12px 0;border-top:1px solid ${color.border}">
<div style="font-size:14px;font-weight:700;color:#99220F">${dueLabel(days).toUpperCase()}</div>
<div style="font-size:15px;font-weight:600;margin-top:2px"><a href="${link(o.id)}" style="color:#1D1A0F">${escapeHtml(o.title)}</a></div>
<div style="font-size:14px;color:#6B6358">${escapeHtml(o.company)}</div></td></tr>`,
        )
        .join("")}</table>`
    : "";
  const dueText = due.map(({ row: o, days }) => `${dueLabel(days)}: ${o.title}, ${o.company}\n${link(o.id)}`).join("\n\n");
  // The first finds email says when Lookout searches and where to change it: new people miss Settings (#992).
  const settingsUrl = `${env.appUrl}/settings#discovery`;
  const when = scheduleLabel({ freq: s.freq, day: s.runDay, days: s.runDays });
  const first = !last?.at;
  const lead = `${BRAND.name} searches ${when}. You can change how often, or turn off this email, in`;
  const firstHtml = first ? `<div style="font-size:14px;color:#6B6358;margin-top:20px">${escapeHtml(lead)} <a href="${settingsUrl}" style="color:#99220F;font-weight:600">Settings</a>.</div>` : "";
  const headline = n ? `${n} new ${n === 1 ? "find" : "finds"} today` : `${due.length} pinned ${due.length === 1 ? "find" : "finds"} due soon`;
  const html = emailShell(
    headline,
    `${n ? `<table width="100%" cellpadding="0" cellspacing="0">${items
      .map(
        // No location, no dangling " · " (#1062).
        ({ o, uo, comp, posted }) => `<tr><td style="padding:12px 0;border-top:1px solid ${color.border}">
<div style="font-size:14px;font-weight:700;color:#99220F">MATCH ${uo.score}/5</div>
<div style="font-size:15px;font-weight:600;margin-top:2px"><a href="${link(o.id)}" style="color:#1D1A0F">${escapeHtml(o.title)}</a></div>
<div style="font-size:14px;color:#6B6358">${escapeHtml(o.company)}${o.location.trim() ? ` · ${escapeHtml(o.location)}` : ""}</div>
<div style="font-size:14px;color:${posted ? "#99220F" : "#6B6358"};margin-top:2px">${escapeHtml(comp)}</div></td></tr>`,
      )
      .join("")}</table>${moreHtml}` : ""}${dueHtml}
<a href="${link("board")}" style="display:inline-block;margin-top:20px;background:#99220F;color:#fff;text-decoration:none;font-weight:600;font-size:14.5px;padding:13px 24px;border-radius:12px">Open your board</a>${firstHtml}${footer.html}`,
  );
  const newText = items.map(({ o, uo, comp }) => `${uo.score}/5  ${o.title}, ${o.company}${o.location.trim() ? ` (${o.location})` : ""} ${comp}\n${link(o.id)}`).join("\n\n");
  const text = [newText, more > 0 && `${moreLabel}: ${link("board")}`, dueText && `Due soon\n\n${dueText}`].filter(Boolean).join("\n\n");
  const firstText = first ? `\n\n${lead} Settings: ${settingsUrl}` : "";
  try {
    await sendMail({
      to: u.email,
      subject: n ? `${BRAND.name}: ${n} new ${n === 1 ? "find" : "finds"}${due.length ? `, ${due.length} due soon` : ""}` : `${BRAND.name}: ${headline}`,
      text: `${text}\n\nOpen your board: ${link("board")}${firstText}\n\n--\n${footer.text}`,
      html,
      headers,
    });
  } catch (e) {
    // Not sent, so it doesn't count as sent.
    await db.delete(schema.digests).where(eq(schema.digests.id, dg.id));
    throw e;
  }
}
