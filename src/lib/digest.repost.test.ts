import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import type { Mail } from "@/lib/email";

const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
const sendMail = vi.fn<(m: Mail) => Promise<void>>(async () => {});
vi.mock("@/lib/email", async (orig) => ({ ...(await orig<typeof import("@/lib/email")>()), sendMail }));
const { sendDigest } = await import("./digest");
const { loadContext, save } = await import("./agent/discover");

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
  vi.stubEnv("APP_URL", "https://lookout.example.com");
  vi.stubEnv("APP_SECRET", "s".repeat(32));
  vi.stubEnv("APP_SECRET_PREVIOUS", "");
});
afterAll(async () => {
  await pg.close();
});

const find = (url: string) => ({
  index: 0, url, is_open_job_posting: true, company: "Acme", title: "Director of Design", location: "New York, NY (hybrid)",
  work_mode: "Hybrid" as const, comp_min: 200000, comp_max: 250000, posted_at: "2026-11-01", description: "Lead.", score: 5,
  reasons_match: ["x"], reasons_gap: [], location_fit: true, dealbreaker: false,
});

it("a repost brought back by a search is in the finds email when another search of theirs also had the closed find (#2101)", async () => {
  const [u] = await db.insert(schema.users).values({ email: "me@example.com" }).returning();
  await db.insert(schema.settings).values({ userId: u.id, digest: true });
  const [a] = await db.insert(schema.searches).values({ userId: u.id, name: "Design", answers: {} }).returning();
  const [b] = await db.insert(schema.searches).values({ userId: u.id, name: "Product", answers: {} }).returning();
  const ctx = async (sid: string) => ({ ...(await loadContext(sid)), searchProfile: null });

  // Both searches found the job two weeks ago.
  await save(await ctx(a.id), [find("https://jobs.example.com/acme/123")], "agent");
  await save(await ctx(b.id), [find("https://jobs.example.com/acme/123")], "agent");
  await db.update(schema.userOpportunities).set({ addedAt: new Date(Date.now() - 14 * 864e5) });
  // The link check closed it on both boards (closeGonePostings closes every row of the user's for that posting).
  await db.update(schema.opportunities).set({ attributes: { linkCheck: { checkedAt: "2026-11-20T00:00:00.000Z", state: "gone", reason: "404", goneSince: "2026-11-19T00:00:00.000Z" } } });
  await db.update(schema.userOpportunities).set({ stage: "Closed", archived: true, closedFrom: "Not applied" });

  // This morning search A finds the repost and brings it back as new (#922, #1363).
  const r = await save(await ctx(a.id), [find("https://jobs.example.com/acme/456")], "agent");
  expect(r.added).toBe(1);
  await sendDigest(u.id);
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(sendMail.mock.calls[0][0].subject).toBe("Lookout: 1 new find");
});
