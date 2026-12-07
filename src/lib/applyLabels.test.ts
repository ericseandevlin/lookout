import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES } from "./db/schema";
import { anyApplying, applicationHref, applicationLabel } from "./applyLabels";

describe("applicationLabel", () => {
  it("has a label and colors for every status", () => {
    for (const s of APPLICATION_STATUSES) {
      const l = applicationLabel(s, "user");
      expect(l.label, s).toBeTruthy();
      expect(l.bg, s).toMatch(/^#[0-9A-F]{6}$/i);
      expect(l.ink, s).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it("says who queued it", () => {
    expect(applicationLabel("queued", "user").label).toBe("Queued");
    expect(applicationLabel("queued", "auto").label).toBe("Auto-queued");
    expect(applicationLabel("submitted", "auto").label).toBe("Applied");
  });
});

describe("anyApplying", () => {
  const f = (status: (typeof APPLICATION_STATUSES)[number] | null) => ({ application: status ? { status } : null });
  it("is true while Lookout still works on an application (#1662)", () => {
    expect(anyApplying([f(null), f("scanning")])).toBe(true);
    expect(anyApplying([f("queued")])).toBe(true);
    expect(anyApplying([f("drafting")])).toBe(true);
  });
  it("is false once every application waits on the person or is done", () => {
    expect(anyApplying([f(null), f("needs_review"), f("submitted"), f("failed")])).toBe(false);
    expect(anyApplying([])).toBe(false);
  });
});

describe("where View application goes (#1662)", () => {
  it("opens the application itself once there is something to review or see", () => {
    for (const status of ["needs_review", "manual", "approved", "submitted"] as const) expect(applicationHref({ id: "a1", status })).toBe("/apply/a1");
  });
  it("opens its row in the list while Lookout is still working, or after it failed or was canceled", () => {
    for (const status of ["queued", "scanning", "drafting", "failed", "canceled"] as const) expect(applicationHref({ id: "a1", status })).toBe("/apply#app-a1");
  });
});
