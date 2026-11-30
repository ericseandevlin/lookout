import { describe, expect, it } from "vitest";
import { cmpVersion, modalBlockedOn, releaseToShow, type Release } from "./releaseRules";

const rel = (version: string, date: string, kind: Release["kind"] = "minor"): Release => ({ version, name: "Cleaner drafts", date, kind, items: [{ text: "One line." }] });
const ALL = [rel("0.7.0", "2026-11-22", "major"), rel("0.7.1", "2026-12-04"), rel("0.7.2", "2026-12-11"), rel("0.7.3", "2026-12-18")];
const tester = { lastSeen: null, joinedAt: "2026-11-01T10:00:00.000Z" };

describe("cmpVersion", () => {
  it("orders by number, not by text", () => {
    expect(cmpVersion("0.7.10", "0.7.9")).toBeGreaterThan(0);
    expect(cmpVersion("0.7.1", "0.7.1")).toBe(0);
    expect(cmpVersion("0.6.9", "0.7.0")).toBeLessThan(0);
  });
});

describe("releaseToShow (#1950)", () => {
  it("shows a returning tester the minor release once it is out", () => {
    expect(releaseToShow(ALL, { ...tester, today: "2026-12-04" })?.version).toBe("0.7.1");
  });

  it("does not show a release before its date", () => {
    expect(releaseToShow(ALL, { ...tester, today: "2026-12-03" })).toBeNull();
  });

  it("stays closed in the next session, on any device, once the version is saved on the account", () => {
    // Session 1: nothing seen, so it shows. Closing saves "0.7.1" on the account.
    const first = releaseToShow(ALL, { ...tester, today: "2026-12-05" });
    expect(first?.version).toBe("0.7.1");
    // Session 2 reads the same account: nothing to show.
    expect(releaseToShow(ALL, { ...tester, lastSeen: first!.version, today: "2026-12-06" })).toBeNull();
  });

  it("shows only the newest when several minor releases were skipped", () => {
    expect(releaseToShow(ALL, { ...tester, lastSeen: "0.7.0", today: "2026-12-20" })?.version).toBe("0.7.3");
  });

  it("never opens for a major release, even an unseen one", () => {
    expect(releaseToShow([...ALL, rel("0.8.0", "2026-12-25", "major")], { ...tester, lastSeen: "0.7.3", today: "2026-12-26" })).toBeNull();
    expect(releaseToShow([rel("0.7.0", "2026-11-22", "major")], { ...tester, today: "2026-11-30" })).toBeNull();
  });

  it("never shows in a new account's first session", () => {
    expect(releaseToShow(ALL, { lastSeen: null, joinedAt: "2026-12-04T09:00:00.000Z", today: "2026-12-04" })).toBeNull();
    expect(releaseToShow(ALL, { lastSeen: null, joinedAt: "2026-12-10T09:00:00.000Z", today: "2026-12-10" })).toBeNull();
    // The next release after they joined does show.
    expect(releaseToShow(ALL, { lastSeen: null, joinedAt: "2026-12-10T09:00:00.000Z", today: "2026-12-11" })?.version).toBe("0.7.2");
  });
});

describe("modalBlockedOn (#1950)", () => {
  it("blocks the interview and an Auto-apply review", () => {
    expect(modalBlockedOn("/interview")).toBe(true);
    expect(modalBlockedOn("/apply/8a1f")).toBe(true);
  });

  it("allows the board, the Auto-apply list and settings", () => {
    for (const p of ["/finds", "/apply", "/settings", "/profile"]) expect(modalBlockedOn(p)).toBe(false);
  });
});
