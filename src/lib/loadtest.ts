import "server-only";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { acceptedNow } from "@/lib/legal";
import { AiConfigError } from "@/lib/ai/llm";
import { BudgetError } from "@/lib/ai/runs";
import { SearchConfigError } from "@/lib/ai/search";
import { discover, isRunning } from "@/lib/agent/discover";
import { hashProfileInputs, loadRawInputs } from "@/lib/agent/searchProfile";
import { sendDigest } from "@/lib/digest";
import { recordError } from "@/lib/errorLog";

/**
 * The staging load test (#989): N made-up accounts with different profiles, whose daily
 * searches run in one pass, the way the scheduler runs a whole morning of them. Nothing
 * here runs on its own; /api/agent/loadtest drives it with the staging-only agent token
 * (unset on prod, where the route is a 404, like /api/agent/errors #486). No real people,
 * employers or emails: the domain is RFC 2606 reserved, and the finds email is off, so the
 * test never sends mail.
 */

export const LOADTEST_DOMAIN = "loadtest.invalid";
export const LOADTEST_COUNT = 50;
type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const loadtestEmail = (i: number) => `loadtest${String(i + 1).padStart(2, "0")}@${LOADTEST_DOMAIN}`;
// Match only @loadtest.invalid, never an address that merely ends in the domain's letters.
const emailMatch = () => sql`lower(${schema.users.email}) like ${"%@" + LOADTEST_DOMAIN}`;

// --- made-up people ---------------------------------------------------------------

const FIRST = ["Avery", "Blair", "Casey", "Drew", "Ellis", "Fran", "Gale", "Harper", "Indy", "Jules", "Kit", "Lennon", "Morgan", "Noel", "Oakley", "Pace", "Quinn", "Reese", "Sage", "Tatum"];
const LAST = ["Adler", "Bishop", "Calloway", "Draper", "Ellery", "Fenn", "Grady", "Hollis", "Ives", "Jasper", "Keller", "Larkin", "Mercer", "Norling", "Okafor", "Pryor", "Quimby", "Rafferty", "Sterling", "Thayer"];
const CITIES = ["New York City", "Austin", "Chicago", "Seattle", "Denver", "Boston", "Los Angeles", "Atlanta", "Phoenix", "Philadelphia"];

