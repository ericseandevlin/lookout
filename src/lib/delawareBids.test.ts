import { describe, expect, it } from "vitest";
import { delawareBidsQuery, toDelawareBidItem, wantsDelawareBids } from "./delawareBids";
import { filterRfps, rfpFingerprint, rfpText } from "./samGov";

/** One Delaware row, in the shape data.delaware.gov returns. */
const row = (id: string, over: Record<string, unknown> = {}) => ({
  contractnumber: id,
  contracttitle: "State of Delaware ACFR and Related Audits",
  opendate: "2026-11-17T00:00:00.000",
  deadlinedate: "2027-01-04T00:00:00.000",
  agencycode: "AOA",
  unspsc: "8411;9315",
  bidurl: { url: "https://mmp.delaware.gov/Bids/Details/9406" },
  count: "1",
  ...over,
});

describe("Delaware Bids source (#272)", () => {
  it("is read when the geo answer names Delaware", () => {
    expect(wantsDelawareBids("Delaware")).toBe(true);
    expect(wantsDelawareBids("DE, MD, PA")).toBe(true);
    expect(wantsDelawareBids("New York")).toBe(false);
    expect(wantsDelawareBids("Nationwide")).toBe(false);
    expect(wantsDelawareBids(undefined)).toBe(false);
  });

  it("asks for bids whose deadline hasn't passed", () => {
    const q = delawareBidsQuery(new Date("2026-12-04T12:00:00Z"));
    expect(q.get("$where")).toBe("deadlinedate >= '2026-12-04'");
  });

  it("maps a row to a board item with a prefixed ID, the agency's name and the bid's page", () => {
    const it = toDelawareBidItem(row("AOA27-CFPA01-ACFR"))!;
    expect(it).toMatchObject({
      noticeId: "de:AOA27-CFPA01-ACFR",
      title: "State of Delaware ACFR and Related Audits",
      agency: "Delaware Auditor of Accounts",
      url: "https://mmp.delaware.gov/Bids/Details/9406",
      posted: "2026-11-17",
      due: "2027-01-04",
      stateCode: "DE",
      source: "delaware-bids",
      value: null,
    });
    expect(rfpFingerprint(it)).toBe("de:AOA27-CFPA01-ACFR");
    expect(rfpText(it)).toContain("Summary: Contract number AOA27-CFPA01-ACFR. UNSPSC 8411, 9315.");
  });

  it("names an unknown agency by its code and keeps links on the state's site", () => {
    const it = toDelawareBidItem(row("X1", { agencycode: "ZZZ", unspsc: null, bidurl: { url: "http://example.com/x" } }))!;
    expect(it).toMatchObject({ agency: "State of Delaware (ZZZ)", url: "https://mmp.delaware.gov/Bids/" });
    expect(it.summary).toBeUndefined();
  });

  it("drops rows that don't parse", () => {
    expect(toDelawareBidItem({ contracttitle: "No number" })).toBeNull();
  });

  it("goes through the same filters as SAM.gov notices", () => {
    const items = [row("1"), row("2", { deadlinedate: "2026-12-01T00:00:00.000" }), row("3")].map(toDelawareBidItem);
    const out = filterRfps(items, { today: "2026-12-04", known: new Set(["de:3"]), setAsides: [], states: new Set(["DE"]) });
    expect(out.map((i) => i.noticeId)).toEqual(["de:1"]);
  });
});
