import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Finished } from "./SearchPanel";
import type { RunInfo } from "@/lib/types";

const run = (over: Partial<RunInfo>): RunInfo => ({
  id: "r1",
  trigger: "url",
  status: "failed",
  pct: 100,
  step: "",
  log: [],
  found: 0,
  added: 0,
  error: "That page didn't look like a job posting",
  startedAt: "2026-12-13T14:17:42Z",
  finishedAt: "2026-12-13T14:18:00Z",
  report: null,
  ...over,
});
const html = (r: RunInfo) => renderToStaticMarkup(<Finished run={r} onDismiss={() => {}} onRetry={() => {}} retrying={false} retryError={null} />);

describe("Finished (walkthrough 2026-12-13)", () => {
  it("says a link that isn't a posting was checked, not that it didn't finish, and announces it", () => {
    const out = html(run({}));
    expect(out).toContain("Link checked");
    expect(out).not.toContain("Didn&#x27;t finish");
    expect(out).toContain("Couldn&#x27;t add that link");
    expect(out).toContain('role="alert"');
  });

  it("still says a failed search didn't finish", () => {
    const out = html(run({ trigger: "manual", error: "Something broke" }));
    expect(out).toContain("Didn&#x27;t finish");
    expect(out).toContain('role="alert"');
  });

  it("announces nothing when it worked", () => {
    expect(html(run({ trigger: "manual", status: "done", error: null, added: 2 }))).not.toContain('role="alert"');
  });
});
