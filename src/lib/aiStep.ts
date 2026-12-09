import "server-only";
import type { z } from "zod";
import { completeJSON, configFor, emptyUsage } from "@/lib/ai/llm";
import { traceAs } from "@/lib/ai/trace";
import { getAiConfig } from "@/lib/config";
import { ANSWERS_SYSTEM, AnswersDraft, answersPrompt, type DraftInputs, type DraftItem } from "@/lib/application/draft";
import { INTERVIEW_SYSTEM, InterviewTurnOut, interviewPrompt, type InterviewInput } from "@/lib/interview/interviewer";

/**
 * One named AI step with fixed, made-up input, for agents doing QA on staging (#2199). It goes through the same
 * completeJSON call, prompt, schema and token budget as the real step, so the model routing, the reasoning
 * retry (#2186) and the PostHog trace match production. Nothing is read from or written to the database.
 * /api/agent/ai-step drives it with the staging-only agent token; on prod that route is a 404.
 */

export const AI_STEPS = ["interview-turn", "apply-letter", "apply-answers"] as const;
export type AiStep = (typeof AI_STEPS)[number];

/** The trace user: a made-up account, so PostHog shows these calls apart from real people's. */
export const AI_STEP_USER = "qa-ai-step@loadtest.invalid";

// --- made-up person and posting: no real people or employers ---------------------------

const RESUME = `Avery Adler
Senior Product Designer, Brightfield Labs (2021 to now)
- Led the redesign of the onboarding flow; activation rose from 41% to 55% in two quarters.
- Worked with 3 engineers and a PM to ship a design system used by 6 product teams.
Product Designer, Northwind Outfitters (2017 to 2021)
- Designed the mobile checkout; cart drop-off fell 12%.
Education: BFA, Interaction Design, Lakeshore College of Art (2017)`;

const PROFILE = "Looking for senior product design roles, remote or New York City. Authorized to work in the US; no sponsorship needed.";

const POSTING = {
  company: "Example Corp",
  title: "Senior Product Designer",
  text: `Example Corp makes scheduling software for small clinics. We are hiring a Senior Product Designer to own the patient booking flow.
You will: run research with clinic staff, design end to end, and work closely with engineering.
You have: 5+ years of product design, a portfolio of shipped work, and experience with design systems.
Remote in the US. Pay: $150,000 to $180,000 base.`,
};

const DRAFT_INPUTS: DraftInputs = {
  name: "Avery Adler",
  email: AI_STEP_USER,
  linkedinUrl: null,
  links: [{ url: "https://portfolio.example.com", text: "Avery Adler, product design portfolio: onboarding redesign, design system, mobile checkout." }],
  brief: PROFILE,
  stories: [],
  resume: RESUME,
  posting: POSTING,
};

const LETTER_ITEM: DraftItem = { index: 0, kind: "cover_letter", prompt: "Cover letter", required: true, options: null };

const ANSWER_ITEMS: DraftItem[] = [
  { index: 0, kind: "answer", prompt: "Why do you want to work at Example Corp?", required: true, options: null },
  { index: 1, kind: "field", prompt: "Will you now or in the future require visa sponsorship?", required: true, options: ["Yes", "No"] },
  { index: 2, kind: "answer", prompt: "Tell us about a design system you helped build.", required: false, options: null },
];

const INTERVIEW_INPUT: InterviewInput = {
  profile: PROFILE,
  resume: RESUME,
  finds: [{ company: POSTING.company, title: POSTING.title, gaps: ["user research"], matches: ["design systems"], text: POSTING.text }],
  facts: [],
  past: [],
  followUpsLeft: 0,
  priority: ["user research"],
  mustAsk: true,
};

/** The real step's call for each name: same system prompt, schema and token budget as in run.ts and session.ts. */
function callFor(step: AiStep): { schema: z.ZodType; system: string; user: string; maxTokens: number } {
  if (step === "interview-turn") return { schema: InterviewTurnOut, system: INTERVIEW_SYSTEM, user: interviewPrompt(INTERVIEW_INPUT), maxTokens: 2000 };
  if (step === "apply-letter") return { schema: AnswersDraft, system: ANSWERS_SYSTEM, user: answersPrompt({ ...DRAFT_INPUTS, letterStrategy: "proof" }, [LETTER_ITEM]), maxTokens: 4000 };
  return { schema: AnswersDraft, system: ANSWERS_SYSTEM, user: answersPrompt(DRAFT_INPUTS, ANSWER_ITEMS), maxTokens: 8000 };
}

/** One step at a time across the process, so a looping agent can't run up the bill. */
let running: AiStep | null = null;
export const aiStepRunning = () => running;

export type AiStepResult = { step: AiStep; model: string; ms: number; usage: { input: number; output: number; usd: number }; ok: true; output: unknown } | { step: AiStep; model: string; ms: number; usage: { input: number; output: number; usd: number }; ok: false; error: string };

/** Runs the step once. Returns null when another step is still running. A model error comes back as ok: false, not a throw. */
export async function runAiStep(step: AiStep): Promise<AiStepResult | null> {
  if (running) return null;
  running = step;
  try {
    const model = configFor(await getAiConfig(), step).model;
    traceAs("qa", AI_STEP_USER, `qa-${step}-${Date.now()}`);
    const usage = emptyUsage();
    const t0 = Date.now();
    const done = (r: { ok: true; output: unknown } | { ok: false; error: string }): AiStepResult => ({
      step,
      model,
      ms: Date.now() - t0,
      usage: { input: usage.input, output: usage.output, usd: Number(usage.usd.toFixed(5)) },
      ...r,
    });
    try {
      const output = await completeJSON({ name: step, usage, ...callFor(step) });
      return done({ ok: true, output });
    } catch (e) {
      return done({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  } finally {
    running = null;
  }
}
