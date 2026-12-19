import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

/** Walkthrough 12-19 (#2349). */
describe("walkthrough 12-19", () => {
  it("a refused profile save clears the old Saved at line", () => {
    expect(read("./Profile.tsx")).toContain("if (!(await saveProfile())) return setSavedAt(null);");
  });

  it("the interviewer never re-asks a topic the person said they haven't done, and answers a question that came with it", () => {
    // Seen: "I never did food. Why does that matter, and will employers see what I tell you here?" got no answer,
    // and the next question from the review page asked about food safety again.
    const iv = read("../lib/interview/interviewer.ts");
    expect(iv).toContain('that topic is closed: never ask about it again in any words, even when it is a priority keyword');
    expect(iv).toContain("If that answer also asks you something, answer it first");
  });

  it("the EEO note names the menu the sidebar shows", () => {
    expect(read("./review/EeoSection.tsx")).toContain("Search profile › Application answers</Link>");
  });

  it("the Add a posting help says what the card says", () => {
    const doc = read("../../content/docs/add-a-posting.md");
    expect(doc).toContain("**Posting added to your board.**");
    expect(doc).toContain("**That page is gone. The posting may have closed.**");
    expect(read("../lib/agent/runOutcome.ts")).toContain('title: "Posting added to your board"');
  });
});
