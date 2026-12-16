import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));

// Each posting URL answers with whatever the test put here: page text, or an error to throw.
const pages = new Map<string, string | Error>();
const fetchPage = vi.fn(async (url: string): Promise<{ url: string; html: string; redirects?: string[] }> => {
  const p = pages.get(url);
  if (p instanceof Error) throw p;
  return { url, html: `<p>${p ?? ""}</p>` };
});
vi.mock("@/lib/ai/fetchPage", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/fetchPage")>()), fetchPage: (u: string) => fetchPage(u) }));

const { FetchError } = await import("@/lib/ai/fetchPage");
const { closeGonePostings } = await import("./linkCheck");

const T0 = new Date("2026-11-01T12:00:00Z");
const hoursLater = (h: number) => new Date(T0.getTime() + h * 3600_000);
let userId = "";
let searchId = "";

async function addFind(url: string, o: { stage?: string; notes?: string; attributes?: Record<string, unknown> } = {}) {
  const [opp] = await db
    .insert(schema.opportunities)
    .values({ company: "Acme", title: "Designer", sourceUrl: url, fingerprint: url, attributes: o.attributes ?? {} })
    .returning();
  await db.insert(schema.userOpportunities).values({ userId, searchId, opportunityId: opp.id, score: 80, stage: o.stage ?? "Not applied", notes: o.notes ?? "" });
  return opp.id;
}
const find = async (opportunityId: string) => {
  const [uo] = await db.select().from(schema.userOpportunities);
  const [o] = await db.select().from(schema.opportunities);
  expect(o.id).toBe(opportunityId);
  return { ...uo, linkCheck: o.attributes.linkCheck as { state: string; goneSince?: string } | undefined };
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  pages.clear();
  fetchPage.mockClear();
  await db.delete(schema.opportunities);
  await db.delete(schema.users);
  const [u] = await db.insert(schema.users).values({ email: "a@example.com" }).returning();
  const [s] = await db.insert(schema.searches).values({ userId: u.id, name: "Job search" }).returning();
  userId = u.id;
  searchId = s.id;
});