/** Ten role families, so the queries spread across different jobs, cities and boards. Fictional employers only. */
const FAMILIES = [
  {
    role: "events lead", titles: ["Director of Events", "Head of Private Events", "Events Director"], seniority: "Director",
    industry: ["Hospitality", "Museums and cultural venues", "Hotels"],
    strengths: ["Event production", "Client relationships", "Budget ownership", "Team leadership"],
    proof: ["Grew private event revenue 38% in two years", "Ran 300+ events a year with a team of 9"],
    employers: ["Harborline Venues", "The Meridian Loft"], terms: ["director of events", "private events", "venue programs"],
  },
  {
    role: "product designer", titles: ["Senior Product Designer", "Product Design Lead", "Staff Product Designer"], seniority: "Senior to Staff",
    industry: ["B2B software", "Fintech", "Consumer apps"],
    strengths: ["End-to-end design", "Design systems", "User research", "Prototyping"],
    proof: ["Redesigned onboarding and lifted activation 22%", "Built the design system three product teams use"],
    employers: ["Northbeam Labs", "Fernpath Software"], terms: ["product designer", "design systems", "ux designer"],
  },
  {
    role: "data analyst", titles: ["Senior Data Analyst", "Analytics Manager", "Business Intelligence Lead"], seniority: "Senior to Manager",
    industry: ["E-commerce", "Insurance", "SaaS"],
    strengths: ["SQL and dbt", "Dashboards", "Experiment analysis", "Stakeholder communication"],
    proof: ["Cut weekly reporting from days to an hour with dbt models", "Found a pricing bug worth 4% of revenue"],
    employers: ["Brightcart Retail", "Kestrel Insurance Group"], terms: ["data analyst", "analytics manager", "business intelligence"],
  },
  {
    role: "frontend engineer", titles: ["Senior Frontend Engineer", "Full Stack Engineer", "Frontend Engineer II"], seniority: "Senior",
    industry: ["SaaS", "Developer tools", "Media"],
    strengths: ["TypeScript", "React", "Accessibility", "Performance tuning"],
    proof: ["Cut the app's largest page load from 4s to 1.2s", "Led the migration off a legacy framework"],
    employers: ["Loopwire", "Palegreen Press"], terms: ["frontend engineer", "full stack engineer", "react developer"],
  },
  {
    role: "marketing manager", titles: ["Marketing Manager", "Growth Marketing Lead", "Demand Generation Manager"], seniority: "Manager",
    industry: ["B2B software", "Professional services", "Healthcare"],
    strengths: ["Paid acquisition", "Lifecycle email", "Content strategy", "Marketing analytics"],
    proof: ["Scaled qualified pipeline 3x in 18 months", "Ran webinars that filled the top of funnel"],
    employers: ["Stonebridge Analytics", "Aster Health Partners"], terms: ["marketing manager", "demand generation", "growth marketing"],
  },
  {
    role: "account executive", titles: ["Account Executive", "Enterprise Account Executive", "Sales Manager"], seniority: "Senior to Manager",
    industry: ["SaaS", "Logistics", "Manufacturing"],
    strengths: ["Full-cycle SaaS sales", "Enterprise negotiations", "Pipeline management", "Discovery calls"],
    proof: ["Hit 120% of quota four quarters running", "Closed the company's largest deal of the year"],
    employers: ["Corvid Systems", "Bluepine Freight"], terms: ["account executive", "enterprise sales", "saas sales"],
  },
  {
    role: "operations manager", titles: ["Operations Manager", "Director of Operations", "Program Manager"], seniority: "Manager to Director",
    industry: ["Manufacturing", "Logistics", "Facilities"],
    strengths: ["Process design", "Vendor management", "Team scheduling", "Cost reduction"],
    proof: ["Cut fulfillment costs 12% with a redesigned pick path", "Opened two new sites on schedule"],
    employers: ["Trellis Works", "Grandwood Facilities"], terms: ["operations manager", "program manager", "director of operations"],
  },
  {
    role: "financial analyst", titles: ["Financial Analyst", "Senior Financial Analyst", "Finance Manager"], seniority: "Senior to Manager",
    industry: ["Banking", "Real estate", "Retail"],
    strengths: ["Financial modeling", "Forecasting", "Variance analysis", "Board reporting"],
    proof: ["Built the forecast model the CFO still uses", "Found $2.1M in unbudgeted spend"],
    employers: ["Ferryline Capital", "Oakmoor Properties"], terms: ["financial analyst", "finance manager", "fp&a"],
  },
  {
    role: "customer success manager", titles: ["Customer Success Manager", "Support Team Lead", "Implementation Manager"], seniority: "Senior to Lead",
    industry: ["SaaS", "Edtech", "Healthcare IT"],
    strengths: ["Onboarding", "Renewals", "Escalation handling", "Cross-functional work"],
    proof: ["Held renewal rate at 94% across 60 accounts", "Wrote the onboarding playbook the team uses"],
    employers: ["Teachmore", "Vitalrow Health IT"], terms: ["customer success manager", "implementation manager", "support lead"],
  },
  {
    role: "HR partner", titles: ["HR Business Partner", "People Operations Manager", "Talent Lead"], seniority: "Senior to Manager",
    industry: ["Tech", "Retail", "Professional services"],
    strengths: ["Employee relations", "HR programs", "Recruiting", "Compliance"],
    proof: ["Ran a performance cycle for a 400-person company", "Cut time to hire from 48 to 31 days"],
    employers: ["Halloway Group", "Rippletide Retail"], terms: ["hr business partner", "people operations", "talent lead"],
  },
];

