import { describe, expect, it } from "vitest";
import { copyProblems, publicSecrets, styleProblems } from "./vibe-lint-rules.mjs";

describe("copyProblems (#2019)", () => {
  it("flags an em dash between words", () => {
    expect(copyProblems("Saved — we will email you")).toHaveLength(1);
    expect(copyProblems("Saved—we will email you")).toHaveLength(1);
  });

  it("leaves a lone dash and other dashes alone", () => {
    expect(copyProblems("—")).toEqual([]);
    expect(copyProblems("9–5, Mon - Fri")).toEqual([]);
  });

  it("flags stock phrases as whole words, any case", () => {
    expect(copyProblems("A seamless way to apply")[0]).toContain("seamless");
    expect(copyProblems("Unlock your next role")[0]).toContain("Unlock");
    expect(copyProblems("In today's market")[0]).toContain("In today's");
  });

  it("does not flag words that only contain a phrase", () => {
    expect(copyProblems("unlocked")).toEqual([]);
    expect(copyProblems("re-elevated")).toEqual([]);
    expect(copyProblems("Find roles that fit")).toEqual([]);
  });
});

describe("publicSecrets (#2019)", () => {
  it("flags browser variables named like secrets", () => {
    expect(publicSecrets("process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY")).toEqual(["NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY"]);
    expect(publicSecrets("NEXT_PUBLIC_API_TOKEN and NEXT_PUBLIC_DB_PASSWORD")).toHaveLength(2);
  });

  it("allows names for things meant to be public", () => {
    expect(publicSecrets("NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY NEXT_PUBLIC_POSTHOG_HOST")).toEqual([]);
  });
});

describe("styleProblems (#2019)", () => {
  it("flags 100vh in inline styles and CSS", () => {
    expect(styleProblems("100vh")).toHaveLength(1);
    expect(styleProblems("calc(100vh - 32px)")).toHaveLength(1);
    expect(styleProblems(".page { min-height: 100vh; }")).toHaveLength(1);
  });

  it("allows dvh, svh and other numbers", () => {
    expect(styleProblems("100dvh")).toEqual([]);
    expect(styleProblems("calc(100svh - 32px) 50vh 1100vh")).toEqual([]);
  });
});
