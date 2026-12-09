import { z } from "zod";
import { body, json } from "@/lib/api";
import { agentRoute } from "@/lib/agentAuth";
import { AI_STEPS, aiStepRunning, runAiStep } from "@/lib/aiStep";

export const dynamic = "force-dynamic";

/**
 * Runs one named AI step for QA on staging (#2199): a made-up account, fixed small input, the real prompt and model.
 * Guarded by AGENT_ERRORS_TOKEN, which only staging sets; on prod the route is a 404 (like /api/agent/loadtest).
 * One call at a time: a second call while one runs gets a 409.
 *
 * GET                       -> the step names, and the one running if any
 * POST {step: "<name>"}     -> {step, model, ms, usage, ok, output | error}
 */

const Run = z.object({ step: z.enum(AI_STEPS) });

export const GET = agentRoute(async () => json({ steps: AI_STEPS, running: aiStepRunning() }), "AGENT_ERRORS_TOKEN");

export const POST = agentRoute(async (req) => {
  const { step } = await body(req, Run);
  const r = await runAiStep(step);
  if (!r) return json({ error: `${aiStepRunning() ?? "A step"} is still running. One call at a time.` }, { status: 409 });
  return json(r);
}, "AGENT_ERRORS_TOKEN");
