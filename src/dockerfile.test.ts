import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const run = readFileSync(path.join(__dirname, "../Dockerfile"), "utf8").split(/^FROM .* AS run$/m)[1]
  ?.split("\n")
  .filter((l) => !l.startsWith("#"))
  .join("\n") ?? "";

describe("run image user (#2140)", () => {
  it("makes app 100:101, the /data volume owner, before any apk step", () => {
    const user = run.indexOf("adduser -S -u 100 -G app app");
    expect(run).toContain("addgroup -S -g 101 app");
    expect(user).toBeGreaterThan(-1);
    expect(run.indexOf("apk upgrade")).toBeGreaterThan(user);
  });
});
