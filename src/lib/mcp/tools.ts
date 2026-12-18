import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { HttpError } from "@/lib/api";
import { stripHtml } from "@/lib/ai/entities";
import { kick } from "@/lib/application/run";
import { listApplications, queueApplication } from "@/lib/apply";
import { addFindByUrl, searchNow, updateFind } from "@/lib/boardActions";
import { BRAND } from "@/lib/brand";
import { db, schema } from "@/lib/db";
import { kindOf, parseMoney } from "@/lib/kinds";
import { getActiveSearch, listSearches } from "@/lib/searches";
import { getFinds, getLatestRun } from "@/lib/state";
import type { Find } from "@/lib/types";
import type { McpCtx, McpTool } from "./protocol";

/**
 * What an assistant can do with someone's board over MCP (#2351). Reading, triage, adding a link, running the search
 * and starting a draft. Approving drafts, sending applications and deleting anything stay in the app, with the person.
 */

const id = z.string().uuid();
const searchIdArg = id.optional().describe("Which search's board. Leave out for the active search.");

/** The person's search by id, or their active one. */
async function searchFor(userId: string, searchId?: string) {
  if (searchId) {
    const s = (await listSearches(userId)).find((x) => x.id === searchId);
    if (!s) throw new HttpError(404, "No search with that id on this account.");
    return s;
  }
  const s = await getActiveSearch(userId);
  if (!s) throw new HttpError(409, `This account has no search yet. Set one up in ${BRAND.name} first.`);
  return s;
}

/** The board the person sees: finds under their pay floor are left off, as on the board (#1963). */
async function boardFinds(userId: string, searchId?: string) {
  const search = await searchFor(userId, searchId);
  return { search, finds: await getFinds(userId, search.id, parseMoney(search.answers?.floor)) };
}

/** A find as a list row: enough to pick one, without the long reasons. */
const row = (f: Find) => ({
  id: f.id,
  company: f.company,
  role: f.role,
  location: f.location,
  score: f.score,
  stage: f.stage,
  pinned: f.pinned,
  archived: f.archived,
  seen: f.seen,
  comp: f.comp ? { min: f.comp[0], max: f.comp[1], currency: f.currency } : null,
  postedAt: f.postedAt,
  addedAt: f.addedAt,
  url: f.url,
  application: f.application?.status ?? null,
});

const listSearchesTool: McpTool = {
  name: "list_searches",
  title: "List searches",
  description: `The person's ${BRAND.name} searches, which one is active, its stages, and how the latest run went. Start here.`,
  input: z.object({}),
  write: false,
  run: async (_a: Record<string, never>, ctx: McpCtx) => {
    const active = await getActiveSearch(ctx.userId);
    const searches = await listSearches(ctx.userId);
    const latest = active ? await getLatestRun(active.id) : null;
    return {
      searches: searches.map((s) => ({ id: s.id, name: s.name, kind: s.kind, active: s.id === active?.id, stages: kindOf(s.kind).stages })),
      latestRun: latest && { status: latest.status, trigger: latest.trigger, found: latest.found, added: latest.added, startedAt: latest.startedAt, finishedAt: latest.finishedAt, error: latest.error },
    };
  },
};

const ListFinds = z.object({
  searchId: searchIdArg,
  stage: z.string().max(40).optional().describe("Only finds in this stage, e.g. Not applied or Interview."),
  pinned: z.boolean().optional().describe("Only pinned finds."),
  unseen: z.boolean().optional().describe("Only finds the person hasn't opened or touched yet."),
  minScore: z.number().int().min(1).max(5).optional().describe("Only finds scored at least this (1 to 5)."),
  includeArchived: z.boolean().optional().describe("Include archived finds. Off by default, like the board."),
  limit: z.number().int().min(1).max(100).optional().describe("How many to return, newest first. Default 25."),
});

