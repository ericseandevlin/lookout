import { describe, expect, it } from "vitest";
import { dropChrome } from "./fetchPage";

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

describe("dropChrome (#1312, #2678)", () => {
  it("cuts buttons, whatever their length", () => {
    const long = "Apply now ".repeat(100);
    expect(squash(dropChrome(`<p>Design systems.</p><button class="cta">${long}</button><p>Remote.</p>`))).toBe("<p>Design systems.</p> <p>Remote.</p>");
    expect(squash(dropChrome(`<p>A</p><BUTTON>Save job</BUTTON><p>B</p>`))).toBe("<p>A</p> <p>B</p>");
  });

  it("cuts a <dialog>, a role=dialog or alertdialog box and an aria-modal box", () => {
    for (const box of [
      `<dialog open>Sign in to see more</dialog>`,
      `<div role="dialog">Create an alert for this search</div>`,
      `<div role='alertdialog'>Your session will expire</div>`,
      `<div role=dialog>Join our talent network</div>`,
      `<section aria-modal="true">We use cookies</section>`,
    ])
      expect(squash(dropChrome(`<p>Job text.</p>${box}<p>More job text.</p>`)), box).toBe("<p>Job text.</p> <p>More job text.</p>");
  });

  it("closes the box at its own end tag, past nested tags of the same name", () => {
    const html = `<div role="dialog"><div><div>Share</div></div><div>Copy link</div></div><div>Responsibilities</div>`;
    expect(squash(dropChrome(html))).toBe("<div>Responsibilities</div>");
  });

  it("keeps a dialog with more than 600 characters of text: the job itself can open in one", () => {
    const job = `<div role="dialog"><h1>Product Designer</h1><p>${"You will design the onboarding flow. ".repeat(20)}</p></div>`;
    expect(dropChrome(job)).toBe(job);
  });

  it("counts only the text toward the 600, not the tags", () => {
    const html = `<div role="dialog"><span class="${"x".repeat(800)}">Close</span></div><p>Job</p>`;
    expect(squash(dropChrome(html))).toBe("<p>Job</p>");
  });

  it("leaves a self-closed tag and a box with no end tag alone", () => {
    expect(dropChrome(`<div role="dialog" /><p>Job</p>`)).toBe(`<div role="dialog" /><p>Job</p>`);
    expect(dropChrome(`<p>Job</p><button>Apply`)).toBe(`<p>Job</p><button>Apply`);
  });

  it("leaves other boxes and plain text alone", () => {
    const html = `<div class="dialog-like"><p>A dialog with the hiring team.</p></div><div role="main">Job</div>`;
    expect(dropChrome(html)).toBe(html);
    expect(dropChrome("No tags here.")).toBe("No tags here.");
  });

  it("cuts several boxes in one page", () => {
    expect(squash(dropChrome(`<button>Save</button><p>One</p><dialog>x</dialog><p>Two</p><button>Apply</button>`))).toBe("<p>One</p> <p>Two</p>");
  });
});