describe("closeGonePostings", () => {
  it("records the first gone result but closes nothing", async () => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", "This job is no longer available.");
    expect(await closeGonePostings(userId, T0)).toBe(0);
    const f = await find(id);
    expect(f.stage).toBe("Not applied");
    expect(f.archived).toBe(false);
    expect(f.linkCheck).toMatchObject({ state: "gone", goneSince: T0.toISOString() });
  });

  it("closes and archives once it's still gone 20 hours later, keeping their notes", async () => {
    const id = await addFind("https://jobs.test/1", { notes: "Ask Sam about this.\n" });
    pages.set("https://jobs.test/1", "This job is no longer available.");
    await closeGonePostings(userId, T0);
    expect(await closeGonePostings(userId, hoursLater(19))).toBe(0);
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(1);
    const f = await find(id);
    expect(f.stage).toBe("Closed");
    expect(f.archived).toBe(true);
    expect(f.closedFrom).toBe("Not applied"); // the stage before closing, for a repost (#922)
    expect(f.notes).toBe("Ask Sam about this.\n\nClosed: the posting was gone (page says it's closed) as of 2026-11-01. Lookout archived it.");
    expect(f.linkCheck?.goneSince).toBe(T0.toISOString());
  });

  // job-boards.greenhouse.io/airbnb/jobs/1 -> /airbnb?error=true -> careers.airbnb.com/positions/ (#1925).
  it("closes a Greenhouse job whose redirect passes ?error=true on its way to the company's careers page (#1925)", async () => {
    const url = "https://job-boards.greenhouse.io/airbnb/jobs/4001234005";
    const id = await addFind(url);
    const careers = "https://careers.airbnb.com/positions/";
    const landed = { url: careers, html: "<h1>Open positions</h1><p>Engineering, Design, Product</p>", redirects: ["https://job-boards.greenhouse.io/airbnb?error=true", careers] };
    fetchPage.mockImplementationOnce(async () => landed).mockImplementationOnce(async () => landed);
    await closeGonePostings(userId, T0);
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(1);
    const f = await find(id);
    expect(f.stage).toBe("Closed");
    expect(f.linkCheck).toMatchObject({ state: "gone", reason: "the job board says it's closed" });
  });

  // LinkedIn's guest page: the closed banner sits in the top card, above the description box pageToText reads (#2460).
  describe("a LinkedIn job's top card (#2460)", () => {
    const url = "https://www.linkedin.com/jobs/view/4012345678/";
    const desc = "<p>" + "We are looking for a Senior Product Designer to lead design for our payments platform. ".repeat(6) + "</p>";
    const page = (banner: string) => `<html><head><title>Acme hiring Senior Product Designer | LinkedIn</title></head><body>
      <section class="top-card-layout"><h1 class="top-card-layout__title">Senior Product Designer</h1>${banner}</section>
      <div class="description__text"><section class="show-more-less-html">
      <div class="show-more-less-html__markup show-more-less-html__markup--clamp-after-5">${desc}</div></section></div></body></html>`;
    const land = (html: string) => fetchPage.mockImplementation(async () => ({ url, html }));
    afterEach(() => fetchPage.mockReset());

    it("reads 'No longer accepting applications' as gone", async () => {
      const id = await addFind(url);
      land(page('<figure class="closed-job"><figcaption class="closed-job__flavor--closed">No longer accepting applications</figcaption></figure>'));
      await closeGonePostings(userId, T0);
      expect((await find(id)).linkCheck).toMatchObject({ state: "gone", reason: "page says it's closed" });
    });

    it("leaves a live job open, and a hidden banner too", async () => {
      const id = await addFind(url);
      land(page('<figure class="closed-job" style="display:none"><figcaption>No longer accepting applications</figcaption></figure><button>Apply</button>'));
      await closeGonePostings(userId, T0);
      expect((await find(id)).linkCheck).toMatchObject({ state: "open" });
    });
  });

  // breezy-hr.breezy.hr/p/<id> -> breezy-hr.breezy.hr/ (#1928).
  it("closes a job the board sends up to its list of jobs (#1928)", async () => {
    const url = "https://breezy-hr.breezy.hr/p/0123456789ab-product-designer";
    const id = await addFind(url);
    const landed = { url: "https://breezy-hr.breezy.hr/", html: "<h1>Open positions</h1><p>Engineering, Design, Product</p>", redirects: ["https://breezy-hr.breezy.hr/"] };
    fetchPage.mockImplementationOnce(async () => landed).mockImplementationOnce(async () => landed);
    await closeGonePostings(userId, T0);
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(1);
    const f = await find(id);
    expect(f.stage).toBe("Closed");
    expect(f.linkCheck).toMatchObject({ state: "gone", reason: "the job board sent it to its list of jobs" });
  });

  it("dates the closed note in the app's zone, not UTC (#1223)", async () => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", "This job is no longer available.");
    const evening = new Date("2026-11-13T01:30:00Z"); // 8:30pm Nov 12 in New York (the default APP_TZ)
    await closeGonePostings(userId, evening);
    expect(await closeGonePostings(userId, new Date(evening.getTime() + 20 * 3600_000))).toBe(1);
    expect((await find(id)).notes).toBe("Closed: the posting was gone (page says it's closed) as of 2026-11-12. Lookout archived it.");
  });

  it.each([
    '<div class="closed-banner" style="display:none">This job is no longer accepting applications.</div><h1>Designer</h1>',
    "<div hidden><p>This position has been filled.</p></div><h1>Designer</h1>",
    '<template x-if="job.closed"><p>Sorry, this job is no longer available.</p></template><h1>Designer</h1>',
    '<!-- <div class="alert"><p>This position has been filled.</p></div> --><h1>Designer</h1>',
  ])("keeps a live job open when its closed text is hidden from the reader: %s (#1733)", async (html) => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", html);
    await closeGonePostings(userId, T0);
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(0);
    const f = await find(id);
    expect(f.stage).toBe("Not applied");
    expect(f.linkCheck?.state).toBe("open");
  });

  it("still closes a job whose closed text is shown, next to a hidden element (#1733)", async () => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", '<div style="display:none">Apply now</div><p>This position has been filled.</p>');
    await closeGonePostings(userId, T0);
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(1);
    expect((await find(id)).stage).toBe("Closed");
  });

  it("cancels a queued application for a posting it closes, and leaves one further along (#827)", async () => {
    const queued = await addFind("https://jobs.test/1", { stage: "Auto-applying" });
    const drafted = await addFind("https://jobs.test/2", { stage: "Auto-applying" });
    await db.insert(schema.applications).values([
      { userId, opportunityId: queued, queuedBy: "auto", status: "queued" },
      { userId, opportunityId: drafted, queuedBy: "auto", status: "needs_review" },
    ] as (typeof schema.applications.$inferInsert)[]);
    pages.set("https://jobs.test/1", "This job is no longer available.");
    pages.set("https://jobs.test/2", "This job is no longer available.");
    await closeGonePostings(userId, T0);
    expect((await db.select().from(schema.applications)).map((a) => a.status).sort()).toEqual(["needs_review", "queued"]);
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(2);
    const status = Object.fromEntries((await db.select().from(schema.applications)).map((a) => [a.opportunityId, a.status]));
    expect(status).toEqual({ [queued]: "canceled", [drafted]: "needs_review" });
    // Marked as the link check's cancel, with the day it was first seen gone, so a repost starts it again (#2098).
    const reports = Object.fromEntries((await db.select().from(schema.applications)).map((a) => [a.opportunityId, a.report]));
    expect(reports[queued]).toEqual({ canceledGone: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(reports[drafted]).toEqual({});
  });

  it("keeps a note they typed while the run was checking links (#656)", async () => {
    const id = await addFind("https://jobs.test/1", { notes: "Old note" });
    pages.set("https://jobs.test/1", "This job is no longer available.");
    await closeGonePostings(userId, T0);
    fetchPage.mockImplementationOnce(async (url: string) => {
      await db.update(schema.userOpportunities).set({ notes: "Typed mid-run" });
      return { url, html: "<p>This job is no longer available.</p>" };
    });
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(1);
    expect((await find(id)).notes).toBe("Typed mid-run\n\nClosed: the posting was gone (page says it's closed) as of 2026-11-01. Lookout archived it.");
  });

  it("checks a posting on two searches once and keeps each search's note (#656)", async () => {
    const id = await addFind("https://jobs.test/1", { notes: "From search one" });
    const [s2] = await db.insert(schema.searches).values({ userId, name: "Second search" }).returning();
    await db.insert(schema.userOpportunities).values({ userId, searchId: s2.id, opportunityId: id, score: 80, notes: "" });
    pages.set("https://jobs.test/1", "This job is no longer available.");
    await closeGonePostings(userId, T0);
    expect(fetchPage).toHaveBeenCalledOnce();
    expect(await closeGonePostings(userId, hoursLater(20))).toBe(1);
    const line = "Closed: the posting was gone (page says it's closed) as of 2026-11-01. Lookout archived it.";
    const notes = (await db.select().from(schema.userOpportunities)).map((r) => [r.searchId === searchId ? 1 : 2, r.notes, r.stage]).sort();
    expect(notes).toEqual([
      [1, `From search one\n\n${line}`, "Closed"],
      [2, line, "Closed"],
    ]);
  });

  it("keeps goneSince through an unknown result and clears it when the posting is up", async () => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", "Page not found");
    await closeGonePostings(userId, T0);
    pages.set("https://jobs.test/1", "Down for maintenance");
    await closeGonePostings(userId, hoursLater(1));
    expect((await find(id)).linkCheck).toMatchObject({ state: "unknown", goneSince: T0.toISOString() });
    pages.set("https://jobs.test/1", "Senior Designer. Apply now.");
    await closeGonePostings(userId, hoursLater(2));
    const lc = (await find(id)).linkCheck;
    expect(lc?.state).toBe("open");
    expect(lc?.goneSince).toBeUndefined();
  });

  it("never checks finds they are pursuing", async () => {
    for (const stage of ["Applied", "Interview", "Offer"]) {
      await db.delete(schema.opportunities);
      const id = await addFind("https://jobs.test/1", { stage, attributes: { linkCheck: { checkedAt: T0.toISOString(), state: "gone", reason: "x", goneSince: T0.toISOString() } } });
      pages.set("https://jobs.test/1", "This job is no longer available.");
      expect(await closeGonePostings(userId, hoursLater(48))).toBe(0);
      expect((await find(id)).stage).toBe(stage);
    }
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("never checks or counts finds they passed on (#614)", async () => {
    const id = await addFind("https://jobs.test/1", { stage: "Nope", attributes: { linkCheck: { checkedAt: T0.toISOString(), state: "gone", reason: "x", goneSince: T0.toISOString() } } });
    pages.set("https://jobs.test/1", "This job is no longer available.");
    expect(await closeGonePostings(userId, hoursLater(48))).toBe(0);
    const f = await find(id);
    expect(f.stage).toBe("Nope");
    expect(f.archived).toBe(false);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("sees closed wording on a page that keeps its JobPosting data (#1026)", async () => {
    const id = await addFind("https://jobs.test/1");
    const ld = JSON.stringify({ "@type": "JobPosting", title: "Designer", description: "You will own end-to-end design for core flows. ".repeat(60) });
    pages.set("https://jobs.test/1", `</p><script type="application/ld+json">${ld}</script><p>This job is no longer available.`);
    await closeGonePostings(userId, T0);
    expect((await find(id)).linkCheck).toMatchObject({ state: "gone", goneSince: T0.toISOString() });
  });

  it("leaves a repost another run saved during the check alone (#1034)", async () => {
    const goneSince = hoursLater(-30).toISOString();
    const id = await addFind("https://jobs.test/old", { attributes: { linkCheck: { checkedAt: goneSince, state: "gone", reason: "page answered 404", goneSince }, team: "Design" } });
    fetchPage.mockImplementationOnce(async (url: string) => {
      // Another person's run saves the repost while this one is reading the old link.
      await db.update(schema.opportunities).set({ sourceUrl: "https://jobs.test/new", attributes: { team: "Design", seen: 2 } }).where(eq(schema.opportunities.id, id));
      throw new FetchError(`The page answered 404 (${url})`);
    });
    expect(await closeGonePostings(userId, T0)).toBe(0);
    const f = await find(id);
    expect(f.stage).toBe("Not applied");
    expect(f.archived).toBe(false);
    const [o] = await db.select().from(schema.opportunities);
    expect(o.sourceUrl).toBe("https://jobs.test/new");
    expect(o.attributes).toEqual({ team: "Design", seen: 2 });
  });

  it("writes only the link check, keeping attributes another run changed (#1034)", async () => {
    const id = await addFind("https://jobs.test/1", { attributes: { team: "Design" } });
    fetchPage.mockImplementationOnce(async (url: string) => {
      await db.update(schema.opportunities).set({ attributes: { team: "Design", seen: 2 } }).where(eq(schema.opportunities.id, id));
      return { url, html: "<p>Apply now</p>" };
    });
    await closeGonePostings(userId, T0);
    const [o] = await db.select().from(schema.opportunities);
    expect(o.attributes).toMatchObject({ team: "Design", seen: 2, linkCheck: { state: "open" } });
  });

  it("counts a 404 as gone without retrying", async () => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", new FetchError("The page answered 404"));
    await closeGonePostings(userId, T0);
    expect((await find(id)).linkCheck).toMatchObject({ state: "gone", goneSince: T0.toISOString() });
    expect(fetchPage).toHaveBeenCalledOnce();
  });

  it("retries an unreachable page, then counts it as unknown", async () => {
    const id = await addFind("https://jobs.test/1");
    pages.set("https://jobs.test/1", new Error("ECONNRESET"));
    await closeGonePostings(userId, T0);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    const lc = (await find(id)).linkCheck;
    expect(lc?.state).toBe("unknown");
    expect(lc?.goneSince).toBeUndefined();
  }, 10_000);
  describe("company pages that embed an ATS (#678)", () => {
    const GH = "https://boards-api.greenhouse.io/v1/boards/acme";
    const PAGE = "https://acme.test/careers?gh_jid=123";
    const gone404 = () => new FetchError("The page answered 404");

    it("reads a Greenhouse embed as gone when its board no longer has the job", async () => {
      const id = await addFind(PAGE);
      pages.set(PAGE, "Careers at Acme <script src=https://boards.greenhouse.io/embed/job_board/js?for=acme></script>");
      pages.set(`${GH}/jobs/123`, gone404());
      await closeGonePostings(userId, T0);
      expect((await find(id)).linkCheck).toMatchObject({ state: "gone", reason: "Greenhouse no longer lists the job" });
    });

    it("keeps a Greenhouse embed open while the board still has the job", async () => {
      const id = await addFind(PAGE);
      pages.set(PAGE, "Careers at Acme");
      await closeGonePostings(userId, T0);
      expect((await find(id)).linkCheck?.state).toBe("open");
      expect(fetchPage).toHaveBeenCalledWith(`${GH}/jobs/123`);
    });

    it("never closes on a guessed board that doesn't exist", async () => {
      const id = await addFind(PAGE);
      pages.set(PAGE, "Careers at Acme");
      pages.set(GH, gone404());
      pages.set(`${GH}/jobs/123`, gone404());
      await closeGonePostings(userId, T0);
      expect((await find(id)).linkCheck?.state).toBe("open");
      expect(fetchPage).not.toHaveBeenCalledWith(`${GH}/jobs/123`);
    });

    it("never closes on a guessed board that exists but lacks the job, and tries the next guess (#1046)", async () => {
      const url = "https://acme-corp.test/careers?gh_jid=123";
      const id = await addFind(url);
      pages.set(url, "Careers at Acme");
      // A board named "acme-corp" exists but is another company's; the real one is "acmecorp".
      pages.set("https://boards-api.greenhouse.io/v1/boards/acme-corp/jobs/123", gone404());
      await closeGonePostings(userId, T0);
      await closeGonePostings(userId, new Date(T0.getTime() + 2 * 86_400_000));
      expect((await find(id)).linkCheck?.state).toBe("open");
      expect(fetchPage).toHaveBeenCalledWith("https://boards-api.greenhouse.io/v1/boards/acmecorp/jobs/123");
    });

    it("never closes on a guessed Ashby org that lacks the job (#1046)", async () => {
      const jid = "0b5c9f3e-1111-4222-8333-444455556666";
      const url = `https://acme.test/careers?ashby_jid=${jid}`;
      const id = await addFind(url);
      pages.set(url, "Careers at Acme");
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: { jobPosting: null } }), { headers: { "content-type": "application/json" } })));
      try {
        await closeGonePostings(userId, T0);
      } finally {
        vi.unstubAllGlobals();
      }
      expect((await find(id)).linkCheck?.state).toBe("open");
    });

    it("reads an Ashby embed as gone when the org no longer has the job", async () => {
      const jid = "0b5c9f3e-1111-4222-8333-444455556666";
      const url = `https://acme.test/careers?ashby_jid=${jid}`;
      const id = await addFind(url);
      pages.set(url, `Careers at Acme <iframe src="https://jobs.ashbyhq.com/acme/embed"></iframe>`);
      const post = vi.fn(async () => new Response(JSON.stringify({ data: { jobPosting: null } }), { headers: { "content-type": "application/json" } }));
      vi.stubGlobal("fetch", post);
      try {
        await closeGonePostings(userId, T0);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(fetchPage).toHaveBeenCalledWith("https://api.ashbyhq.com/posting-api/job-board/acme");
      expect(JSON.parse((post.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).variables).toEqual({ organizationHostedJobsPageName: "acme", jobPostingId: jid });
      expect((await find(id)).linkCheck).toMatchObject({ state: "gone", reason: "Ashby no longer lists the job" });
    });
  });
});
