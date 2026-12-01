import { describe, expect, it } from "vitest";
import { keepRfps, naicsCodes, rfpText, samDate, samQueries, setAsideCodes, statesIn, toRfpItem } from "./samGov";

const rec = (over: Record<string, unknown> = {}) => ({
  noticeId: "abc123",
  title: "Event Production Services ",
  fullParentPathName: "GENERAL SERVICES ADMINISTRATION.PUBLIC BUILDINGS SERVICE.PBS R2",
  postedDate: "2026-11-01",
  type: "Combined Synopsis/Solicitation",
  typeOfSetAside: "WOSB",
  typeOfSetAsideDescription: "Women-Owned Small Business (WOSB) Program Set-Aside (FAR 19.15)",
  responseDeadLine: "2026-11-20T17:00:00-05:00",
  naicsCode: "561920",
  active: "Yes",
  award: null,
  placeOfPerformance: { city: { name: "New York" }, state: { code: "NY" } },
  uiLink: "https://sam.gov/opp/abc123/view",
  ...over,
});

describe("query building (#272)", () => {
  it("pulls six-digit NAICS codes, three at most", () => {
    expect(naicsCodes("561920, 711310; 561910 and 541611")).toEqual(["561920", "711310", "561910"]);
    expect(naicsCodes("event production")).toEqual([]);
  });
  it("maps certifications to set-aside codes", () => {
    expect(setAsideCodes(["8(a)", "WOSB", "Small business"])).toEqual(["8A", "SBA", "SBP", "WOSB"]);
    expect(setAsideCodes("SDVOSB and HUBZone")).toEqual(["SDVOSB", "VSA", "VSS", "SBA", "SBP", "HZ"]);
    expect(setAsideCodes("Small business")).toEqual(["SBA", "SBP"]);
    expect(setAsideCodes("8a")).toEqual(["8A", "SBA", "SBP"]);
    expect(setAsideCodes("")).toEqual([]);
  });
  it("does not read a stray 8 as 8(a)", () => {
    expect(setAsideCodes("8 attorneys, no certifications")).toEqual([]);
  });
  it("asks for the last 30 days, one call per code", () => {
    const now = new Date("2026-11-07T12:00:00Z");
    expect(samDate(now)).toBe("11/07/2026");
    const q = samQueries({ naics: "561920, 711310" }, now);
    expect(q.map((p) => p.get("ncode"))).toEqual(["561920", "711310"]);
    expect(q[0].get("postedFrom")).toBe("10/08/2026");
    expect(q[0].get("ptype")).toBe("o,k,p");
    expect(samQueries({}, now)).toHaveLength(1);
    expect(samQueries({}, now)[0].has("ncode")).toBe(false);
  });
});

describe("geographies (#272)", () => {
  it("reads states from codes, names and regions", () => {
    expect([...statesIn("NY, NJ and CT")]).toEqual(["NY", "NJ", "CT"]);
    expect([...statesIn("New York City metro and northern New Jersey")]).toEqual(["NY", "NJ"]);
    expect([...statesIn("Northeast")].sort()).toEqual(["CT", "MA", "ME", "NH", "NJ", "NY", "PA", "RI", "VT"]);
    expect(statesIn("Texas, plus remote work nationwide")).toEqual(new Set());
    expect(statesIn("Anywhere")).toEqual(new Set());
    expect(statesIn("")).toEqual(new Set());
  });
  it("does not read words as codes, cities as states, or one state as its region", () => {
    expect(statesIn("NY or PA")).toEqual(new Set(["NY", "PA"]));
    expect([...statesIn("WA, OR and ID")]).toEqual(["WA", "OR", "ID"]);
    expect(statesIn("Atlanta and Indianapolis only")).toEqual(new Set());
    expect(statesIn("South Carolina only")).toEqual(new Set(["SC"]));
    expect(statesIn("My metro area only")).toEqual(new Set());
  });
  it("keeps notices in the states the geo answer names, wherever the place is missing", () => {
    const opts = { today: "2026-11-07", known: new Set<string>(), setAsides: ["WOSB"], states: statesIn("New York and New Jersey") };
    const list = [
      rec(),
      rec({ noticeId: "ca", placeOfPerformance: { city: { name: "San Diego" }, state: { code: "CA" } } }),
      rec({ noticeId: "nj", placeOfPerformance: { city: { name: "Newark" }, state: { code: "NJ" } } }),
      rec({ noticeId: "nowhere", placeOfPerformance: null }),
    ];
    expect(toRfpItem(rec())?.stateCode).toBe("NY");
    expect(keepRfps(list, opts).map((i) => i.noticeId)).toEqual(["abc123", "nj", "nowhere"]);
    // No geo answer, or a nationwide one: every place stays.
    const anywhere = { today: "2026-11-07", known: new Set<string>(), setAsides: ["WOSB"] };
    expect(keepRfps(list, anywhere)).toHaveLength(4);
    expect(keepRfps(list, { ...anywhere, states: statesIn("Nationwide") })).toHaveLength(4);
  });
});

describe("mapping and filtering", () => {
  it("maps a record to a board item", () => {
    expect(toRfpItem(rec())).toMatchObject({ noticeId: "abc123", title: "Event Production Services", agency: "Public Buildings Service", due: "2026-11-20", place: "New York, NY", value: null, naics: "561920" });
    expect(toRfpItem(rec({ award: { amount: "250000.00" } }))?.value).toBe(250000);
    expect(toRfpItem(rec({ uiLink: "javascript:alert(1)" }))?.url).toBe("https://sam.gov/opp/abc123/view");
    expect(toRfpItem({ title: "no id" })).toBeNull();
  });
  it("keeps open notices the business can bid on", () => {
    const opts = { today: "2026-11-07", known: new Set<string>(), setAsides: ["WOSB"] };
    const list = [
      rec(),
      rec({ noticeId: "past", responseDeadLine: "2026-11-01" }),
      rec({ noticeId: "8a", typeOfSetAside: "8A" }),
      rec({ noticeId: "open", typeOfSetAside: null, typeOfSetAsideDescription: null }),
      rec({ noticeId: "inactive", active: "No" }),
      rec(),
    ];
    expect(keepRfps(list, opts).map((i) => i.noticeId)).toEqual(["abc123", "open"]);
    expect(keepRfps(list, { ...opts, known: new Set(["abc123"]) }).map((i) => i.noticeId)).toEqual(["open"]);
  });
  it("opens small business, sole source and veteran set-asides to the programs that qualify (#489)", () => {
    const list = ["SBA", "SBP", "8AN", "SDVOSBS", "VSA", "HZS", "EDWOSB", "ISBEE"].map((c) => rec({ noticeId: c, typeOfSetAside: c }));
    const keep = (certs: string) => keepRfps(list, { today: "2026-11-07", known: new Set(), setAsides: setAsideCodes(certs) }).map((i) => i.noticeId);
    expect(keep("8(a)")).toEqual(["SBA", "SBP", "8AN"]);
    expect(keep("SDVOSB")).toEqual(["SBA", "SBP", "SDVOSBS", "VSA"]);
    expect(keep("HUBZone")).toEqual(["SBA", "SBP", "HZS"]);
    expect(keep("WOSB")).toEqual(["SBA", "SBP"]);
    expect(keep("")).toEqual([]);
  });
  it("writes the scorer's text from facts only", () => {
    const t = rfpText(toRfpItem(rec())!);
    expect(t).toContain("Set-aside: Women-Owned");
    expect(t).toContain("Value: (not posted)");
  });
});
