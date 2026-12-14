import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// scorePages only talks to the model; the database is never reached.
vi.mock("@/lib/db", async () => ({ db: {}, schema: await import("@/lib/db/schema") }));
const completeJSON = vi.fn();
vi.mock("@/lib/ai/llm", () => ({ completeJSON, emptyUsage: () => ({}) }));

const { profileBlock, scorePages, scoringStep, unscoredCount } = await import("./discover");
type Ctx = Parameters<typeof scorePages>[0];

const ctx = { brief: "Design leader", searchProfile: null, resume: "", linkedin: "", links: [], rejected: [] } as unknown as Ctx;
const page = (n: number) => ({ url: `https://jobs.example.com/${n}`, text: `Posting ${n}`, pay: null });
const find = (index: number) => ({ index, is_open_job_posting: true, company: "Acme", title: `Role ${index}`, comp_min: null, comp_max: null });

describe("scorePages (#920)", () => {
  beforeEach(() => {
    completeJSON.mockReset();
  });

  it("skips one failed batch and keeps the others", async () => {
    completeJSON.mockRejectedValueOnce(new Error("429")).mockResolvedValueOnce({ finds: [find(0)] });
    const out = await scorePages(ctx, [1, 2, 3, 4, 5].map(page), {} as never);
    expect(out.map((f) => f.url)).toEqual(["https://jobs.example.com/5"]);
  });

  it("fails the run when every batch fails, instead of reporting no matches", async () => {
    completeJSON.mockRejectedValue(new Error("overloaded"));
    await expect(scorePages(ctx, [1, 2, 3, 4, 5].map(page), {} as never)).rejects.toThrow("score any of them");
  });

  it("reads no pages without calling the model or failing", async () => {
    await expect(scorePages(ctx, [], {} as never)).resolves.toEqual([]);
    expect(completeJSON).not.toHaveBeenCalled();
  });
});

describe("scorePages: today's date (#1388)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("tells the scorer the app's local date, not UTC's", async () => {
    vi.stubEnv("APP_TZ", "America/New_York");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T02:00:00Z")); // 9pm on Nov 18 in New York
    completeJSON.mockReset().mockResolvedValue({ finds: [] });
    await scorePages(ctx, [page(1)], {} as never);
    expect(completeJSON.mock.calls[0][0].system).toContain("Today is 2026-11-18.");
  });
});

describe("unscoredCount (#1456)", () => {
  beforeEach(() => {
    completeJSON.mockReset();
  });

  it("counts the pages a failed batch dropped", async () => {
    const pages = [1, 2, 3, 4, 5].map(page);
    completeJSON.mockRejectedValueOnce(new Error("429")).mockResolvedValueOnce({ finds: [find(0)] });
    expect(unscoredCount(pages, await scorePages(ctx, pages, {} as never))).toBe(4);
  });

  it("counts a page the model gave no entry, and not a page it called no posting", async () => {
    const pages = [1, 2, 3].map(page);
    completeJSON.mockResolvedValueOnce({ finds: [find(0), { ...find(2), is_open_job_posting: false }] });
    expect(unscoredCount(pages, await scorePages(ctx, pages, {} as never))).toBe(1);
  });

  it("is zero when every page was scored", () => {
    expect(unscoredCount([page(1)], [{ url: page(1).url }])).toBe(0);
  });
});

describe("scoring reads the resume (#1531)", () => {
  beforeEach(() => completeJSON.mockReset());
  it("sends the resume along with the search profile, and asks not to contradict it", async () => {
    completeJSON.mockResolvedValue({ finds: [] });
    const sp = { summary: "You design web products.", targetTitles: ["Product Designer"], seniority: "Senior", industries: [], strengths: ["web"], proof: [], where: "Remote", pay: "", avoid: [], searchTerms: [] };
    const withProfile = { ...ctx, searchProfile: sp, resume: "Shipped an iOS and Android app with 1.2 million users" } as unknown as Ctx;
    await scorePages(withProfile, [page(1)], {} as never);
    const call = completeJSON.mock.calls[0][0];
    expect(call.user).toContain("<search_profile>");
    expect(call.user).toContain("<resume>\nShipped an iOS and Android app with 1.2 million users\n</resume>");
    expect(call.system).toContain("Never claim a gap the resume contradicts");
    expect(call.system).toContain("No em dashes");
  });
});