const MODES = [["Hybrid", "On-site"], ["Remote"], ["Hybrid", "Remote"]] as const;
// The scheduler's run-day keys ("Sun" to "Sat"); spread over the accounts for variety. The harness
// never gets past each account's first search, so they only matter to how Settings reads.
const DAY_KEYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const AVOID = ["No relocation", "No more than 20% travel", "No early-stage startups", "No agencies", "No contract roles", "No commission-heavy pay", "No nights and weekends"];
const STEPS = ["leading a bigger team", "owning the strategy end to end", "a real jump in pay", "a broader scope", "a stronger brand"];

/** One made-up person. Deterministic: the same index always builds the same profile. */
export function persona(i: number) {
  const f = FAMILIES[i % FAMILIES.length];
  const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
  const city = CITIES[(i * 3) % CITIES.length];
  const years = 6 + (i % 12);
  const floor = 95_000 + (i % 8) * 15_000;
  const target = floor + 35_000 + (i % 5) * 10_000;
  const modes = [...MODES[i % MODES.length]];
  const area = modes.includes("Remote") ? `${city}, or remote` : `${city} and nearby`;
  const avoid = [AVOID[i % AVOID.length], AVOID[(i + 2) % AVOID.length]];
  return {
    name,
    email: loadtestEmail(i),
    answers: {
      q1: `${f.titles[0]} at a larger company, ${STEPS[i % STEPS.length]}`,
      floor: String(floor),
      target: String(target),
      modes,
      area,
      q4: f.proof[i % f.proof.length],
      q5: avoid.join(". "),
    },
    searchProfile: {
      summary: `${f.role.charAt(0).toUpperCase() + f.role.slice(1)} with ${years} years in ${f.industry[i % f.industry.length].toLowerCase()}, ready for ${f.titles[0]}.`,
      targetTitles: f.titles,
      seniority: f.seniority,
      industries: f.industry,
      strengths: f.strengths,
      proof: f.proof,
      where: `${modes.join(" or ")} in ${area}`,
      pay: `Floor $${floor.toLocaleString("en-US")} base; would jump for $${target.toLocaleString("en-US")}`,
      avoid,
      searchTerms: f.terms,
    },
    resume: [
      name,
      city,
      "",
      "Summary",
      `${f.role.charAt(0).toUpperCase() + f.role.slice(1)} with ${years} years across ${f.industry[i % f.industry.length].toLowerCase()}. ${f.strengths.slice(0, 3).join(", ")}.`,
      "",
      "Experience",
      `${f.titles[i % f.titles.length]} - ${f.employers[i % f.employers.length]} (2020-present)`,
      `- ${f.proof[i % f.proof.length]}`,
      `- ${f.proof[(i + 1) % f.proof.length]}`,
      `- Grew a team from ${2 + (i % 5)} to ${6 + (i % 9)} people`,
      "",
      `${f.titles[(i + 1) % f.titles.length]} - ${f.employers[(i + 1) % f.employers.length]} (2015-2020)`,
      `- Ran programs for clients in ${f.industry[(i + 1) % f.industry.length].toLowerCase()}`,
      `- Owned a budget of $${1 + (i % 4)}.${i % 10}M`,
    ].join("\n"),
    freq: (i % 5 === 0 ? "Daily" : i % 2 === 0 ? "Weekly" : "Twice a week") as "Daily" | "Weekly" | "Twice a week",
    runDay: DAY_KEYS[i % DAY_KEYS.length],
    runDays: [DAY_KEYS[i % DAY_KEYS.length], DAY_KEYS[(i + 3) % DAY_KEYS.length]],
  };
}

// --- seed -------------------------------------------------------------------------

