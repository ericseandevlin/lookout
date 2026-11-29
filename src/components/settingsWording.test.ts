import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The board is "Finds" everywhere; Settings called the same rows "roles" (walkthrough 11-29, #1662). */
describe("Settings wording", () => {
  const src = readFileSync(new URL("./Settings.tsx", import.meta.url), "utf8");
  const copy = [...src.matchAll(/(?:help|body|title)[=:]\s*"([^"]+)"/g)].map((m) => m[1]);

  it("calls the rows on the board finds, not roles", () => {
    expect(copy.length).toBeGreaterThan(10);
    expect(copy.filter((t) => /\broles?\b/i.test(t))).toEqual([]);
  });
});