describe("scorePages: pay the model copied per month (#1636)", () => {
  beforeEach(() => {
    completeJSON.mockReset();
  });
  const monthly = { url: "https://jobs.example.com/1", text: "Compensation: $12,000 - $15,000 per month", pay: { min: 144000, max: 180000, currency: "USD", source: "text" } };

  it("takes the page's yearly read over the model's monthly numbers", async () => {
    completeJSON.mockResolvedValueOnce({ finds: [{ ...find(0), comp_min: 12000, comp_max: 15000 }] });
    const [out] = await scorePages(ctx, [monthly] as never, {} as never);
    expect([out.comp_min, out.comp_max]).toEqual([144000, 180000]);
  });

  it("keeps the model's range when it is a different yearly range, not a copy of the page's pay", async () => {
    completeJSON.mockResolvedValueOnce({ finds: [{ ...find(0), comp_min: 120000, comp_max: 150000 }] });
    const [out] = await scorePages(ctx, [monthly] as never, {} as never);
    expect([out.comp_min, out.comp_max]).toEqual([120000, 150000]);
  });
});

describe("profileBlock (#1531, #2151)", () => {
  type Pctx = Parameters<typeof profileBlock>[0];
  const raw = { brief: "Design leader in NYC", searchProfile: null, resume: "Led design at Acme.", linkedin: "LinkedIn text", links: [{ url: "https://sam.design", text: "Portfolio" }], rejected: [] } as unknown as Pctx;
  const sp = { summary: "You lead design teams.", targetTitles: ["Design Director"], seniority: "Director", industries: [], strengths: ["Systems"], proof: ["Shipped X"], where: "NYC", pay: "$200k", avoid: [], searchTerms: ["design director"], corrections: [] };

  it("sends the raw materials when there is no search profile", () => {
    const out = profileBlock(raw);
    expect(out).toContain("<profile>\nDesign leader in NYC\n</profile>");
    expect(out).toContain("<resume>\nLed design at Acme.\n</resume>");
    expect(out).toContain("<linkedin_profile>\nLinkedIn text\n</linkedin_profile>");
    expect(out).toContain("<their_links>\nhttps://sam.design\nPortfolio\n</their_links>");
    expect(out).not.toContain("<search_profile>");
  });

  it("says no resume was uploaded, and leaves out empty LinkedIn and links", () => {
    const out = profileBlock({ ...raw, resume: "", linkedin: "", links: [] });
    expect(out).toContain("<resume>\n(no resume uploaded)\n</resume>");
    expect(out).not.toContain("<linkedin_profile>");
    expect(out).not.toContain("<their_links>");
  });

  it("sends the search profile and the resume, capped, in place of LinkedIn and links", () => {
    const out = profileBlock({ ...raw, searchProfile: sp, resume: "r".repeat(7000) } as unknown as Pctx);
    expect(out).toContain("<search_profile>\nYou lead design teams.");
    expect(out).toContain(`<resume>\n${"r".repeat(6000)}\n</resume>`);
    expect(out).not.toContain("r".repeat(6001));
    expect(out).not.toContain("<linkedin_profile>");
    expect(out).not.toContain("<their_links>");
  });

  it("sends no resume block beside a search profile when there is no resume", () => {
    expect(profileBlock({ ...raw, searchProfile: sp, resume: "" } as unknown as Pctx)).not.toContain("<resume>");
  });

  it("lists roles marked not a fit", () => {
    const out = profileBlock({ ...raw, rejected: ["Designer at Foo", "PM at Bar"] });
    expect(out).toContain("<marked_not_a_fit>\nThey said these roles were not a fit. Avoid similar ones.\nDesigner at Foo\nPM at Bar\n</marked_not_a_fit>");
    expect(profileBlock(raw)).not.toContain("<marked_not_a_fit>");
  });
});

describe("scoringStep (#2349)", () => {
  it("names the batch out of the total, so it never reads as a 1-to-4 score", () => {
    expect(scoringStep(0, 4, 12)).toBe("Scoring postings 1 to 4 of 12 against your profile");
    expect(scoringStep(12, 1, 13)).toBe("Scoring posting 13 of 13 against your profile");
    expect(scoringStep(0, 1, 1)).toBe("Scoring the posting against your profile");
  });
});
