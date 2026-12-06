import { describe, expect, it } from "vitest";
import { laRampQuery, toLaRampItem, wantsLaRamp } from "./laRamp";
import { filterRfps, rfpFingerprint, rfpText } from "./samGov";

/** One RAMP row, in the shape data.lacity.org returns. Times are UTC. */
const row = (id: string, over: Record<string, unknown> = {}) => ({
  rampid: id,
  title: "DPR-SECURITY-2026 - SECURITY SERVICES AT ESPERANZA HILLS REGIONAL PARK - Closing: 1/26/2027 2:00 PM",
  stagename: "Open",
  category: "Personal Services",
  type: "RFP - Request For Proposal",
  bidpost: "2026-12-04T03:30:00.000",
  closedate: "2026-12-18T01:00:00.000",
  department: "Recreation and Parks",
  url: { url: `https://www.rampla.org/s/opportunity-details?id=${id}` },
  ...over,
});

describe("LA RAMP source (#272)", () => {
  it("is read when the geo answer names Los Angeles or California", () => {
    expect(wantsLaRamp("Los Angeles")).toBe(true);
    expect(wantsLaRamp("LA County and Orange County")).toBe(true);
    expect(wantsLaRamp(["Long Beach"])).toBe(true);
    expect(wantsLaRamp("SoCal")).toBe(true);
    expect(wantsLaRamp("California")).toBe(true);
    expect(wantsLaRamp("CA, NV")).toBe(true);
    // Bare LA is Louisiana.
    expect(wantsLaRamp("LA, MS")).toBe(false);
    expect(wantsLaRamp("New York")).toBe(false);
    expect(wantsLaRamp("Nationwide")).toBe(false);
    expect(wantsLaRamp(undefined)).toBe(false);
  });

  it("asks for open and amended bids that haven't closed", () => {
    const q = laRampQuery(new Date("2026-12-04T12:00:00Z"));
    expect(q.get("$where")).toBe("stagename in ('Open', 'Amended') AND closedate >= '2026-12-04T12:00:00'");
    expect(q.get("$order")).toBe("bidpost DESC");
  });

  it("maps a row to a board item with a prefixed ID, LA dates and no closing time in the title", () => {
    const it = toLaRampItem(row("233366"))!;
    expect(it).toMatchObject({
      noticeId: "ramp:233366",
      title: "DPR-SECURITY-2026 - SECURITY SERVICES AT ESPERANZA HILLS REGIONAL PARK",
      agency: "Recreation and Parks",
      url: "https://www.rampla.org/s/opportunity-details?id=233366",
      // 03:30 UTC on the 4th is the evening of the 3rd in Los Angeles; 01:00 UTC on the 18th is 5pm on the 17th.
      posted: "2026-12-03",
      due: "2026-12-17",
      stateCode: "CA",
      type: "RFP - Request For Proposal, Personal Services",
      source: "la-ramp",
      value: null,
    });
    expect(rfpFingerprint(it)).toBe("ramp:233366");
    expect(rfpText(it)).toContain("Place of performance: Los Angeles, CA");
  });

  it("reads RAMP's 'None' as empty and keeps links on rampla.org", () => {
    const it = toLaRampItem(row("1", { type: "None", category: "None", department: null, url: { url: "https://evil.example/x" } }))!;
    expect(it).toMatchObject({ type: "", agency: "City of Los Angeles", url: "https://www.rampla.org/s/" });
  });

  it("drops requests for information and rows that don't parse", () => {
    expect(toLaRampItem(row("1", { type: "RFI - Request for Information" }))).toBeNull();
    expect(toLaRampItem({ title: "No id" })).toBeNull();
  });

  it("goes through the same filters as SAM.gov notices", () => {
    const items = [row("1"), row("2", { closedate: "2026-11-01T20:00:00.000" }), row("3")].map(toLaRampItem);
    const out = filterRfps(items, { today: "2026-12-04", known: new Set(["ramp:3"]), setAsides: [], states: new Set(["CA"]) });
    expect(out.map((i) => i.noticeId)).toEqual(["ramp:1"]);
    expect(filterRfps(items, { today: "2026-12-04", known: new Set(), setAsides: [], states: new Set(["NY"]) })).toEqual([]);
  });
});
