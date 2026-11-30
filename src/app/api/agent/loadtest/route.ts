import { z } from "zod";
import { body, json } from "@/lib/api";
import { agentRoute } from "@/lib/agentAuth";
import { db } from "@/lib/db";
import { clearLoadTest, LOADTEST_COUNT, loadTestStatus, runLoadTestPass, seedLoadTest } from "@/lib/loadtest";

export const dynamic = "force-dynamic";

/**
 * Drives the staging load test (#989): seed N made-up accounts, run their daily searches in
 * one pass, and read the totals. Guarded by AGENT_ERRORS_TOKEN, which only staging sets; on
 * prod the route is a 404 (same as /api/agent/errors, #486), so no load test can run there.
 *
 * GET              -> the totals so far
 * POST {action: "seed", count?} -> wipe and seed the accounts (default 50)
 * POST {action: "kick"}  -> start one background pass over every pending search
 * POST {action: "clear"} -> delete the accounts
 */

const Action = z.object({
  action: z.enum(["seed", "kick", "clear"]),
  count: z.number().int().min(1).max(200).optional(),
});

export const GET = agentRoute(async () => json(await loadTestStatus(db)), "AGENT_ERRORS_TOKEN");

export const POST = agentRoute(
  async (req) => {
    const { action, count } = await body(req, Action);
    if (action === "seed") return json(await seedLoadTest(db, { count: count ?? LOADTEST_COUNT }));
    if (action === "clear") return json(await clearLoadTest(db));
    // One pass runs in the background, a few searches at a time; the response says what it took on.
    void runLoadTestPass()
      .then((r) => console.log(`[loadtest] pass: ${JSON.stringify(r)}`))
      .catch((e) => console.error("[loadtest] pass failed", e));
    return json({ started: true, note: "Watch GET for the totals; one pass at a time." });
  },
  "AGENT_ERRORS_TOKEN",
);
