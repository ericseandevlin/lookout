import { beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "e".repeat(40);
vi.hoisted(() => {
  process.env.AGENT_TOKEN = "t".repeat(40);
  process.env.AGENT_ERRORS_TOKEN = "e".repeat(40);
});
let auth = `Bearer ${TOKEN}`;
vi.mock("next/headers", () => ({ headers: async () => new Headers({ authorization: auth }) }));
vi.mock("server-only", () => ({}));

const completeJSON = vi.fn();
vi.mock("@/lib/ai/llm", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/llm")>()), completeJSON }));
vi.mock("@/lib/config", () => ({
  getAiConfig: async () => ({ provider: "openai", model: "main/model", baseUrl: "https://openrouter.ai/api/v1", apiKey: "k", priceIn: 1, priceOut: 1, jsonMode: "schema", writing: { model: "writing/model", priceIn: 3, priceOut: 15, jsonMode: "schema" } }),
}));

const { GET, POST } = await import("./route");
const post = (b: unknown) => POST(new Request("https://lookout.test/api/agent/ai-step", { method: "POST", body: JSON.stringify(b) }), {});

beforeEach(() => {
  auth = `Bearer ${TOKEN}`;
  process.env.AGENT_ERRORS_TOKEN = TOKEN;
  completeJSON.mockReset();
});

describe("/api/agent/ai-step (#2199)", () => {
  it("is a 404 when AGENT_ERRORS_TOKEN is unset, as on prod", async () => {
    delete process.env.AGENT_ERRORS_TOKEN;
    expect((await post({ step: "apply-letter" })).status).toBe(404);
    expect((await GET(new Request("https://lookout.test/api/agent/ai-step"), {})).status).toBe(404);
    expect(completeJSON).not.toHaveBeenCalled();
  });

  it("refuses the general agent token", async () => {
    auth = `Bearer ${"t".repeat(40)}`;
    expect((await post({ step: "apply-letter" })).status).toBe(401);
  });

  it("refuses a step it doesn't know", async () => {
    expect((await post({ step: "apply-resume" })).status).toBe(400);
  });

  it("lists the steps", async () => {
    const r = await GET(new Request("https://lookout.test/api/agent/ai-step"), {});
    expect(await r.json()).toEqual({ steps: ["interview-turn", "apply-letter", "apply-answers"], running: null });
  });

  it.each([
    ["interview-turn", 2000, "seasoned executive recruiter"],
    ["apply-letter", 4000, "fill out a job application"],
    ["apply-answers", 8000, "fill out a job application"],
  ])("runs %s with the real call's name, budget and prompt, and returns model and timing", async (step, maxTokens, system) => {
    completeJSON.mockImplementation(async (req) => {
      req.usage.input += 100;
      req.usage.output += 50;
      req.usage.usd += 0.0012;
      return { items: [] };
    });
    const r = await post({ step });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ step, model: "writing/model", ok: true, output: { items: [] }, usage: { input: 100, output: 50, usd: 0.0012 } });
    expect(typeof j.ms).toBe("number");
    const req = completeJSON.mock.calls[0][0];
    expect(req).toMatchObject({ name: step, maxTokens });
    expect(req.system).toContain(system);
    expect(req.user).toContain("Example Corp");
  });

  it("returns a model error as ok: false", async () => {
    completeJSON.mockRejectedValue(new Error("Reasoning is mandatory"));
    const j = await (await post({ step: "apply-letter" })).json();
    expect(j).toMatchObject({ step: "apply-letter", ok: false, error: "Reasoning is mandatory" });
  });

  it("runs one step at a time", async () => {
    let release!: () => void;
    completeJSON.mockResolvedValue({ items: [] });
    completeJSON.mockImplementationOnce(() => new Promise((res) => (release = () => res({ items: [] }))));
    const first = post({ step: "apply-answers" });
    await vi.waitFor(() => expect(completeJSON).toHaveBeenCalled());
    const second = await post({ step: "apply-letter" });
    expect(second.status).toBe(409);
    expect((await second.json()).error).toContain("apply-answers");
    release();
    expect((await first).status).toBe(200);
    expect((await post({ step: "apply-letter" })).status).toBe(200);
  });
});