const listFindsTool: McpTool = {
  name: "list_finds",
  title: "List finds",
  description: "Finds on the board, newest first, with score (1 to 5), stage and whether the person has seen them. Use get_find for the reasons and the posting.",
  input: ListFinds,
  write: false,
  run: async (a: z.infer<typeof ListFinds>, ctx: McpCtx) => {
    const { search, finds } = await boardFinds(ctx.userId, a.searchId);
    const hits = finds.filter(
      (f) =>
        (a.includeArchived || !f.archived) &&
        (!a.stage || f.stage.toLowerCase() === a.stage.toLowerCase()) &&
        (a.pinned === undefined || f.pinned === a.pinned) &&
        (!a.unseen || !f.seen) &&
        (!a.minScore || f.score >= a.minScore),
    );
    const limit = a.limit ?? 25;
    return { search: { id: search.id, name: search.name }, total: hits.length, finds: hits.slice(0, limit).map(row) };
  },
};

const GetFind = z.object({ findId: id.describe("The find's id, from list_finds."), searchId: searchIdArg });

const getFindTool: McpTool = {
  name: "get_find",
  title: "Get a find",
  description: "One find in full: why it matches, the gaps, the person's notes, and the posting text.",
  input: GetFind,
  write: false,
  run: async (a: z.infer<typeof GetFind>, ctx: McpCtx) => {
    const { finds } = await boardFinds(ctx.userId, a.searchId);
    const f = finds.find((x) => x.id === a.findId);
    if (!f) throw new HttpError(404, "That find isn't on this board.");
    const [o] = await db.select({ description: schema.opportunities.description }).from(schema.opportunities).where(eq(schema.opportunities.id, f.id));
    return {
      ...row(f),
      reasonsMatch: f.reasonsMatch,
      reasonsGap: f.reasonsGap,
      notes: f.notes,
      notAFit: f.feedback,
      attributes: f.attributes,
      posting: stripHtml(o?.description ?? "").slice(0, 8000),
    };
  },
};

const Triage = z.object({
  findId: id.describe("The find's id, from list_finds."),
  searchId: searchIdArg,
  pinned: z.boolean().optional().describe("Pin or unpin."),
  archived: z.boolean().optional().describe("Archive, or bring back from the archive."),
  stage: z.string().trim().min(1).max(40).optional().describe("Move to one of the search's stages (see list_searches). Ended stages archive the find."),
  notes: z.string().max(20_000).optional().describe("Replace the find's notes. Read them with get_find first and keep what the person wrote."),
  notAFit: z.string().trim().max(80).nullable().optional().describe("Mark as not a fit with a short reason in the person's words, or null to clear it."),
});

const triageTool: McpTool = {
  name: "triage_find",
  title: "Triage a find",
  description: "Pin, archive, move to a stage, write notes or mark one find as not a fit. The same as doing it on the board.",
  input: Triage,
  write: true,
  annotations: { idempotentHint: true },
  run: async (a: z.infer<typeof Triage>, ctx: McpCtx) => {
    const { findId, notAFit, ...rest } = a;
    const changes = [rest.pinned, rest.archived, rest.stage, rest.notes, notAFit].some((v) => v !== undefined);
    if (!changes) {
      throw new HttpError(400, "Say what to change: pinned, archived, stage, notes or notAFit.");
    }
    await updateFind(ctx.userId, findId, { ...rest, ...(notAFit !== undefined ? { feedback: notAFit } : {}) });
    return { ok: true };
  },
};