/** Wipe any earlier load-test accounts and seed `count` fresh ones, ready for their first scheduled search. */
export async function seedLoadTest(d: Db = db, { count = LOADTEST_COUNT, at = new Date() } = {}) {
  await d.delete(schema.users).where(emailMatch());
  const searchIds: string[] = [];
  for (let i = 0; i < count; i++) {
    const p = persona(i);
    searchIds.push(
      await d.transaction(async (tx) => {
        const [user] = await tx
          .insert(schema.users)
          .values({ email: p.email, name: p.name, createdAt: at, onboardedAt: at, ...acceptedNow() })
          .returning({ id: schema.users.id });
        const [search] = await tx
          .insert(schema.searches)
          .values({ userId: user.id, name: "Job search", answers: p.answers, searchProfile: p.searchProfile, savedAt: at, searchProfileAt: at })
          .returning({ id: schema.searches.id });
        await tx.insert(schema.settings).values({
          userId: user.id,
          activeSearchId: search.id,
          freq: p.freq,
          runDay: p.runDay,
          runDays: p.runDays,
          // The finds email is off: made-up addresses would only bounce (#989).
          digest: false,
        });
        await tx.insert(schema.profiles).values({ userId: user.id });
        await tx.insert(schema.materials).values({
          userId: user.id,
          kind: "resume",
          fileName: `${p.name} resume.pdf`,
          mime: "application/pdf",
          status: "done",
          scannedAt: at,
          extracted: { text: p.resume, summary: `${p.name}. ${p.searchProfile.summary}` },
        });
        return search.id;
      }),
    );
  }
  // Store each profile's input hash, the way a real build does, so a first search never pays
  // to rebuild a profile that was never stale.
  for (const searchId of searchIds) {
    const raw = await loadRawInputs(searchId);
    await d.update(schema.searches).set({ searchProfileHash: hashProfileInputs(raw) }).where(eq(schema.searches.id, searchId));
  }
  return { seeded: searchIds.length };
}

/** Remove every load-test account; cascades take their searches, boards and runs. */
export async function clearLoadTest(d: Db = db) {
  const gone = await d.delete(schema.users).where(emailMatch()).returning({ id: schema.users.id });
  return { cleared: gone.length };
}

// --- run --------------------------------------------------------------------------

/** Load-test searches that have not had their scheduled run yet: seeded, enabled, never searched. */
export async function pendingLoadTest(d: Db = db) {
  const rows = await d
    .select({ userId: schema.users.id, searchId: schema.settings.activeSearchId })
    .from(schema.users)
    .innerJoin(schema.settings, eq(schema.settings.userId, schema.users.id))
    .where(and(emailMatch(), eq(schema.users.disabled, false)));
  const due: { userId: string; searchId: string }[] = [];
  for (const r of rows) {
    if (!r.searchId || (await isRunning(r.userId))) continue;
    const [{ n }] = await d
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.runs)
      .where(and(eq(schema.runs.searchId, r.searchId), eq(schema.runs.trigger, "scheduled"), eq(schema.runs.status, "done")));
    if (n === 0) due.push({ userId: r.userId, searchId: r.searchId });
  }
  return due;
}

let passRunning = false;

/**
 * One morning in one call: every pending load-test search, a few at a time, with the
 * scheduler's own semantics (#988). One pass at a time; a kick while one runs does nothing.
 * The route fires this in the background and watches the runs table for how it went.
 */
