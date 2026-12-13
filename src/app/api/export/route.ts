import { asc, eq } from "drizzle-orm";
import { authed } from "@/lib/api";
import { db, schema } from "@/lib/db";
import { eventsFor } from "@/lib/eventStore";
import { listSearches } from "@/lib/searches";
import { getFinds, getState } from "@/lib/state";

export const GET = authed(async (_req, { user }) => {
  const {
    finds,
    profile,
    settings,
    materials,
    user: u,
    searchId,
  } = await getState(user);
  // The board is one search; the export is all of them, so a second search's finds and answers aren't left out (#468).
  const searches = await Promise.all(
    (await listSearches(user.id)).map(async (s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      active: s.id === searchId,
      profile: {
        answers: s.answers,
        savedAt: s.savedAt?.toISOString() ?? null,
      },
      finds: await getFinds(user.id, s.id),
    })),
  );
  const events = await eventsFor(user.id);
  // What Lookout knows, the interview and applications (walkthrough 2026-12-10): Delete everything removes them, so the
  // export holds them too. Private facts are the person's own, so they are in it, marked.
  const facts = await db
    .select({ text: schema.profileFacts.text, kind: schema.profileFacts.kind, source: schema.profileFacts.source, shareable: schema.profileFacts.shareable, createdAt: schema.profileFacts.createdAt })
    .from(schema.profileFacts)
    .where(eq(schema.profileFacts.userId, user.id))
    .orderBy(asc(schema.profileFacts.createdAt));
  const interview = await db
    .select({ topic: schema.interviewTurns.topic, question: schema.interviewTurns.question, answer: schema.interviewTurns.answer, outcome: schema.interviewTurns.outcome, createdAt: schema.interviewTurns.createdAt })
    .from(schema.interviewTurns)
    .where(eq(schema.interviewTurns.userId, user.id))
    .orderBy(asc(schema.interviewTurns.createdAt));
  const applications = await db
    .select({ id: schema.applications.id, opportunityId: schema.applications.opportunityId, status: schema.applications.status, createdAt: schema.applications.createdAt, submittedAt: schema.applications.submittedAt })
    .from(schema.applications)
    .where(eq(schema.applications.userId, user.id))
    .orderBy(asc(schema.applications.createdAt));
  const data = {
    exportedAt: new Date().toISOString(),
    user: u,
    settings,
    profile,
    materials,
    finds,
    searches,
    events,
    facts,
    interview,
    applications,
  };
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json",
      "content-disposition": 'attachment; filename="lookout-export.json"',
      "cache-control": "no-store",
    },
  });
});
