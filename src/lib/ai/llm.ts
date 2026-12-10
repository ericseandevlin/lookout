import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { getAiConfig, type AiConfig } from "@/lib/config";
import { traceFields } from "./trace";
import { BRAND } from "@/lib/brand";

export type Usage = { input: number; output: number; searches: number; usd: number };
export const emptyUsage = (): Usage => ({ input: 0, output: 0, searches: 0, usd: 0 });

export class AiConfigError extends Error {}
/** The model host is rate limited or overloaded: a wait, not a crash. Routes say so instead of "Something went wrong" (#1662). */
export class AiBusyError extends Error {
  override name = "AiBusyError";
}

/**
 * How long to wait before asking a busy model host again (#2307): its Retry-After in seconds when it sends one, capped
 * at 8s so a person pressing a button isn't left waiting long; else 2s, then 4s.
 */
export function busyWaitMs(retryAfter: string | null, retry: number): number {
  const s = retryAfter?.trim();
  return /^\d+(\.\d+)?$/.test(s ?? "") ? Math.min(Number(s) * 1000, 8000) : 2000 * 2 ** retry;
}
const BUSY_RETRIES = 2;

function charge(u: Usage, cfg: AiConfig, input: number, output: number) {
  u.input += input;
  u.output += output;
  u.usd += (input * cfg.priceIn + output * cfg.priceOut) / 1e6;
}

/** Pull a JSON value out of model text: drops <think> blocks and code fences. */
export function extractJson(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.search(/[[{]/);
  if (start > 0) t = t.slice(start);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (end >= 0) t = t.slice(0, end + 1);
  return JSON.parse(t);
}

type JsonReq<T extends z.ZodType> = {
  name: string;
  schema: T;
  system: string;
  user: string;
  maxTokens?: number;
  usage: Usage;
  cfg?: AiConfig;
};

/**
 * Calls whose text a person reads or sends (#1532). They go to the writing model when one is set; everything else
 * (search queries, scoring, picks, scans, events, keyword picking) stays on the main model.
 */
export const WRITING_CALLS = new Set([
  "apply-resume",
  "master-resume",
  "apply-letter",
  "apply-answers",
  "apply-outreach",
  "apply-revise",
  "apply-recruiter",
  "interview-turn",
]);

/** The config one call runs on: the writing model for a writing call, when one is set, priced at its own rates. */
export function configFor(cfg: AiConfig, name: string): AiConfig {
  const w = cfg.writing;
  if (!w?.model.trim() || !WRITING_CALLS.has(name)) return cfg;
  return { ...cfg, model: w.model.trim(), priceIn: w.priceIn, priceOut: w.priceOut, jsonMode: w.jsonMode };
}

/** One structured call to whichever model is configured. Validates with zod and retries once on bad JSON. */
/** OpenRouter routing for user data: zero-retention, no-training hosts only, US hosts first. */
const PRIVATE_ROUTING = { data_collection: "deny", zdr: true, order: ["deepinfra", "together", "fireworks"], allow_fallbacks: true };
const strictRouting = (cfg: { baseUrl: string; privacy?: string }) => /openrouter\.ai/.test(cfg.baseUrl) && cfg.privacy !== "standard";

export async function completeJSON<T extends z.ZodType>(req: JsonReq<T>): Promise<z.infer<T>> {
  const cfg = configFor(req.cfg ?? (await getAiConfig()), req.name);
  if (cfg.provider === "agent") throw new AiConfigError("Searches run through the external agent, not a model API.");
  if (!cfg.model) throw new AiConfigError("No AI model is set. An admin can set one under Admin > AI settings.");
  if (!cfg.apiKey && !/localhost|127\.0\.0\.1|host\.docker\.internal|ollama/.test(cfg.baseUrl) && cfg.provider === "openai")
    throw new AiConfigError("No AI API key is set. An admin can add one under Admin > AI settings.");
  return cfg.provider === "anthropic" ? anthropicJSON(req, cfg) : openaiJSON(req, cfg);
}

let anthropicClient: { key: string; client: Anthropic } | null = null;

async function anthropicJSON<T extends z.ZodType>(req: JsonReq<T>, cfg: AiConfig) {
  if (anthropicClient?.key !== cfg.apiKey) anthropicClient = { key: cfg.apiKey, client: new Anthropic({ apiKey: cfg.apiKey }) };
  const res = await anthropicClient.client.beta.messages.parse({
    model: cfg.model,
    max_tokens: req.maxTokens ?? 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(req.schema) },
    system: req.system,
    messages: [{ role: "user", content: req.user }],
  });
  charge(req.usage, cfg, res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0), res.usage.output_tokens);
  if (res.stop_reason === "refusal" || res.parsed_output == null) throw new Error(`${req.name}: no usable output`);
  return res.parsed_output as z.infer<T>;
}

type Msg = { role: "system" | "user" | "assistant"; content: string };

/** Models (by endpoint) that answered "reasoning is mandatory" once; later calls send a little thinking first (#2186). */
const reasoningMandatory = new Set<string>();