export async function runLoadTestPass() {
  if (passRunning) return { started: false, busy: true };
  passRunning = true;
  try {
    // Runs orphaned by a restart never finish; close them out, the way the scheduler's pass does.
    const stale = await db
      .select({ id: schema.runs.id })
      .from(schema.runs)
      .innerJoin(schema.users, eq(schema.users.id, schema.runs.userId))
      .where(and(emailMatch(), eq(schema.runs.status, "running"), lt(schema.runs.startedAt, new Date(Date.now() - 45 * 60_000))));
    if (stale.length)
      await db
        .update(schema.runs)
        .set({ status: "failed", error: "Interrupted", finishedAt: new Date() })
        .where(inArray(schema.runs.id, stale.map((s) => s.id)));
    const due = await pendingLoadTest();
    let next = 0;
    let ran = 0;
    let failed = 0;
    let stopped = false;
    const runOne = async ({ userId, searchId }: { userId: string; searchId: string }) => {
      try {
        // The pending list was built at the start of the pass; a search may have started meanwhile (#1020).
        if (await isRunning(userId)) return;
        const r = await discover(searchId, "scheduled");
        ran++;
        // The finds email is off for load-test accounts, so this normally no-ops; a Resend hiccup must not
        // read as a failed search.
        await sendDigest(userId, "runId" in r ? r.runId : undefined).catch((err) => recordError("loadtest", err));
      } catch (e) {
        failed++;
        // One person's cap: on to the next person. The app-wide cap and missing config stop the whole pass.
        if (e instanceof BudgetError && e.scope === "user") return;
        if (e instanceof BudgetError || e instanceof AiConfigError || e instanceof SearchConfigError) {
          stopped = true;
          await recordError("loadtest", e);
          return;
        }
        await recordError("loadtest", e, { path: `search ${searchId}` });
      }
    };
    const slot = async () => {
      while (!stopped && next < due.length) await runOne(due[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(env.schedulerConcurrency, due.length) }, slot));
    return { started: true, pending: due.length, ran, failed, stopped };
  } finally {
    passRunning = false;
  }
}

// --- status -----------------------------------------------------------------------

/** The numbers for the report: all scheduled runs of the load-test accounts, totalled. */
export async function loadTestStatus(d: Db = db) {
  const rows = await d
    .select({
      status: schema.runs.status,
      error: schema.runs.error,
      startedAt: schema.runs.startedAt,
      finishedAt: schema.runs.finishedAt,
      inputTokens: schema.runs.inputTokens,
      outputTokens: schema.runs.outputTokens,
      searches: schema.runs.searches,
      costUsd: schema.runs.costUsd,
      found: schema.runs.found,
      added: schema.runs.added,
      fallbacks: sql<number>`coalesce((${schema.runs.report} -> 'fallbacks')::int, 0)`,
    })
    .from(schema.runs)
    .innerJoin(schema.users, eq(schema.users.id, schema.runs.userId))
    .where(and(emailMatch(), eq(schema.runs.trigger, "scheduled")));
  const done = rows.filter((r) => r.status === "done");
  const failed = rows.filter((r) => r.status === "failed");
  const durations = done.filter((r) => r.finishedAt).map((r) => (r.finishedAt!.getTime() - r.startedAt.getTime()) / 1000);
  const first = rows.map((r) => r.startedAt.getTime()).sort((a, b) => a - b)[0];
  const last = done.map((r) => r.finishedAt?.getTime() ?? 0).sort((a, b) => b - a)[0];
  const errors = new Map<string, number>();
  for (const r of failed) if (r.error) errors.set(r.error, (errors.get(r.error) ?? 0) + 1);
  const [count] = await d.select({ n: sql<number>`count(*)::int` }).from(schema.users).where(emailMatch());
  return {
    seededUsers: count?.n ?? 0,
    pending: (await pendingLoadTest(d)).length,
    passRunning,
    runs: {
      done: done.length,
      failed: failed.length,
      inFlight: rows.filter((r) => r.status === "running" || r.status === "queued").length,
      found: done.reduce((s, r) => s + r.found, 0),
      added: done.reduce((s, r) => s + r.added, 0),
      secondsEach: durations.length
        ? { avg: Math.round(durations.reduce((s, x) => s + x, 0) / durations.length), max: Math.round(Math.max(...durations)) }
        : null,
      // Wall clock across the pass: first run started to last run finished.
      wallSeconds: first && last ? Math.round((last - first) / 1000) : null,
      costUsd: Number(rows.reduce((s, r) => s + Number(r.costUsd), 0)).toFixed(4),
      inputTokens: rows.reduce((s, r) => s + r.inputTokens, 0),
      outputTokens: rows.reduce((s, r) => s + r.outputTokens, 0),
      // Queries that fell back to Brave because SearXNG failed or came back empty (#987).
      searxngFallbacks: rows.reduce((s, r) => s + r.fallbacks, 0),
      errors: [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([error, n]) => ({ error, n })),
    },
  };
}
