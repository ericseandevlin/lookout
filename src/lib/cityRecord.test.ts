import { describe, expect, it } from "vitest";
import { cityRecordQuery, toCityRecordItem, wantsCityRecord } from "./cityRecord";
import { filterRfps, interleave, rfpFingerprint, rfpText } from "./samGov";

/** One City Record row, in the shape NYC Open Data returns. */
const row = (id: string, over: Record<string, unknown> = {}) => ({
  request_id: id,
  start_date: "2026-12-01T00:00:00.000",
  agency_name: "Design and Construction",
  type_of_notice_description: "Solicitation",
  category_description: "Services (other than human services)",
  short_title: "Website Redesign",
  selection_method_description: "Competitive Sealed Proposals",
  section_name: "Procurement",
  due_date: "2026-12-18T15:00:00.000",
  additional_description_1: "<p>The vendor\u001as team will redesign the site.</p>",
  ...over,
});

describe("City Record source (#272)", () => {
  it("is read when the geo answer names New York state or city", () => {
    expect(wantsCityRecord("New York State")).toBe(true);
    expect(wantsCityRecord("NYC and the tri-state area")).toBe(true);
    expect(wantsCityRecord(["Brooklyn"])).toBe(true);
    expect(wantsCityRecord("NY, NJ")).toBe(true);
    expect(wantsCityRecord("California")).toBe(false);
    expect(wantsCityRecord("Nationwide")).toBe(false);
    expect(wantsCityRecord(undefined)).toBe(false);
  });

  it("asks for open solicitations from the last 30 days", () => {
    const q = cityRecordQuery(new Date("2026-12-02T12:00:00Z"));
    expect(q.get("$where")).toContain("type_of_notice_description='Solicitation'");
    expect(q.get("$where")).toContain("start_date >= '2026-11-02'");
    expect(q.get("$where")).toContain("due_date >= '2026-12-02'");
  });

  it("maps a row to a board item with a prefixed ID and the notice's page", () => {
    const it = toCityRecordItem(row("20261124014"))!;
    expect(it).toMatchObject({
      noticeId: "nycr:20261124014",
      title: "Website Redesign",
      agency: "Design and Construction",
      url: "https://a856-cityrecord.nyc.gov/RequestDetail/20261124014",
      posted: "2026-12-01",
      due: "2026-12-18",
      stateCode: "NY",
      source: "nyc-city-record",
      summary: "The vendor's team will redesign the site.",
      value: null,
    });
    expect(rfpFingerprint(it)).toBe("nycr:20261124014");
    expect(rfpText(it)).toContain("Summary: The vendor's team");
  });

  it("drops requests for information and rows that don't parse", () => {
    expect(toCityRecordItem(row("1", { selection_method_description: "Request for Information" }))).toBeNull();
    expect(toCityRecordItem({ short_title: "No id" })).toBeNull();
  });

  it("goes through the same filters as SAM.gov notices", () => {
    const items = [row("1"), row("2", { due_date: "2026-11-01T00:00:00.000" }), row("3")].map(toCityRecordItem);
    const out = filterRfps(items, { today: "2026-12-02", known: new Set(["nycr:3"]), setAsides: [], states: new Set(["NY"]) });
    expect(out.map((i) => i.noticeId)).toEqual(["nycr:1"]);
    expect(filterRfps(items, { today: "2026-12-02", known: new Set(), setAsides: [], states: new Set(["NJ"]) })).toEqual([]);
  });

  it("interleaves sources so one can't fill every slot", () => {
    expect(interleave([["s1", "s2", "s3", "s4"], ["c1"]], 3)).toEqual(["s1", "c1", "s2"]);
    expect(interleave([[], ["c1", "c2"]], 5)).toEqual(["c1", "c2"]);
  });
});