async function openaiJSON<T extends z.ZodType>(req: JsonReq<T>, cfg: AiConfig) {
  const jsonSchema = z.toJSONSchema(req.schema, { target: "draft-7" }) as Record<string, unknown>;
  const schemaNote = `Reply with JSON only, no prose, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
  const messages: Msg[] = [
    { role: "system", content: `${req.system}\n\n${schemaNote}` },
    { role: "user", content: req.user },
  ];
  let mode = cfg.jsonMode;
  const modelKey = `${cfg.baseUrl}|${cfg.model}`;
  // Some models (Claude Sonnet 5.5 on OpenRouter) refuse a call with thinking off; those get a little thinking instead.
  // Once a model has said so, it gets thinking from the first call, so it doesn't fail a round trip each time (#2186).
  let thinkingOff = !reasoningMandatory.has(modelKey);
  let maxTokens = thinkingOff ? (req.maxTokens ?? 8000) : Math.max(req.maxTokens ?? 8000, 8000);
  let cutOff = false;
  let busy = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
        // Attribution headers some gateways (OpenRouter) use; harmless elsewhere.
        "x-title": BRAND.name,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        max_tokens: maxTokens,
        temperature: 0.2,
        // These calls fill a fixed format, so the model's thinking only spends the reply budget: a reasoning model on
        // OpenRouter counts its thinking against max_tokens and cut long replies off mid-JSON (#188).
        ...(/openrouter\.ai/.test(cfg.baseUrl) && { reasoning: thinkingOff ? { enabled: false } : { effort: "low" } }),
        response_format:
          mode === "schema"
            ? { type: "json_schema", json_schema: { name: req.name, schema: jsonSchema, strict: false } }
            : { type: "json_object" },
        ...(strictRouting(cfg) && { provider: PRIVATE_ROUTING }),
        // Step, run and an anonymous person id, so OpenRouter Broadcast can group the calls of one run (#985).
        ...(/openrouter\.ai/.test(cfg.baseUrl) && traceFields(req.name)),
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 400);
      if (strictRouting(cfg) && /no endpoints|no allowed providers/i.test(body)) {
        throw new AiConfigError("No zero-retention host serves this model on OpenRouter. Pick another model, or switch Data privacy to Standard in Admin > AI settings.");
      }
      if (res.status === 400 && thinkingOff && /reasoning is mandatory/i.test(body)) {
        thinkingOff = false;
        reasoningMandatory.add(modelKey);
        maxTokens = Math.max(maxTokens, 8000);
        attempt--; // not a try at the answer
        continue;
      }
      // Providers without json_schema support say so with a 400/422; drop to plain JSON mode once.
      if ((res.status === 400 || res.status === 422) && mode === "schema") {
        mode = "object";
        continue;
      }
      if (res.status === 429 || res.status === 503 || res.status === 529) {
        // "Temporarily rate-limited upstream, retry shortly" usually clears in seconds: wait and ask again before
        // telling the person the AI is busy. A wait is not a try at the answer (#2307).
        if (busy < BUSY_RETRIES) {
          await new Promise((r) => setTimeout(r, busyWaitMs(res.headers.get("retry-after"), busy++)));
          attempt--;
          continue;
        }
        throw new AiBusyError(`${req.name}: model API ${res.status}: ${body}`);
      }
      throw new Error(`${req.name}: model API ${res.status}: ${body}`);
    }
    const data = (await res.json()) as {
      choices?: { finish_reason?: string; message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    charge(req.usage, cfg, data.usage?.prompt_tokens ?? 0, data.usage?.completion_tokens ?? 0);
    const text = data.choices?.[0]?.message?.content ?? "";
    // A reply cut off at the token limit can't be fixed by asking again; ask again with more room.
    if (data.choices?.[0]?.finish_reason === "length") {
      cutOff = true;
      maxTokens = Math.min(maxTokens * 2, 32000);
      continue;
    }
    let problem: string;
    try {
      const parsed = req.schema.safeParse(extractJson(text));
      if (parsed.success) return parsed.data;
      problem = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    } catch {
      problem = "the reply was not valid JSON";
    }
    messages.push({ role: "assistant", content: text.slice(0, 20_000) }, { role: "user", content: `That didn't match the schema (${problem}). Reply again with corrected JSON only.` });
  }
  throw new Error(cutOff ? `${req.name}: the model's reply was cut off at ${maxTokens} tokens` : `${req.name}: model did not return valid JSON`);
}

/** Small round trip used by the admin "Test" button. */
export async function testModel(cfg: AiConfig) {
  const usage = emptyUsage();
  const started = Date.now();
  const out = await completeJSON({
    name: "ping",
    cfg,
    usage,
    maxTokens: 300,
    schema: z.object({ ok: z.boolean(), city: z.string() }),
    system: "You answer in JSON.",
    user: 'Return {"ok": true, "city": "<the capital of France>"}.',
  });
  return { ok: out.ok, sample: out.city, ms: Date.now() - started, usage };
}