const AddLink = z.object({ url: z.string().trim().url().max(1000).refine((u) => /^https?:\/\//i.test(u), "Use an http(s) link").describe("A job posting's link.") });

const addLinkTool: McpTool = {
  name: "add_find_by_url",
  title: "Add a job by link",
  description: `Read a job posting at a link, score it and add it to the active search's board. Runs in the background for a minute or two; list_searches shows the run. Up to 20 a day.`,
  input: AddLink,
  write: true,
  annotations: { openWorldHint: true },
  run: async (a: z.infer<typeof AddLink>, ctx: McpCtx) => {
    await addFindByUrl(ctx.userId, a.url);
    return { started: true, note: "It shows on the board when the run finishes." };
  },
};

const runSearchTool: McpTool = {
  name: "run_search",
  title: "Search now",
  description: "Run the active search right away instead of waiting for the schedule. Takes a few minutes; list_searches shows progress. Up to 3 a day, and it counts toward AI spend.",
  input: z.object({}),
  write: true,
  annotations: { openWorldHint: true },
  run: async (_a: Record<string, never>, ctx: McpCtx) => {
    await searchNow(ctx.userId);
    return { started: true };
  },
};

const listApplicationsTool: McpTool = {
  name: "list_applications",
  title: "List application drafts",
  description: `Applications ${BRAND.name} is drafting or has drafted, with status. The person reviews, approves and sends them in ${BRAND.name}.`,
  input: z.object({}),
  write: false,
  autoApply: true,
  run: async (_a: Record<string, never>, ctx: McpCtx) => ({
    applications: (await listApplications(ctx.userId)).map((x) => ({
      id: x.id,
      findId: x.findId,
      company: x.company,
      role: x.role,
      status: x.status,
      items: x.items,
      createdAt: x.createdAt,
      submittedAt: x.submittedAt,
      error: x.error,
    })),
  }),
};

const GetApplication = z.object({ applicationId: id.describe("The application's id, from list_applications.") });

const getApplicationTool: McpTool = {
  name: "get_application",
  title: "Get an application draft",
  description: "One application's questions and the latest draft answer to each, and whether the person has approved it. Read only: edits and approvals happen in the app.",
  input: GetApplication,
  write: false,
  autoApply: true,
  run: async (a: z.infer<typeof GetApplication>, ctx: McpCtx) => {
    const [app] = await db
      .select({ a: schema.applications, o: schema.opportunities })
      .from(schema.applications)
      .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.applications.opportunityId))
      .where(and(eq(schema.applications.id, a.applicationId), eq(schema.applications.userId, ctx.userId)));
    if (!app) throw new HttpError(404, "No application with that id on this account.");
    const items = await db.select().from(schema.applicationItems).where(eq(schema.applicationItems.applicationId, app.a.id)).orderBy(asc(schema.applicationItems.position));
    const versions = items.length
      ? await db.select().from(schema.itemVersions).where(inArray(schema.itemVersions.itemId, items.map((i) => i.id))).orderBy(desc(schema.itemVersions.version))
      : [];
    return {
      id: app.a.id,
      findId: app.o.id,
      company: app.o.company,
      role: app.o.title,
      status: app.a.status,
      items: items.map((i) => {
        const latest = versions.find((v) => v.itemId === i.id);
        return {
          kind: i.kind,
          prompt: i.prompt,
          required: i.required,
          approved: !!i.approvedVersionId,
          // Voluntary self-identification answers are never shared outside the app (#122).
          draft: i.kind === "eeo" ? null : (latest?.content ?? null),
          version: latest?.version ?? null,
        };
      }),
    };
  },
};

const DraftApplication = z.object({ findId: id.describe("The find to apply to, from list_finds.") });

const draftApplicationTool: McpTool = {
  name: "draft_application",
  title: "Start an application draft",
  description: `Start drafting an application for a find. ${BRAND.name} reads the form and drafts every answer in the background. Nothing is sent: the person reviews, approves and sends it in ${BRAND.name}.`,
  input: DraftApplication,
  write: true,
  autoApply: true,
  annotations: { idempotentHint: true },
  run: async (a: z.infer<typeof DraftApplication>, ctx: McpCtx) => {
    const app = await queueApplication(ctx.userId, a.findId, "user");
    if (!app) throw new HttpError(404, "That find isn't on this board.");
    if (app.status === "queued") kick(app.id);
    return { id: app.id, status: app.status, note: `The person reviews and sends it in ${BRAND.name}.` };
  },
};

export const MCP_TOOLS: McpTool[] = [
  listSearchesTool,
  listFindsTool,
  getFindTool,
  triageTool,
  addLinkTool,
  runSearchTool,
  listApplicationsTool,
  getApplicationTool,
  draftApplicationTool,
];
