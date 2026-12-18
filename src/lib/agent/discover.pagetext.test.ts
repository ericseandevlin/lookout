// What the scorer reads from a page: the visible text, not a template's hidden "filled" banner (#2349).
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => ({ db: {}, schema: await import("@/lib/db/schema") }));
const { pageText } = await import("./discover");

const duties = "Supports the critical care cohorts of the Nurse Residency Program. ".repeat(8);

// The shape of a Phenom career site job page: the expire widget ships on every posting, hidden by the site's own stylesheet.
const phenom = `<html><head><title>Nurse Educator - Critical Care | Trinity Health</title>
<style>.job-expire-view-default{display:none}</style></head><body>
<div class="job-description"><h1>Nurse Educator - Critical Care</h1><p>${duties}</p></div>
<div data-widget="ph-html-v1" class="ph-widget-target job-expire-view-default"><h2>We're sorry… the job you are trying to apply for has been filled.</h2></div>
</body></html>`;

describe("pageText (#2349)", () => {
  it("leaves out a hidden 'has been filled' banner from a live posting", () => {
    const text = pageText(phenom, 7000);
    expect(text).toContain("Nurse Residency Program");
    expect(text).not.toContain("has been filled");
  });

  it("keeps a banner the page shows", () => {
    const closed = phenom.replace("<style>.job-expire-view-default{display:none}</style>", "");
    expect(pageText(closed, 7000)).toContain("has been filled");
  });

  it("keeps the text of a page whose whole body is hidden until a script runs", () => {
    const shell = `<html><body><div style="display:none"><h1>Charge Nurse, ICU</h1><p>${duties}</p></div></body></html>`;
    expect(pageText(shell, 7000)).toContain("Nurse Residency Program");
  });
});
