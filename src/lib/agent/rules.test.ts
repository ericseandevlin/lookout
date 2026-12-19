import { describe, expect, it } from "vitest";
import { applyRules, bareCompany, bracketFingerprint, jobSiteQuery, codedPlaceFingerprint, commaStateFingerprint, remoteFingerprint, spacedStateFingerprint, ownRegionTitleFingerprint, fingerprint, formFingerprint, pairFingerprint, reqFingerprint, typeFingerprint, uxFingerprint, fullTitle, hiddenByFloor, jobPageUrl, leadingModeFingerprint, legacyFingerprint, modeBeforeFingerprint, onePlaceFingerprint, looseModeFingerprint, listPage, metroAreaFingerprint, noDashes, normUrl, placedTitleFingerprint, placeId, placesDiffer, rankOnlyFingerprint, region, remoteFirst, suffixedFingerprint, unspelledCityFingerprint, unspelledFingerprint, usFormFingerprint, withTheFingerprint } from "./rules";
import { jobKey } from "@/lib/extension/match";

const base = { score: 5, reasonsMatch: ["Director title"], reasonsGap: [], locationFit: true, dealbreaker: false, compMin: 140000, compMax: 160000 };

describe("applyRules", () => {
  it("keeps the model score when no rule fires", () => {
    expect(applyRules(base, 120000)?.score).toBe(5);
  });
  it("caps at 3 and explains when the range tops out below the floor", () => {
    const r = applyRules({ ...base, compMin: 90000, compMax: 95000 }, 120000)!;
    expect(r.score).toBe(3);
    expect(r.reasonsGap[0]).toMatch(/below your floor/);
  });
  it("adds the floor reason when a gap names a floor that isn't pay (#2368)", () => {
    for (const g of ["Role is on the factory floor", "Shop floor experience required", "Floor plan design, not product"]) {
      const r = applyRules({ ...base, compMin: 90000, compMax: 95000, reasonsGap: [g] }, 120000)!;
      expect(r.score).toBe(3);
      expect(r.reasonsGap[0]).toMatch(/below your floor/);
    }
  });
  it("keeps the model's own floor reason when it is about pay (#2368)", () => {
    for (const g of ["Pay is below your floor", "Range tops out under the $120K floor", "Salary under floor", "Top of range below your floor"]) {
      expect(applyRules({ ...base, compMin: 90000, compMax: 95000, reasonsGap: [g] }, 120000)!.reasonsGap).toEqual([g]);
    }
  });
  it("treats a lone starting pay under the floor as the top of the range (#877)", () => {
    const r = applyRules({ ...base, compMin: 150000, compMax: null }, 180000)!;
    expect(r.score).toBe(3);
    expect(r.reasonsGap[0]).toMatch(/below your floor/);
    expect(applyRules({ ...base, compMin: 190000, compMax: null }, 180000)!.score).toBe(5);
  });
  it("does not penalize missing comp, only notes it", () => {
    const r = applyRules({ ...base, compMin: null, compMax: null }, 120000)!;
    expect(r.score).toBe(5);
    expect(r.reasonsGap).toContain("No comp posted");
  });
  it("still notes missing comp when a gap only mentions company or payments (#658)", () => {
    for (const g of ["Company is early stage", "Competitive market for this title", "Needs payments experience"]) {
      expect(applyRules({ ...base, compMin: null, compMax: null, reasonsGap: [g] }, null)!.reasonsGap).toContain("No comp posted");
    }
  });
  it("doesn't repeat missing comp when a gap already says it", () => {
    for (const g of ["Pay isn't listed", "No salary range given", "Comp not posted", "Compensation unknown"]) {
      expect(applyRules({ ...base, compMin: null, compMax: null, reasonsGap: [g] }, null)!.reasonsGap).toEqual([g]);
    }
  });
  it("caps at 3 outside preferred locations", () => {
    expect(applyRules({ ...base, locationFit: false }, null)!.score).toBe(3);
  });
  it("drops dealbreakers", () => {
    expect(applyRules({ ...base, dealbreaker: true }, null)).toBeNull();
  });
  it("never goes below 1 or above 5", () => {
    expect(applyRules({ ...base, score: 9 }, null)!.score).toBe(5);
    expect(applyRules({ ...base, score: 0 }, null)!.score).toBe(1);
  });
});

describe("dedupe keys", () => {
  it("fingerprints ignore case, punctuation and parentheticals", () => {
    expect(fingerprint("Tishman Speyer", "Director of Banquets", "Rockefeller Center, NY")).toBe(
      fingerprint("tishman speyer", "Director of Banquets (Rainbow Room)", "Rockefeller Center"),
    );
  });
  it("keeps the fingerprints of Latin-script postings stored before #1075", () => {
    // "Director of" keys as "Director" since #1913; the key from before it still holds the old value, and baseKey looks it up.
    expect(rankOnlyFingerprint("Tishman Speyer", "Director of Banquets", "Rockefeller Center, NY")).toBe("17ef17fd57dd4d6761d52d8fa79b4c4684a3352d");
    expect(legacyFingerprint("Café Société", "Sous-Chef (Nuit)", "Montréal, QC")).toBe("e82bc15d03229e2083e76c1f412fdc15adb57778");
    expect(legacyFingerprint("Tishman Speyer", "Director of Banquets", "Rockefeller Center, NY")).toBe("17ef17fd57dd4d6761d52d8fa79b4c4684a3352d");
  });
  it("keys an accented Latin name like its plain spelling (#1269)", () => {
    expect(fingerprint("Café Société", "Sous-Chef", "Montréal, QC")).toBe(fingerprint("Cafe Societe", "Sous-Chef", "Montreal"));
    expect(fingerprint("L'Oréal", "Designer", "Paris")).toBe(fingerprint("L'Oreal", "Designer", "Paris"));
    // One é character, or e plus a combining acute.
    expect(fingerprint("Acme", "Designer", "Montr\u00e9al")).toBe(fingerprint("Acme", "Designer", "Montre\u0301al"));
    expect(fingerprint("Ørsted", "Designer", "København")).toBe(fingerprint("Orsted", "Designer", "Kobenhavn"));
    expect(fingerprint("Acme", "Designer", "Düsseldorf")).toBe(fingerprint("Acme", "Designer", "Dusseldorf"));
    expect(fingerprint("Acme", "Designer", "Straße")).toBe(fingerprint("Acme", "Designer", "Strasse"));
    expect(fingerprint("Acme", "Designer", "Montréal")).not.toBe(legacyFingerprint("Acme", "Designer", "Montréal"));
    expect(fingerprint("Acme", "Designer", "Montreal")).toBe(legacyFingerprint("Acme", "Designer", "Montreal"));
  });
  it("keys a company without its legal form, so 'Acme, Inc.' and 'Acme' are one job (#1645)", () => {
    const k = (c: string) => fingerprint(c, "Senior Product Designer", "New York, NY");
    for (const c of ["Acme Inc.", "Acme, Inc.", "ACME INC", "Acme LLC", "Acme, L.L.C.", "Acme Ltd", "Acme Limited", "Acme Corp.", "Acme Corporation", "Acme Co.", "Acme GmbH", "Acme PLC", "Acme AG", "Acme S.A.", "Acme B.V.", "Acme Pty Ltd"]) expect(k(c)).toBe(k("Acme"));
    expect(bareCompany("Procter & Gamble Co.")).toBe("Procter & Gamble");
    // Not a legal form at the end, or nothing left without it.
    expect(bareCompany("Acme Co-op")).toBe("Acme Co-op");
    expect(bareCompany("Limited Brands")).toBe("Limited Brands");
    expect(bareCompany("Incorporated")).toBe("Incorporated");
    expect(bareCompany("Agco")).toBe("Agco");
    expect(k("Acme Labs")).not.toBe(k("Acme"));
    // The key from before #1645 keeps the legal form, and is the same as the new one for a bare name.
    expect(suffixedFingerprint("Acme, Inc.", "Designer", "Paris")).not.toBe(fingerprint("Acme, Inc.", "Designer", "Paris"));
    expect(suffixedFingerprint("Acme", "Designer", "Paris")).toBe(fingerprint("Acme", "Designer", "Paris"));
    expect(legacyFingerprint("Acme, Inc.", "Designer", "Paris")).toBe(suffixedFingerprint("Acme, Inc.", "Designer", "Paris"));
  });
  it("reads 'Sr.', 'Sr' and 'Snr' as senior and 'Jr.' as junior in the title (#1828)", () => {
    const k = (t: string) => fingerprint("Acme", t, "New York, NY");
    for (const t of ["Sr. Product Designer", "Sr Product Designer", "SR. PRODUCT DESIGNER", "Snr Product Designer", "Sr.Product Designer"]) expect(k(t), t).toBe(k("Senior Product Designer"));
    expect(k("Product Designer, Sr.")).toBe(k("Product Designer, Senior"));
    expect(k("Jr. Designer")).toBe(k("Junior Designer"));
    // Only a whole word: "Srinivasan" and "Jrnl" stay as they are, and senior stays apart from junior.
    expect(k("Srinivasan Designer")).not.toBe(k("Senior inivasan Designer"));
    expect(k("Sr. Designer")).not.toBe(k("Jr. Designer"));
    // The key from before #1828 keeps "sr", and is the same as the new one for a title without it.
    expect(unspelledFingerprint("Acme", "Sr. Product Designer", "New York, NY")).not.toBe(k("Sr. Product Designer"));
    expect(unspelledFingerprint("Acme, Inc.", "Product Designer", "New York, NY")).toBe(fingerprint("Acme, Inc.", "Product Designer", "New York, NY"));
    // The older keys are frozen: they never spell the rank out.
    expect(suffixedFingerprint("Acme", "Sr. Product Designer", "New York, NY")).toBe(unspelledFingerprint("Acme", "Sr. Product Designer", "New York, NY"));
  });
  it("keys a company without a legal form from outside the US too (#1831)", () => {
    const k = (c: string) => fingerprint(c, "Senior Product Designer", "New York, NY");
    for (const c of ["Acme Pvt Ltd", "Acme Pvt. Ltd.", "Acme Private Limited", "Acme Pte. Ltd.", "Acme & Co.", "Acme and Company", "Acme SE", "Acme N.V.", "Acme NV", "Acme AB", "Acme Oy", "Acme Oyj", "Acme A/S", "Acme SAS", "Acme S.A.S.", "Acme S.p.A.", "Acme S.r.l.", "Acme SRL", "Acme S.L.", "Acme Ltda", "Acme K.K.", "Acme Sdn Bhd", "Acme GmbH & Co. KG"]) expect(k(c), c).toBe(k("Acme"));
    expect(bareCompany("Acme & Co.")).toBe("Acme");
    expect(bareCompany("Procter & Gamble Co.")).toBe("Procter & Gamble");
    // A form that is also a word stays unless it has its dots, and "Private" stays without "Limited" after it.
    expect(bareCompany("Acme Spa")).toBe("Acme Spa");
    expect(bareCompany("Acme Private")).toBe("Acme Private");
    expect(bareCompany("Acme Bros")).toBe("Acme Bros");
    expect(bareCompany("Base")).toBe("Base");
    expect(k("Acme Labs AB")).not.toBe(k("Acme"));
    // The key from before #1831 keeps the newer forms, and is the same as the new one for a company with none of them.
    expect(usFormFingerprint("Acme Pvt Ltd", "Designer", "Paris")).not.toBe(fingerprint("Acme Pvt Ltd", "Designer", "Paris"));
    expect(usFormFingerprint("Acme, Inc.", "Sr. Designer", "Paris")).toBe(fingerprint("Acme, Inc.", "Sr. Designer", "Paris"));
    // The keys before it are frozen too.
    expect(unspelledFingerprint("Acme Pvt Ltd", "Designer", "Paris")).toBe(usFormFingerprint("Acme Pvt Ltd", "Designer", "Paris"));
    expect(unspelledFingerprint("Acme, Inc.", "Designer", "Paris")).toBe(fingerprint("Acme", "Designer", "Paris"));
  });
  it("keys one city written two common ways as one place (#1830)", () => {
    const k = (l: string) => fingerprint("Acme", "Senior Product Designer", l);
    for (const l of ["New York City, NY", "New York City", "NYC", "NYC, NY", "nyc"]) expect(k(l), l).toBe(k("New York, NY"));
    expect(k("St. Louis, MO")).toBe(k("Saint Louis, MO"));
    expect(k("St Paul, MN")).toBe(k("Saint Paul, MN"));
    expect(k("Ft. Lauderdale, FL")).toBe(k("Fort Lauderdale, FL"));
    expect(k("Mt. Vernon, NY")).toBe(k("Mount Vernon, NY"));
    expect(k("Washington D.C.")).toBe(k("Washington, DC"));
    expect(k("Washington DC")).toBe(k("Washington, DC"));
    // The short forms only as the city's first word, and other cities stay apart.
    expect(k("East St. Louis, IL")).not.toBe(k("East Saint Louis, IL"));
    expect(k("Stamford, CT")).toBe(unspelledCityFingerprint("Acme", "Senior Product Designer", "Stamford, CT"));
    expect(k("New York Mills, MN")).not.toBe(k("New York, NY"));
    expect(k("Washington Crossing, PA")).not.toBe(k("Washington, DC"));
    // The key from before #1830 keeps the city as written, and is the same as the new one for a city with no other spelling.
    expect(unspelledCityFingerprint("Acme", "Designer", "NYC")).not.toBe(fingerprint("Acme", "Designer", "NYC"));
    expect(unspelledCityFingerprint("Acme Pvt Ltd", "Sr. Designer", "Paris")).toBe(fingerprint("Acme Pvt Ltd", "Sr. Designer", "Paris"));
    // The keys before it are frozen too.
    for (const old of [usFormFingerprint, unspelledFingerprint, suffixedFingerprint, legacyFingerprint]) expect(old("Acme", "Designer", "NYC")).not.toBe(fingerprint("Acme", "Designer", "NYC"));
  });
  it("reads 'VP', 'Mgr', 'Dir', an 'of' after the role and 'II' the same as their other spellings (#1913)", () => {
    const k = (t: string) => fingerprint("Acme", t, "New York, NY");
    for (const t of ["VP of Design", "VP, Design", "V.P. Design", "Vice President of Design", "Vice President, Design"]) expect(k(t), t).toBe(k("VP, Design"));
    expect(k("Head of Design")).toBe(k("Head, Design"));
    expect(k("Director of Product Design")).toBe(k("Director, Product Design"));
    expect(k("Dir. of Design")).toBe(k("Director of Design"));
    expect(k("Sr. Director of Design")).toBe(k("Senior Director, Design"));
    expect(k("Mgr, Design")).toBe(k("Manager, Design"));
    expect(k("Design Mgr")).toBe(k("Design Manager"));
    expect(k("SVP, Design")).toBe(k("Senior Vice President of Design"));
    expect(k("Sr. VP, Design")).toBe(k("SVP, Design"));
    expect(k("EVP, Product")).toBe(k("Executive Vice President, Product"));
    expect(k("AVP, UX")).toBe(k("Assistant Vice President, UX"));
    for (const [r, n] of [["I", "1"], ["II", "2"], ["III", "3"], ["IV", "4"]]) expect(k(`Product Designer ${r}`), r).toBe(k(`Product Designer ${n}`));
    // Other levels and roles stay apart, and "of" stays where it isn't right after the leading role.
    expect(k("Product Designer I")).not.toBe(k("Product Designer II"));
    expect(k("VP, Design")).not.toBe(k("SVP, Design"));
    expect(k("Director of Design")).not.toBe(k("Design Director"));
    expect(k("Designer of Things")).not.toBe(k("Designer Things"));
    expect(k("Chief of Staff")).not.toBe(k("Chief Staff"));
    // The key from before #1913 spells out only "Sr." and "Jr.", and is the same as the new one for a title with none of the newer forms.
    expect(rankOnlyFingerprint("Acme", "VP of Design", "NYC")).not.toBe(fingerprint("Acme", "VP of Design", "NYC"));
    expect(rankOnlyFingerprint("Acme Pvt Ltd", "Sr. Designer", "NYC")).toBe(fingerprint("Acme Pvt Ltd", "Sr. Designer", "NYC"));
    // The keys before it are frozen too.
    expect(unspelledCityFingerprint("Acme", "VP of Design", "Paris")).toBe(rankOnlyFingerprint("Acme", "VP of Design", "Paris"));
    for (const old of [usFormFingerprint, unspelledFingerprint, suffixedFingerprint, legacyFingerprint]) expect(old("Acme", "VP of Design", "Paris")).not.toBe(fingerprint("Acme", "VP of Design", "Paris"));
  });
  it("keys a company with a leading 'The' like the same name without it (#1914)", () => {
    const k = (c: string) => fingerprint(c, "Senior Product Designer", "New York, NY");
    expect(k("The Home Depot")).toBe(k("Home Depot"));
    expect(k("the new york times")).toBe(k("New York Times"));
    expect(k("THE Knot")).toBe(k("Knot"));
    expect(k("The Walt Disney Company")).toBe(k("Walt Disney"));
    expect(k("The Acme Co., Inc.")).toBe(k("Acme"));
    // Only "The" as its own first word: "Theorem" and "Thermo Fisher" keep theirs, and "The" alone stays a name.
    expect(k("Theorem")).not.toBe(k("orem"));
    expect(k("Thermo Fisher")).not.toBe(k("rmo Fisher"));
    expect(k("The")).not.toBe(k(""));
    expect(k("Acme The Studio")).not.toBe(k("Acme Studio"));
    // The key from before #1914 keeps the "The", and is the same as the new one for a company without it.
    expect(withTheFingerprint("The Home Depot", "Designer", "NYC")).not.toBe(fingerprint("The Home Depot", "Designer", "NYC"));
    expect(withTheFingerprint("Acme Pvt Ltd", "VP of Design", "NYC")).toBe(fingerprint("Acme Pvt Ltd", "VP of Design", "NYC"));
    // The keys before it are frozen too.
    for (const old of [rankOnlyFingerprint, unspelledCityFingerprint, usFormFingerprint, unspelledFingerprint, suffixedFingerprint, legacyFingerprint]) expect(old("The Home Depot", "Designer", "Paris")).not.toBe(fingerprint("The Home Depot", "Designer", "Paris"));
  });
  it("keys a title that ends in its own city or work mode like the title alone (#1915)", () => {
    const k = (t: string, l = "New York, NY") => fingerprint("Acme", t, l);
    const plain = k("Senior Product Designer");
    for (const t of ["Senior Product Designer - New York", "Senior Product Designer – New York", "Senior Product Designer — New York", "Senior Product Designer | New York", "Senior Product Designer, New York", "Senior Product Designer - New York, NY", "Senior Product Designer - NYC", "Senior Product Designer - Remote", "Senior Product Designer, Hybrid", "Senior Product Designer (Payments) - New York"]) expect(k(t), t).toBe(plain);
    expect(k("Staff Designer | London", "London, United Kingdom")).toBe(k("Staff Designer", "London, United Kingdom"));
    expect(k("Product Designer - Remote US", "Remote, US")).toBe(k("Product Designer", "Remote, US"));
    expect(k("Sr. Designer - St. Louis", "Saint Louis, MO")).toBe(k("Senior Designer", "Saint Louis, MO"));
    // A rest that isn't the place stays: another team, another city, a hyphenated word, or the title being only a place.
    expect(k("Senior Product Designer, Payments")).not.toBe(plain);
    expect(k("Senior Product Designer - Growth")).not.toBe(plain);
    expect(k("Senior Product Designer - Boston")).not.toBe(plain);
    expect(k("Senior Designer, New York Times")).not.toBe(k("Senior Designer"));
    expect(k("Front-End Designer", "End, NY")).not.toBe(k("Front", "End, NY"));
    expect(k("- New York")).not.toBe(k(""));
    // The key from before #1915 keeps the place in the title, and is the same as the new one for a title without it.
    expect(placedTitleFingerprint("Acme", "Designer - New York", "New York, NY")).not.toBe(fingerprint("Acme", "Designer - New York", "New York, NY"));
    expect(placedTitleFingerprint("The Home Depot", "VP of Design", "NYC")).toBe(fingerprint("The Home Depot", "VP of Design", "NYC"));
    // The keys before it are frozen too.
    for (const old of [withTheFingerprint, rankOnlyFingerprint, unspelledCityFingerprint, usFormFingerprint, unspelledFingerprint, suffixedFingerprint, legacyFingerprint]) expect(old("Acme", "Designer - Paris", "Paris")).not.toBe(fingerprint("Acme", "Designer - Paris", "Paris"));
  });
  it("keeps a team or a kind of work beside a work mode in the title (#2056)", () => {
    const k = (t: string, l = "Remote") => fingerprint("Acme", t, l);
    expect(k("Senior Product Designer, Growth - Remote")).not.toBe(k("Senior Product Designer, Payments - Remote"));
    expect(k("Senior Product Designer, Growth - Remote")).toBe(k("Senior Product Designer, Growth"));
    expect(k("Product Designer - Growth - Remote")).not.toBe(k("Product Designer"));
    expect(k("Software Engineer - Remote Sensing", "Denver, CO")).not.toBe(k("Software Engineer", "Denver, CO"));
    expect(k("Product Designer, Hybrid Cloud", "Armonk, NY")).not.toBe(k("Product Designer", "Armonk, NY"));
    // A place or a word about the mode still goes with it.
    for (const t of ["Product Designer - Remote US", "Product Designer - US Remote", "Product Designer - EMEA Remote", "Product Designer - Remote First", "Product Designer - Fully Remote", "Product Designer - Remote, Canada", "Product Designer - New York Remote"])
      expect(k(t), t).toBe(k("Product Designer"));
    // Stored under the key from before, a posting is still found by it.
    expect(looseModeFingerprint("Acme", "Senior Product Designer, Growth - Remote", "Remote")).toBe(k("Senior Product Designer"));
    expect(looseModeFingerprint("Acme", "Senior Product Designer - Remote", "Remote")).toBe(k("Senior Product Designer - Remote"));
  });
  it("keys a metro area like its city (#2298)", () => {
    const k = (l: string) => fingerprint("Acme", "Senior Product Designer", l);
    for (const [metro, city] of [
      ["New York City Metropolitan Area", "New York, NY"],
      ["New York Metropolitan Area", "New York, NY"],
      ["Greater Boston", "Boston, MA"],
      ["Greater Seattle Area", "Seattle, WA"],
      ["San Francisco Bay Area", "San Francisco, CA"],
      ["Los Angeles Metropolitan Area", "Los Angeles, CA"],
      ["Boston Metro", "Boston, MA"],
      ["Atlanta Metro Area", "Atlanta, GA"],
      ["Dallas Metroplex", "Dallas, TX"],
      ["Greater Toronto Area, Canada", "Toronto, ON"],
      ["Greater St. Louis", "Saint Louis, MO"],
    ])
      expect(k(metro), metro).toBe(k(city));
    // A title that ends in its city still drops it beside a metro area.
    expect(fingerprint("Acme", "Designer - New York", "New York City Metropolitan Area")).toBe(fingerprint("Acme", "Designer", "New York, NY"));
    // Only whole words at the ends: other cities and a bare "Bay Area" or "Greater" stay as they are.
    expect(k("Bay Area")).not.toBe(k("Bay"));
    expect(k("Greater")).not.toBe(k(""));
    expect(k("Greater Boston")).not.toBe(k("Greater Manchester"));
    expect(k("Metropolis, IL")).not.toBe(k("Polis, IL"));
    expect(k("Areaville")).not.toBe(k("Ville"));
    // The key from before #2298 keeps the metro area, and is the same as the new one for a city without it.
    expect(metroAreaFingerprint("Acme", "Designer", "Greater Boston")).not.toBe(fingerprint("Acme", "Designer", "Greater Boston"));
    expect(metroAreaFingerprint("The Home Depot", "Designer - NYC", "NYC")).toBe(fingerprint("The Home Depot", "Designer - NYC", "NYC"));
    // The keys before it are frozen too.
    for (const old of [looseModeFingerprint, placedTitleFingerprint, withTheFingerprint, rankOnlyFingerprint, unspelledCityFingerprint, usFormFingerprint, unspelledFingerprint, suffixedFingerprint, legacyFingerprint])
      expect(old("Acme", "Designer", "Greater Boston")).not.toBe(fingerprint("Acme", "Designer", "Greater Boston"));
  });
  it("keys a work mode written before the place like the place alone (#2302)", () => {
    const k = (l: string) => fingerprint("Acme", "Senior Product Designer", l);
    for (const [moded, plain] of [
      ["Hybrid - New York, NY", "New York, NY"],
      ["Hybrid – New York, NY", "New York, NY"],
      ["Hybrid: Boston, MA", "Boston, MA"],
      ["Hybrid | Boston, MA", "Boston, MA"],
      ["On-site - Austin, TX", "Austin, TX"],
      ["Onsite - Austin, TX", "Austin, TX"],
      ["On Site: Austin, TX", "Austin, TX"],
      ["In-office - Chicago, IL", "Chicago, IL"],
      ["Hybrid in New York", "New York, NY"],
      ["hybrid in NYC", "New York, NY"],
      ["Hybrid - Greater Boston", "Boston, MA"],
    ])
      expect(k(moded), moded).toBe(k(plain));
    // A place that starts with one of the words, or a mode with nothing after it, stays as it is; Remote keeps its country.
    expect(k("Hybrid")).not.toBe(k(""));
    expect(k("Onsite Village, NY")).not.toBe(k("Village, NY"));
    expect(k("Remote - US")).toBe(k("Remote, US"));
    // The key from before #2302 keeps the mode, and is the same as the new one for a location without it.
    expect(leadingModeFingerprint("Acme", "Designer", "Hybrid - New York, NY")).not.toBe(fingerprint("Acme", "Designer", "Hybrid - New York, NY"));
    expect(leadingModeFingerprint("Acme", "Designer", "Greater Boston")).toBe(fingerprint("Acme", "Designer", "Greater Boston"));
    // The keys before it are frozen too.
    for (const old of [metroAreaFingerprint, looseModeFingerprint, placedTitleFingerprint, withTheFingerprint, rankOnlyFingerprint, unspelledCityFingerprint, usFormFingerprint, unspelledFingerprint, suffixedFingerprint, legacyFingerprint])
      expect(old("Acme", "Designer", "Hybrid - Paris")).not.toBe(fingerprint("Acme", "Designer", "Hybrid - Paris"));
  });
  it("keys several places by the first, and a mode after the city like the city (#2384)", () => {
    const k = (l: string) => fingerprint("Acme", "Senior Product Designer", l);
    for (const [many, one] of [
      ["New York; San Francisco", "New York, NY"],
      ["New York | San Francisco", "New York, NY; San Francisco, CA"],
      ["New York / Remote", "New York, NY"],
      ["NYC / SF", "New York, NY"],
      ["San Francisco - Hybrid", "San Francisco, CA"],
      ["NYC - Hybrid", "New York, NY (Hybrid)"],
      ["Austin – On-site", "Austin, TX"],
      ["Remote - New York, NY", "New York, NY (Remote)"],
      ["Hybrid - Boston; Remote", "Boston, MA"],
    ])
      expect(k(many), many).toBe(k(one));
    // One place stays as it was; Remote keeps its country; a place named after a mode word stays.
    expect(k("Remote - US")).toBe(k("Remote, US"));
    expect(k("Remote - US")).not.toBe(k("US"));
    expect(k("San Francisco")).not.toBe(k("Oakland"));
    expect(k("Hybrid")).not.toBe(k(""));
    // The key from before #2384 keeps every place, and is the same as the new one for one place.
    expect(modeBeforeFingerprint("Acme", "Designer", "New York; San Francisco")).not.toBe(fingerprint("Acme", "Designer", "New York; San Francisco"));
    expect(modeBeforeFingerprint("Acme", "Designer", "Hybrid - New York, NY")).toBe(fingerprint("Acme", "Designer", "Hybrid - New York, NY"));
    for (const old of [leadingModeFingerprint, metroAreaFingerprint, legacyFingerprint])
      expect(old("Acme", "Designer", "Paris | Lyon")).not.toBe(fingerprint("Acme", "Designer", "Paris | Lyon"));
  });
  it("keys a country-first place by its city (#2396)", () => {
    const k = (l: string) => fingerprint("Acme", "Senior Product Designer", l);
    for (const [coded, plain] of [
      ["US-NY-New York", "New York, NY"],
      ["USA-CA-San Francisco", "San Francisco, CA"],
      ["US - TX - Austin", "Austin, TX"],
      ["CA-ON-Toronto", "Toronto, ON"],
      ["USA - New York", "New York, NY"],
      ["United States - Chicago", "Chicago, IL"],
      ["US-NY-New York City", "New York, NY"],
      ["US-NY-New York; US-CA-San Francisco", "New York, NY"],
    ])
      expect(k(coded), coded).toBe(k(plain));
    // Not a state of that country, a work mode, or another city: as before.
    expect(k("US-ON-Toronto")).not.toBe(k("Toronto, ON"));
    expect(k("USA - Remote")).toBe(onePlaceFingerprint("Acme", "Senior Product Designer", "USA - Remote"));
    expect(k("US-NY-Albany")).not.toBe(k("New York, NY"));
    // The key from before #2396 keeps the place as written, and is the same as the new one for any other place.
    expect(onePlaceFingerprint("Acme", "Designer", "US-NY-New York")).not.toBe(fingerprint("Acme", "Designer", "US-NY-New York"));
    expect(onePlaceFingerprint("Acme", "Designer", "New York; San Francisco")).toBe(fingerprint("Acme", "Designer", "New York; San Francisco"));
  });
  it("keys a country-first place written with full names by its city (#2415)", () => {
    const k = (l: string) => fingerprint("Acme", "Senior Product Designer", l);
    for (const [named, plain] of [
      ["United States-Texas-Dallas", "Dallas, TX"],
      ["USA-Texas-Dallas", "Dallas, TX"],
      ["United States - New York - New York", "New York, NY"],
      ["United States of America-California-San Francisco", "San Francisco, CA"],
      ["Canada-Ontario-Toronto", "Toronto, ON"],
      ["Canada - Toronto", "Toronto, ON"],
      ["Canada-British Columbia-Vancouver", "Vancouver, BC"],
      ["US-Texas-Austin", "Austin, TX"],
    ])
      expect(k(named), named).toBe(k(plain));
    // The code forms from #2396 key as before.
    for (const coded of ["US-NY-New York", "CA-ON-Toronto", "USA - New York", "US-NY-New York; US-CA-San Francisco"])
      expect(k(coded), coded).toBe(codedPlaceFingerprint("Acme", "Senior Product Designer", coded));
    // Not a state of that country, a work mode, or another city: as before.
    expect(k("United States-Ontario-Toronto")).not.toBe(k("Toronto, ON"));
    expect(k("Canada-Texas-Dallas")).not.toBe(k("Dallas, TX"));
    expect(k("Canada - Remote")).toBe(codedPlaceFingerprint("Acme", "Senior Product Designer", "Canada - Remote"));
    expect(k("United States-Texas-Houston")).not.toBe(k("Dallas, TX"));
    // The key from before #2415 keeps a full-name place as written, and is the same as the new one for any other place.
    expect(codedPlaceFingerprint("Acme", "Designer", "United States-Texas-Dallas")).not.toBe(fingerprint("Acme", "Designer", "United States-Texas-Dallas"));
    expect(codedPlaceFingerprint("Acme", "Designer", "Dallas, TX")).toBe(fingerprint("Acme", "Designer", "Dallas, TX"));
  });
  it("drops the posting's own state or country from the end of the title (#2414)", () => {
    const k = (t: string, l: string) => fingerprint("Acme", t, l);
    for (const [t, l] of [
      ["Senior Product Designer - US", "Remote, US"],
      ["Senior Product Designer, Canada", "Remote, Canada"],
      ["Senior Product Designer - NY", "New York, NY"],
      ["Senior Product Designer - USA", "Remote - US"],
      ["Senior Product Designer (U.S.) - United States", "Austin, TX"],
      ["Senior Product Designer | California", "San Francisco, CA"],
      ["Senior Product Designer - ON", "Toronto, ON"],
      ["Senior Product Designer - UK", "London, United Kingdom"],
      ["Senior Product Designer - Germany", "Berlin, Germany"],
      ["Senior Product Designer - NY", "US-NY-New York"],
      ["Senior Product Designer - Texas", "United States-Texas-Dallas"],
    ])
      expect(k(t, l), `${t} / ${l}`).toBe(k("Senior Product Designer", l));
    // Another place than the posting's own stays, and so does a team.
    expect(k("Senior Product Designer - Canada", "Remote, US")).not.toBe(k("Senior Product Designer", "Remote, US"));
    expect(k("Senior Product Designer - CA", "Toronto, ON")).not.toBe(k("Senior Product Designer", "Toronto, ON"));
    expect(k("Senior Product Designer - NY", "Remote, US")).not.toBe(k("Senior Product Designer", "Remote, US"));
    expect(k("Senior Product Designer - TX", "New York, NY")).not.toBe(k("Senior Product Designer", "New York, NY"));
    expect(k("Senior Product Designer - France", "Berlin, Germany")).not.toBe(k("Senior Product Designer", "Berlin, Germany"));
    expect(k("Senior Product Designer - Growth", "Remote, US")).not.toBe(k("Senior Product Designer", "Remote, US"));
    // "- US" and "- Canada" in their own countries share the key, and placesDiffer keeps them two finds (#1285).
    expect(placesDiffer("Remote, US", "Remote, Canada")).toBe(true);
    // The key from before #2414 keeps the place in the title, and is the same as the new one for a title without it.
    expect(ownRegionTitleFingerprint("Acme", "Designer - US", "Remote, US")).not.toBe(fingerprint("Acme", "Designer - US", "Remote, US"));
    expect(ownRegionTitleFingerprint("Acme", "Designer", "US-NY-New York")).toBe(fingerprint("Acme", "Designer", "US-NY-New York"));
    expect(ownRegionTitleFingerprint("Acme", "Designer - New York", "New York, NY")).toBe(fingerprint("Acme", "Designer - New York", "New York, NY"));
    for (const old of [codedPlaceFingerprint, onePlaceFingerprint, modeBeforeFingerprint, placedTitleFingerprint, legacyFingerprint])
      expect(old("Acme", "Designer - US", "Remote, US")).not.toBe(fingerprint("Acme", "Designer - US", "Remote, US"));
  });
  it("reads a state code after the city without a comma (#2527)", () => {
    const fp = (l: string) => fingerprint("Acme", "Product Designer", l);
    expect(fp("Austin TX")).toBe(fp("Austin, TX"));
    expect(fp("Austin TX (Hybrid)")).toBe(fp("Austin, TX"));
    expect(fp("New York NY 10001")).toBe(fp("New York, NY"));
    expect(fp("Kansas City MO")).toBe(fp("Kansas City, MO"));
    expect(fp("Toronto ON, Canada")).toBe(fp("Toronto, Ontario, Canada"));
    expect(fp("Sydney NSW, Australia")).toBe(fp("Sydney, Australia"));
    expect(fp("Washington DC")).toBe(fp("Washington, DC"));
    // Codes only: a city whose last word is a state's name, or a word that is no code, stays whole.
    expect(fp("Kansas City")).not.toBe(fp("Kansas"));
    expect(fp("Dublin 2, Ireland")).not.toBe(fp("Dublin, Ireland"));
    expect(fp("TX")).not.toBe(fp(""));
    // The state counts as the place, so one city in two states is two places.
    expect(region("Portland OR")).toMatchObject({ state: "us-or", country: "us" });
    expect(placesDiffer("Portland OR", "Portland, ME")).toBe(true);
    expect(placesDiffer("Portland OR", "Portland, Oregon")).toBe(false);
    expect(placeId("Portland OR")).toBe("us-or");
    expect(region("Chennai TN, India")).toMatchObject({ state: null, country: "india" });
    expect(region("Sydney NSW")).toMatchObject({ country: "australia" });
    // The key from before #2527 keeps the code in the city, and is the same as the new one for any other place.
    expect(commaStateFingerprint("Acme", "Product Designer", "Austin TX")).not.toBe(fp("Austin TX"));
    for (const l of ["Austin, TX", "Remote, US", "US-NY-New York", "Hybrid - New York, NY"]) expect(commaStateFingerprint("Acme", "Product Designer", l)).toBe(fp(l));
    expect(commaStateFingerprint("Acme", "Designer - TX", "Austin TX")).toBe(ownRegionTitleFingerprint("Acme", "Designer - TX", "Austin TX"));
  });
  it("keys 'Fully Remote' and 'Remote - Worldwide' as 'Remote' (#2533)", () => {
    const fp = (l: string) => fingerprint("Acme", "Product Designer", l);
    for (const l of ["Fully Remote", "100% Remote", "Completely remote", "Remote - Worldwide", "Remote Worldwide", "Remote - Global", "Remote – Anywhere", "Worldwide", "Anywhere", "Global Remote"]) expect(fp(l)).toBe(fp("Remote"));
    expect(fp("Fully Remote, US")).toBe(fp("Remote, US"));
    expect(fp("Fully Remote - US")).toBe(fp("Remote - US"));
    expect(fp("100% Remote (Canada)")).toBe(fp("Remote (Canada)"));
    // A country still counts, and a place stays as it is.
    expect(placesDiffer("Fully Remote - US", "Remote - Canada")).toBe(true);
    expect(fp("Fully Remote")).not.toBe(fp("Remote Sensing Lab"));
    expect(fp("Global City")).not.toBe(fp("Remote"));
    expect(fp("New York, NY")).not.toBe(fp("Remote"));
    // The key from before #2533 keeps the words, and is the same as the new one for any other place.
    expect(spacedStateFingerprint("Acme", "Product Designer", "Fully Remote")).not.toBe(fp("Fully Remote"));
    for (const l of ["Austin TX", "Remote, US", "Remote", "US-NY-New York", "Hybrid - New York, NY"]) expect(spacedStateFingerprint("Acme", "Product Designer", l)).toBe(fp(l));
  });
  it("keys a city's two names as one: Bangalore and Bengaluru, München and Munich (#2534)", () => {
    const fp = (l: string) => fingerprint("Acme", "Product Designer", l);
    for (const [a, b] of [
      ["Bangalore", "Bengaluru"],
      ["Bangalore, India", "Bengaluru, Karnataka, India"],
      ["Gurgaon, Haryana", "Gurugram, Haryana"],
      ["Bombay", "Mumbai"],
      ["Calcutta", "Kolkata"],
      ["Madras", "Chennai"],
      ["Munich, Germany", "München, Germany"],
      ["Muenchen", "Munich"],
      ["Köln", "Cologne"],
      ["Hybrid - Bengaluru", "Bangalore (Hybrid)"],
    ]) expect(fp(a), a).toBe(fp(b));
    expect(fingerprint("Acme", "Product Designer - Bangalore", "Bengaluru, India")).toBe(fp("Bengaluru, India"));
    // Only the whole city: other places stay apart.
    expect(fp("Bangalore")).not.toBe(fp("Mumbai"));
    expect(fp("Munich")).not.toBe(fp("Cologne"));
    expect(fp("North Bangalore")).not.toBe(fp("Bengaluru"));
    // The key from before #2534 keeps the name as written, and is the same as the new one for any other place.
    expect(remoteFingerprint("Acme", "Product Designer", "Bangalore")).not.toBe(remoteFingerprint("Acme", "Product Designer", "Bengaluru"));
    for (const l of ["Austin TX", "Remote, US", "Fully Remote", "US-NY-New York", "Hybrid - New York, NY", "Bengaluru, India"]) expect(remoteFingerprint("Acme", "Product Designer", l)).toBe(fp(l));
  });
  it("keeps marks in non-Latin text, so डिज़ाइनर and डिजाइन stay apart (#1269)", () => {
    expect(fingerprint("मेरा", "डिज़ाइनर", "दिल्ली")).toBe(legacyFingerprint("मेरा", "डिज़ाइनर", "दिल्ली"));
    expect(fingerprint("メルカリ", "ガイド", "東京")).not.toBe(fingerprint("メルカリ", "カイト", "東京"));
  });
  it("tells apart postings whose company and title are in a non-Latin script (#1075)", () => {
    expect(fingerprint("メルカリ", "シニアエンジニア", "東京")).not.toBe(fingerprint("ソニー", "デザイナー", "東京"));
    expect(fingerprint("Яндекс", "Дизайнер", "Москва")).not.toBe(fingerprint("Сбер", "Аналитик", "Москва"));
    expect(fingerprint("Acme", "Senior エンジニア", "Tokyo")).not.toBe(fingerprint("Acme", "Senior デザイナー", "Tokyo"));
    expect(fingerprint("मेरा", "डिज़ाइनर", "दिल्ली")).not.toBe(fingerprint("मेरा", "डिजाइन", "दिल्ली"));
  });
  it("still ignores width, punctuation and parentheticals in non-Latin text", () => {
    expect(fingerprint("メルカリ", "シニア・エンジニア (正社員)", "東京, 日本")).toBe(fingerprint("メルカリ", "シニア エンジニア", "東京"));
    expect(fingerprint("ﾒﾙｶﾘ", "エンジニア", "東京")).toBe(fingerprint("メルカリ", "エンジニア", "東京"));
  });
  it("normalizes tracking params out of URLs", () => {
    expect(normUrl("https://www.boards.greenhouse.io/x/jobs/1?utm_source=li&gh_src=a")).toBe("boards.greenhouse.io/x/jobs/1");
    expect(normUrl("https://jobs.lever.co/x/1?lever-source=LinkedIn&lever-origin=applied&ref=hn&src=feed&source=x")).toBe("jobs.lever.co/x/1");
    expect(normUrl("https://example.com/job/1?refId=a1&trackingId=b2&trk=c3")).toBe("example.com/job/1");
  });
  it("drops Lever's array source tag, lever-source[], encoded or not (#1431)", () => {
    expect(normUrl("https://jobs.lever.co/acme/123?lever-source%5B%5D=LinkedIn")).toBe("jobs.lever.co/acme/123");
    expect(normUrl("https://jobs.lever.co/acme/123?lever-origin=applied&lever-source[]=Glassdoor")).toBe("jobs.lever.co/acme/123");
    // A job ID passed as an array stays in the key.
    expect(normUrl("https://acme.com/careers?jobId%5B%5D=9")).toBe("acme.com/careers?jobid%5b%5d=9");
  });
  it("drops ad and email click IDs, so a known job found through an ad stays known (#1193)", () => {
    expect(normUrl("https://jobs.lever.co/acme/abc?fbclid=xyz")).toBe("jobs.lever.co/acme/abc");
    // #1252
    expect(normUrl("https://jobs.jobvite.com/acme/job/oAbC1fwX?__jvst=Job%20Board&__jvsd=LinkedIn")).toBe(normUrl("https://jobs.jobvite.com/acme/job/oAbC1fwX"));
    expect(normUrl("https://boards.greenhouse.io/acme/jobs/123?gh_jid=123&gclid=abc")).toBe("boards.greenhouse.io/acme/jobs/123?gh_jid=123");
    expect(normUrl("https://acme.com/careers/1?msclkid=1&mc_cid=2&mc_eid=3&_hsenc=a&_hsmi=b&mkt_tok=c&li_fat_id=d&igshid=e&_gl=1*f&gbraid=g&wbraid=h&dclid=i")).toBe("acme.com/careers/1");
    expect(normUrl("https://acme.com/careers?jobId=9&GCLID=x")).toBe("acme.com/careers?jobid=9");
    // A job ID that only starts like a click ID stays.
    expect(normUrl("https://acme.com/careers?gclid_job=9")).toBe("acme.com/careers?gclid_job=9");
  });

  it("drops Google's srsltid, the _ga linker, more click IDs and Lever's lever-via (#1615)", () => {
    expect(normUrl("https://acme.com/careers/designer?srsltid=AfmBOoq123")).toBe("acme.com/careers/designer");
    expect(normUrl("https://acme.com/careers/1?_ga=2.1234.5678&gad_source=1&ttclid=a&twclid=b&yclid=c&rdt_cid=d&epik=e")).toBe("acme.com/careers/1");
    expect(normUrl("https://jobs.lever.co/acme/abc?lever-via=xyz")).toBe("jobs.lever.co/acme/abc");
    expect(normUrl("https://acme.com/careers?jobId=9&srsltid=x")).toBe("acme.com/careers?jobid=9");
  });

  it("leaves the rest of the query as written when it drops a tracking tag (#1166)", () => {
    expect(normUrl("https://careers.example.com/job?title=Senior%20Designer&utm_source=linkedin")).toBe(normUrl("https://careers.example.com/job?title=Senior%20Designer"));
    expect(normUrl("https://careers.example.com/job?loc=NY,US&ref=x")).toBe(normUrl("https://careers.example.com/job?loc=NY,US"));
    expect(normUrl("https://careers.example.com/job?utm_source=a&id=7&path=a/b")).toBe("careers.example.com/job?id=7&path=a/b");
    expect(normUrl("https://careers.example.com/job?bad=%E9&utm_medium=x")).toBe("careers.example.com/job?bad=%e9");
  });
  it("keeps job IDs whose names start like a tracking param (#487)", () => {
    expect(normUrl("https://jobs.example.com/view?referenceId=111")).not.toBe(normUrl("https://jobs.example.com/view?referenceId=222"));
    expect(normUrl("https://x.icims.com/jobs/search?refnum=55&utm_medium=email")).toBe("x.icims.com/jobs/search?refnum=55");
    expect(normUrl("https://careers.x.com/job?sourceJobId=9")).toBe("careers.x.com/job?sourcejobid=9");
    expect(normUrl("https://boards.greenhouse.io/x?gh_jid=42&gh_src=a")).toBe("boards.greenhouse.io/x?gh_jid=42");
  });
  it("keeps a hash route, so jobs on a #/ routed careers page stay apart (#841)", () => {
    expect(normUrl("https://careers.acme.com/#/jobs/101")).not.toBe(normUrl("https://careers.acme.com/#/jobs/202"));
    expect(normUrl("https://careers.acme.com/?utm_source=li#!/Job/101/")).toBe("careers.acme.com#!/job/101");
    expect(normUrl("https://jobs.example.com/acme/123#content")).toBe("jobs.example.com/acme/123");
  });
});

describe("placesDiffer (#1285)", () => {
  it("reads a job listed at several places by its first (#1700)", () => {
    for (const b of ["New York, NY; San Francisco, CA", "New York, NY or San Francisco, CA", "New York, NY | Austin, TX", "New York, NY / Austin, TX"]) {
      expect(placesDiffer("New York, NY", b), b).toBe(false);
      expect(placeId(b), b).toBe("us-ny");
    }
    expect(placesDiffer("New York, NY (Hybrid)", "New York, NY (Hybrid); Chicago, IL")).toBe(false);
    // "OR" is a state, and "or Remote" names no second place.
    expect(placesDiffer("Portland, OR", "Portland, OR or Remote")).toBe(false);
    expect(placesDiffer("Portland, OR", "Portland, ME")).toBe(true);
  });

  it("drops a Canadian or UK postcode like a ZIP code (#2358)", () => {
    expect(region("Toronto, ON M5V 3L9")).toEqual(region("Toronto, ON"));
    expect(region("Toronto, ON M5V3L9")).toEqual(region("Toronto, ON"));
    expect(placesDiffer("Toronto, ON M5V 3L9", "Toronto, Ontario, Canada")).toBe(false);
    expect(placesDiffer("Vancouver, BC V6B 1A1", "Vancouver, British Columbia")).toBe(false);
    expect(placesDiffer("Vancouver, BC V6B 1A1", "Toronto, ON M5V 3L9")).toBe(true);
    expect(placesDiffer("London, EC1A 1BB", "London, UK")).toBe(false);
    expect(placesDiffer("London, EC1A 1BB, United Kingdom", "London, ON")).toBe(true);
    expect(placesDiffer("Manchester, M1 1AE", "Manchester, United Kingdom")).toBe(false);
    // A postcode alone names no region, so it isn't read as a country of its own.
    expect(region("Manchester, M1 1AE")).toEqual({ state: null, country: null, code: null });
  });

  it("reads a state or region outside the US and Canada as its country (#1702)", () => {
    for (const [a, b] of [
      ["Munich, Bavaria", "Munich, Germany"],
      ["Munich, Bavaria", "Munich, DE"],
      ["Stuttgart, Baden-Württemberg", "Stuttgart, Germany"],
      ["Sydney, NSW", "Sydney, Australia"],
      ["Sydney, New South Wales", "Sydney, NSW, Australia"],
      ["Bengaluru, Karnataka", "Bengaluru, India"],
      ["Barcelona, Catalonia", "Barcelona, Spain"],
      ["Amsterdam, North Holland", "Amsterdam, Netherlands"],
      ["Paris, Île-de-France", "Paris, FR"],
      ["São Paulo, São Paulo", "São Paulo, Brazil"],
    ]) expect(placesDiffer(a, b), `${a} | ${b}`).toBe(false);
    // Places in two countries still differ.
    expect(placesDiffer("Munich, Bavaria", "Munich, Austria")).toBe(true);
    expect(placesDiffer("Melbourne, Victoria", "Melbourne, FL")).toBe(true);
    expect(placesDiffer("Remote (Bavaria)", "Remote (US)")).toBe(true);
    expect(placeId("Sydney, NSW")).toBe("australia");
  });

  it("reads an Indian state code, and a state code beside a country abroad, as that country (#2299)", () => {
    for (const [a, b] of [
      ["Bengaluru, KA", "Bengaluru, India"],
      ["Mumbai, MH", "Mumbai, India"],
      ["Hyderabad, TG", "Hyderabad, India"],
      ["Hyderabad, TS", "Hyderabad, Telangana"],
      ["Noida, UP", "Noida, India"],
      ["New Delhi, DL", "New Delhi, India"],
      ["Bengaluru, KA, IN", "Bengaluru, Karnataka, India"],
      ["Chennai, TN, India", "Chennai, India"],
      ["Chennai, TN, India", "Chennai, Tamil Nadu"],
      ["Barcelona, CT, Spain", "Barcelona, Spain"],
      ["Perth, WA, Australia", "Perth, Western Australia"],
    ]) expect(placesDiffer(a, b), `${a} | ${b}`).toBe(false);
    expect(placeId("Chennai, TN, India")).toBe("india");
    // A US state still differs from India, and a code with no country abroad beside it stays the US state.
    expect(placesDiffer("Chennai, TN, India", "Nashville, TN")).toBe(true);
    expect(placesDiffer("Chennai, TN", "Chennai, India")).toBe(true);
    expect(placesDiffer("Austin, TX, Downtown", "Austin, TX")).toBe(false);
    expect(placeId("Wilmington, Delaware, Germany")).toBe("us-de");
    expect(placesDiffer("Bengaluru, KA", "Bengaluru, Germany")).toBe(true);
  });

  it("reads a state or country in parentheses (#1426)", () => {
    expect(placesDiffer("Remote (US)", "Remote (Canada)")).toBe(true);
    expect(placesDiffer("Remote (United States)", "Remote (Canada)")).toBe(true);
    expect(placesDiffer("Remote (US)", "Remote, Canada")).toBe(true);
    expect(placesDiffer("Portland (OR)", "Portland (ME)")).toBe(true);
    expect(placesDiffer("Remote (US)", "Remote, United States")).toBe(false);
    expect(placesDiffer("New York (NYC)", "New York, NY")).toBe(false);
    expect(placesDiffer("New York, NY (hybrid)", "New York, NY")).toBe(false);
    expect(placeId("Remote (Canada)")).toBe("ca");
  });

  it("reads an unknown country in parentheses after Remote (#1555)", () => {
    expect(placesDiffer("Remote (US)", "Remote (Germany)")).toBe(true);
    expect(placesDiffer("Remote (US)", "Remote (Mexico)")).toBe(true);
    expect(placesDiffer("Remote (India)", "Remote (Germany)")).toBe(true);
    expect(placesDiffer("Remote (Germany)", "Remote, Germany")).toBe(false);
    expect(placesDiffer("Remote (Germany)", "Remote (Germany)")).toBe(false);
    expect(placesDiffer("Remote (US)", "Remote (hybrid)")).toBe(false);
    expect(placesDiffer("Remote (US)", "Remote (Full-time)")).toBe(false);
    expect(placesDiffer("Remote (US)", "Remote (contract)")).toBe(false);
    expect(placesDiffer("New York (NYC)", "New York, NY")).toBe(false);
    expect(placesDiffer("New York, NY (Manhattan)", "New York, NY")).toBe(false);
  });

  it("reads a country's ISO code that is also a state's as that country (#1561)", () => {
    expect(placesDiffer("Berlin, DE", "Berlin, Germany")).toBe(false);
    expect(placesDiffer("Berlin, Germany", "Berlin, DE")).toBe(false);
    expect(placesDiffer("Munich, Bavaria, DE", "Munich, Germany")).toBe(false);
    expect(placesDiffer("Tel Aviv, IL", "Tel Aviv, Israel")).toBe(false);
    expect(placesDiffer("Bengaluru, IN", "Bengaluru, India")).toBe(false);
    expect(placesDiffer("Bogota, CO", "Bogota, Colombia")).toBe(false);
    expect(placesDiffer("Amsterdam, NL", "Amsterdam, Netherlands")).toBe(false);
    expect(placesDiffer("Amsterdam, NL", "Amsterdam, The Netherlands")).toBe(false);
    expect(placesDiffer("Remote (DE)", "Remote (Germany)")).toBe(false);
    // A real state pair, a named US state, or a code with its own country beside it still differs.
    expect(placesDiffer("Wilmington, DE", "Wilmington, NC")).toBe(true);
    expect(placesDiffer("Berlin, DE", "Berlin, NY")).toBe(true);
    expect(placesDiffer("Wilmington, DE, US", "Wilmington, Germany")).toBe(true);
    expect(placesDiffer("Wilmington, Delaware", "Wilmington, Germany")).toBe(true);
    expect(placesDiffer("Berlin, DE", "Berlin, India")).toBe(true);
    expect(placesDiffer("Bogota, CO", "Bogota, Mexico")).toBe(true);
  });

  it("reads any other country's two-letter code as that country (#1677)", () => {
    expect(placesDiffer("Paris, FR", "Paris, France")).toBe(false);
    expect(placesDiffer("Dublin, IE", "Dublin, Ireland")).toBe(false);
    expect(placesDiffer("Madrid, ES", "Madrid, Spain")).toBe(false);
    expect(placesDiffer("Sydney, NSW, AU", "Sydney, Australia")).toBe(false);
    expect(placesDiffer("Remote (FR)", "Remote (France)")).toBe(false);
    expect(placesDiffer("Remote, MX", "Remote, Mexico")).toBe(false);
    expect(placesDiffer("Prague, CZ", "Prague, Czechia")).toBe(false);
    expect(placesDiffer("Istanbul, TR", "Istanbul, Türkiye")).toBe(false);
    expect(placesDiffer("Abu Dhabi, AE", "Abu Dhabi, UAE")).toBe(false);
    // Two countries still differ, written either way.
    expect(placesDiffer("Paris, FR", "Paris, Texas")).toBe(true);
    expect(placesDiffer("Paris, FR", "Paris, TX")).toBe(true);
    expect(placesDiffer("London, GB", "London, ON")).toBe(true);
    expect(placesDiffer("Remote, FR", "Remote, ES")).toBe(true);
    expect(placeId("Paris, France")).toBe("france");
    expect(placeId("Paris, FR")).toBe("france");
  });

  it("reads a country's own name, a second name and a leading 'The' as one country (#1677)", () => {
    expect(placesDiffer("Amsterdam, The Netherlands", "Amsterdam, Netherlands")).toBe(false);
    expect(placesDiffer("Amsterdam, Holland", "Amsterdam, Netherlands")).toBe(false);
    expect(placesDiffer("Amsterdam, NL", "Amsterdam, Holland")).toBe(false);
    expect(placesDiffer("Berlin, Deutschland", "Berlin, Germany")).toBe(false);
    expect(placesDiffer("Madrid, España", "Madrid, Spain")).toBe(false);
    expect(placesDiffer("Vienna, Österreich", "Vienna, AT")).toBe(false);
    expect(placesDiffer("Zurich, Schweiz", "Zurich, Switzerland")).toBe(false);
    expect(placesDiffer("São Paulo, Brasil", "São Paulo, Brazil")).toBe(false);
    expect(placesDiffer("Manila, The Philippines", "Manila, PH")).toBe(false);
    expect(placesDiffer("Dublin, Éire", "Dublin, Republic of Ireland")).toBe(false);
    expect(placesDiffer("Shanghai, People's Republic of China", "Shanghai, CN")).toBe(false);
    expect(placesDiffer("Remote (Deutschland)", "Remote (Germany)")).toBe(false);
    // North Holland is the province, still the Netherlands; other countries still differ.
    expect(placesDiffer("Amsterdam, North Holland", "Amsterdam, Holland")).toBe(false);
    expect(placesDiffer("Berlin, Deutschland", "Berlin, NY")).toBe(true);
    expect(placesDiffer("Amsterdam, Holland", "Amsterdam, Germany")).toBe(true);
    expect(placeId("Amsterdam, The Netherlands")).toBe("netherlands");
  });

  it("tells apart the same city in another state or country", () => {
    expect(placesDiffer("Remote, US", "Remote, Canada")).toBe(true);
    expect(placesDiffer("Cambridge, MA", "Cambridge, United Kingdom")).toBe(true);
    expect(placesDiffer("Portland, OR", "Portland, ME")).toBe(true);
    expect(placesDiffer("Paris, TX", "Paris, France")).toBe(true);
    expect(placesDiffer("Remote, US", "Remote, Mexico")).toBe(true);
  });
  it("reads a known place inside filler words: 'Anywhere in the US' is the US (#1466)", () => {
    expect(placesDiffer("Remote, US", "Remote, Anywhere in the US")).toBe(false);
    expect(placesDiffer("Remote, United States", "Remote, Within the United States")).toBe(false);
    expect(placesDiffer("Remote, US", "Remote (anywhere in the US)")).toBe(false);
    expect(placesDiffer("Remote, Canada", "Remote, Anywhere in the US")).toBe(true);
    expect(placesDiffer("Remote, Canada", "Remote (anywhere in the US)")).toBe(true);
    expect(placeId("Remote, Anywhere in the US")).toBe("us");
    expect(placeId("Remote, across Canada")).toBe("ca");
    // "in" alone is still Indiana, and words that name no known place stay as they are.
    expect(placeId("Fort Wayne, IN")).toBe("us-in");
    expect(placeId("Remote, Anywhere in LATAM")).toBe("anywhere in latam");
  });
  it("keeps one place written two ways as one", () => {
    expect(placesDiffer("New York, NY", "New York, New York")).toBe(false);
    expect(placesDiffer("New York, NY (hybrid)", "New York, NY 10001, USA")).toBe(false);
    expect(placesDiffer("Remote, US", "Remote, United States of America")).toBe(false);
    expect(placesDiffer("Remote, U.S.", "Remote, USA")).toBe(false);
    expect(placesDiffer("Toronto, ON", "Toronto, Canada")).toBe(false);
    expect(placesDiffer("Toronto, Ontario, Canada", "Toronto, ON")).toBe(false);
    expect(placesDiffer("London, England", "London, UK")).toBe(false);
    expect(placesDiffer("San Francisco, CA", "San Francisco, California, United States")).toBe(false);
    expect(placesDiffer("Montréal, QC", "Montreal, Québec")).toBe(false);
  });
  it("reads dotted state codes like D.C. and N.Y. as the state (#1303)", () => {
    expect(placesDiffer("Washington, D.C.", "Washington, DC")).toBe(false);
    expect(placesDiffer("Washington, D.C., USA", "Washington, District of Columbia")).toBe(false);
    expect(placesDiffer("New York, N.Y.", "New York, NY")).toBe(false);
    expect(placeId("Washington, D.C.")).toBe("us-dc");
    expect(placesDiffer("Washington, D.C.", "Seattle, WA")).toBe(true);
  });
  it("does not split a location with no region from one with a region", () => {
    expect(placesDiffer("Remote", "Remote, Canada")).toBe(false);
    expect(placesDiffer("New York", "New York, NY")).toBe(false);
    expect(placesDiffer("", "Remote, US")).toBe(false);
  });
  it("names the region by state, else country", () => {
    expect(placeId("Portland, ME")).toBe("us-me");
    expect(placeId("Remote, Canada")).toBe("ca");
    expect(placeId("Paris, Île-de-France, France")).toBe("france");
  });
});

describe("placesDiffer: a work mode or 'metro area' after the place (#1374)", () => {
  it.each([
    ["New York, NY", "New York, NY - Hybrid"],
    ["New York, NY", "New York, NY or Remote"],
    ["Austin, TX", "Austin, TX · Hybrid"],
    ["Chicago, IL", "Chicago, IL Metro Area"],
    ["Remote, US", "Remote, US-based"],
    ["Remote, United States", "Remote, United States only"],
    ["Portland, OR", "Portland, OR - Hybrid"],
    ["Toronto, ON", "Toronto, ON - On site"],
  ])("%s and %s are one place", (a, b) => {
    expect(placesDiffer(a, b)).toBe(false);
  });

  it.each([
    ["Portland, OR", "Portland, ME - Hybrid"],
    ["Remote, US", "Remote, Canada only"],
  ])("%s and %s are still two places", (a, b) => {
    expect(placesDiffer(a, b)).toBe(true);
  });
});

describe("placesDiffer: a work mode after an unknown country, or on its own (#1385)", () => {
  it.each([
    ["Berlin, Germany", "Berlin, Germany - Hybrid"],
    ["Mexico City, Mexico", "Mexico City, Mexico or Remote"],
    ["New York, NY", "New York, Remote"],
  ])("%s and %s are one place", (a, b) => {
    expect(placesDiffer(a, b)).toBe(false);
  });

  it.each([
    ["Remote, Mexico", "Remote, Germany - Hybrid"],
    ["Berlin, Germany - Hybrid", "Berlin, Mexico"],
  ])("%s and %s are still two places", (a, b) => {
    expect(placesDiffer(a, b)).toBe(true);
  });
});

describe("placesDiffer: a coast or time zone after the place (#1510)", () => {
  it.each([
    ["Remote, US", "Remote, US - East Coast"],
    ["Remote, United States", "Remote, United States - Eastern Time"],
    ["Remote (US)", "Remote (US East Coast)"],
    ["Remote, USA", "Remote, USA (PST)"],
    ["Remote, Canada", "Remote, Canada - Pacific Time Zone"],
    ["Remote, US", "Remote, US Midwest"],
  ])("%s and %s are one place", (a, b) => {
    expect(placesDiffer(a, b)).toBe(false);
    expect(placeId(b)).toBe(placeId(a));
  });

  it.each([
    ["Remote, US - East Coast", "Remote, Canada"],
    ["Raleigh, North Carolina", "Raleigh, NY"],
    ["Charleston, West Virginia", "Charleston, SC"],
    ["Remote, Europe - Central Time", "Remote, US"],
  ])("%s and %s are still two places", (a, b) => {
    expect(placesDiffer(a, b)).toBe(true);
  });
});

describe("dedupe: remote and a country before the first comma (#1514)", () => {
  const fp = (loc: string) => fingerprint("Acme", "Product Designer", loc);

  it("keys every way of writing a remote US job as one find", () => {
    for (const loc of ["Remote - US", "US Remote", "USA (Remote)", "Remote – United States", "Remote U.S.", "Remote (US)", "US-based Remote"]) {
      expect(fp(loc), loc).toBe(fp("Remote, US"));
      expect(placesDiffer(loc, "Remote, US"), loc).toBe(false);
    }
    expect(fp("United States (Remote)")).toBe(fp("Remote, United States"));
  });

  it("keeps a remote job in another country apart", () => {
    expect(fp("Remote - Canada")).toBe(fp("Remote, US"));
    expect(placesDiffer("Remote - Canada", "Remote, US")).toBe(true);
    expect(placeId("Remote - Canada")).toBe("ca");
    expect(placesDiffer("UK Remote", "Remote (US)")).toBe(true);
  });

  it("leaves a city, a bare Remote and an unknown place as written", () => {
    expect(remoteFirst("New York (Remote)")).toBe("New York (Remote)");
    expect(remoteFirst("Remote")).toBe("Remote");
    expect(remoteFirst("Remote, US")).toBe("Remote, US");
    expect(remoteFirst("Remote - Mexico")).toBe("Remote - Mexico");
    expect(remoteFirst("United States")).toBe("United States");
    expect(remoteFirst("Remote - US, Eastern Time")).toBe("Remote, us, Eastern Time");
    expect(fp("New York (Remote)")).toBe(fp("New York, NY"));
  });

  it("keeps the legacy key as written, so postings stored before are still matched", () => {
    expect(legacyFingerprint("Acme", "Product Designer", "Remote - US")).not.toBe(fp("Remote - US"));
    expect(legacyFingerprint("Acme", "Product Designer", "Remote, US")).toBe(fp("Remote, US"));
  });
});

describe("no em dashes in match reasons (#1531)", () => {
  it("turns em and en dashes into commas", () => {
    const r = applyRules({ score: 4, reasonsMatch: ["Design systems — your core strength"], reasonsGap: ["Heavy mobile focus – check fit"], locationFit: true, dealbreaker: false, compMin: 150000, compMax: 180000 }, null)!;
    expect(r.reasonsMatch).toEqual(["Design systems, your core strength"]);
    expect(r.reasonsGap).toEqual(["Heavy mobile focus, check fit"]);
  });
  it("keeps a range between two numbers a range (#1766)", () => {
    const r = applyRules({ score: 4, reasonsMatch: ["Pays $180k–$220k, above your floor", "Salary £90,000 – £110,000"], reasonsGap: ["Hybrid, 2–3 days a week in office", "Series B — 40–60 people"], locationFit: true, dealbreaker: false, compMin: 180000, compMax: 220000 }, null)!;
    expect(r.reasonsMatch).toEqual(["Pays $180k-$220k, above your floor", "Salary £90,000-£110,000"]);
    expect(r.reasonsGap).toEqual(["Hybrid, 2-3 days a week in office", "Series B, 40-60 people"]);
  });
  it("keeps an unspaced en dash between words a range: 'Mon–Fri', 'L5–L6', 'Series A–B' (#1840)", () => {
    expect(noDashes("On-site Mon–Fri")).toBe("On-site Mon-Fri");
    expect(noDashes("Leveled L5–L6")).toBe("Leveled L5-L6");
    expect(noDashes("Series A–B startup")).toBe("Series A-B startup");
    expect(noDashes("Design systems—your core strength")).toBe("Design systems, your core strength");
    expect(noDashes("Heavy mobile focus – check fit")).toBe("Heavy mobile focus, check fit");
  });

  it("reads a spaced em dash to a smaller number as a sentence break, not a range (#2061)", () => {
    const cases: [string, string][] = [
      ["Top of the range is $170k — $10k under your floor", "Top of the range is $170k, $10k under your floor"],
      ["Series B, founded 2019 — 120 employees", "Series B, founded 2019, 120 employees"],
      ["Pays $150k — $180k", "Pays $150k-$180k"],
      ["Pays $150,000 — $180,000", "Pays $150,000-$180,000"],
      ["Pays $1.2M — $1.5M", "Pays $1.2M-$1.5M"],
      ["Shift 9am — 5pm", "Shift 9am-5pm"],
      ["Salary £110,000 – £90,000", "Salary £110,000-£90,000"],
      ["Founded 2019—120 employees", "Founded 2019-120 employees"],
    ];
    for (const [raw, want] of cases) expect(noDashes(raw), raw).toBe(want);
  });

  it("keeps an hourly range or a time span a range (#1807)", () => {
    const r = applyRules({ score: 4, reasonsMatch: ["Pays $90/hr – $110/hr", "$60 an hour – $75 an hour", "Core hours 10am–6pm", "Shift 9 a.m. – 5 p.m."], reasonsGap: ["Contract, $50 per hour – $65 per hour", "Team of 5 designers — 3 open roles"], locationFit: true, dealbreaker: false, compMin: 90, compMax: 110 }, null)!;
    expect(r.reasonsMatch).toEqual(["Pays $90/hr-$110/hr", "$60 an hour-$75 an hour", "Core hours 10am-6pm", "Shift 9 a.m.-5 p.m."]);
    expect(r.reasonsGap).toEqual(["Contract, $50 per hour-$65 per hour", "Team of 5 designers, 3 open roles"]);
  });

  it("keeps a range a range when its ends carry a currency code or a prefixed sign (#1921)", () => {
    const cases: [string, string][] = [
      ["Pays US$150k – US$180k", "Pays US$150k-US$180k"],
      ["Pays CA$140,000 – CA$170,000", "Pays CA$140,000-CA$170,000"],
      ["Pays A$150k – A$170k", "Pays A$150k-A$170k"],
      ["Pays S$150k – S$180k", "Pays S$150k-S$180k"],
      ["Pays R$15k – R$20k", "Pays R$15k-R$20k"],
      ["Pays CHF 150k – CHF 170k", "Pays CHF 150k-CHF 170k"],
      ["Pays USD 150k – USD 180k", "Pays USD 150k-USD 180k"],
      ["Pays GBP 60,000 – GBP 70,000", "Pays GBP 60,000-GBP 70,000"],
      ["Pays ¥8M – ¥10M", "Pays ¥8M-¥10M"],
      ["Pays ₹25L – ₹35L", "Pays ₹25L-₹35L"],
      ["Pays ₩60M – ₩80M", "Pays ₩60M-₩80M"],
      ["Pays 150k USD – 180k USD", "Pays 150k USD-180k USD"],
      ["Pays $1.2B – $1.5B in revenue", "Pays $1.2B-$1.5B in revenue"],
    ];
    for (const [raw, want] of cases) expect(noDashes(raw), raw).toBe(want);
    // A dash before a word that starts with a code is not a range.
    expect(noDashes("Pays 150k USD — USD-based team")).toBe("Pays 150k USD, USD-based team");
  });
});

describe("listPage: search and board pages are not jobs (#1537)", () => {
  it("drops Wellfound role and location list pages, not its postings (#1577)", () => {
    for (const u of ["https://wellfound.com/role/l/product-designer/new-york", "https://wellfound.com/role/r/product-designer", "https://wellfound.com/location/new-york"])
      expect(listPage(u), u).toBe(true);
    for (const u of ["https://wellfound.com/jobs/3123456-senior-product-designer", "https://wellfound.com/company/acme/jobs/3123456-senior-product-designer"])
      expect(listPage(u), u).toBe(false);
  });

  it("drops job board search pages, on any country site", () => {
    for (const u of [
      "https://www.glassdoor.com/Job/new-york-ny-ux-director-jobs-SRCH_IL.0,11_IC1132348_KO12,23.htm",
      "https://www.glassdoor.co.uk/Job/london-ux-director-jobs-SRCH_IL.0,6_IC2671300.htm",
      "https://www.indeed.com/l-New-York,-NY-jobs.html",
      "https://www.indeed.com/q-UX-Director-jobs.html",
      "https://uk.indeed.com/jobs?q=ux+director",
      "https://www.indeed.co.uk/jobs?q=ux+director",
      "https://ca.linkedin.com/jobs/ux-director-jobs",
      "https://www.linkedin.com/jobs/search?keywords=ux%20director&location=New%20York",
      "https://www.linkedin.com/jobs/",
      "https://www.ziprecruiter.com/Jobs/UX-Director",
      "https://www.simplyhired.com/search?q=ux+director",
      "https://careers.acme.com/jobs/",
    ])
      expect(listPage(u), u).toBe(true);
  });

  it("keeps a ZipRecruiter posting, and its search and title pages stay lists (#2676)", () => {
    for (const u of [
      "https://www.ziprecruiter.com/jobs/acme-corp-1a2b3c4d/senior-product-designer-5e6f7a8b",
      "https://www.ziprecruiter.com/jobs/acme-corp-1a2b3c4d/senior-product-designer-5e6f7a8b?lvk=abc&tsid=1",
      "https://ziprecruiter.com/jobs/acme-1A2B3C4D/ux-director/",
      "https://www.ziprecruiter.co.uk/jobs/acme-ltd-0f9e8d7c/product-designer-11223344",
    ])
      expect(listPage(u), u).toBe(false);
    for (const u of [
      "https://www.ziprecruiter.com/Jobs/UX-Director",
      "https://www.ziprecruiter.com/Jobs/UX-Director/-in-New-York,NY",
      "https://www.ziprecruiter.com/jobs-search?search=ux+director&location=New+York",
      "https://www.ziprecruiter.com/jobs/",
      "https://www.ziprecruiter.com/jobs/acme-corp/senior-product-designer",
    ])
      expect(listPage(u), u).toBe(true);
  });

  it("drops Built In, Dice, YC, RemoteOK and We Work Remotely list pages, not their postings (#1614)", () => {
    for (const u of [
      "https://www.builtinnyc.com/jobs/design-ux",
      "https://builtin.com/jobs/remote/design-ux",
      "https://builtin.com/jobs?search=product+designer",
      "https://www.dice.com/jobs?q=designer",
      "https://www.ycombinator.com/jobs/role/design",
      "https://www.ycombinator.com/jobs",
      "https://remoteok.com/remote-design-jobs",
      "https://weworkremotely.com/categories/remote-design-jobs",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://builtin.com/job/product-designer/123456",
      "https://www.builtinnyc.com/job/senior-product-designer/987654",
      "https://www.dice.com/job-detail/0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b",
      "https://www.ycombinator.com/companies/acme/jobs/AbC123-product-designer",
      "https://remoteok.com/remote-jobs/123456-remote-product-designer-acme",
      "https://weworkremotely.com/remote-jobs/acme-product-designer",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops USAJOBS, governmentjobs.com, K12JobSpot and AppliTrack list pages, not their postings (#2438)", () => {
    for (const u of [
      "https://www.usajobs.gov/search/results/?k=nurse&l=Denver",
      "https://www.usajobs.gov/Search/Results?k=nurse",
      "https://www.governmentjobs.com/careers/denver",
      "https://www.governmentjobs.com/careers/denver/?department[0]=Planning",
      "https://www.k12jobspot.com/Search/Opportunities?keyword=teacher&location=Denver",
      "https://www.applitrack.com/denver/onlineapp/default.aspx?Category=Teaching",
      "https://www.applitrack.com/denver/onlineapp/default.aspx?all=1",
      "https://www.applitrack.com/denver/onlineapp/",
      "https://denver.applitrack.com/onlineapp/default.aspx",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://www.usajobs.gov/job/812345600",
      "https://www.usajobs.gov/GetJob/ViewDetails/812345600",
      "https://www.governmentjobs.com/careers/denver/jobs/4512345/senior-planner",
      "https://www.k12jobspot.com/Job/1234567",
      "https://www.applitrack.com/denver/onlineapp/default.aspx?AppliTrackJobId=1234&AppliTrackLayoutMode=detail",
      "https://www.applitrack.com/denver/onlineapp/default.aspx?Category=Teaching&AppliTrackJobId=1234",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops Reed, Totaljobs, Seek, StepStone, The Muse and Jooble search pages, not their postings (#2492)", () => {
    for (const u of [
      "https://www.reed.co.uk/jobs/product-designer-jobs",
      "https://www.reed.co.uk/jobs/product-designer-jobs-in-london",
      "https://www.reed.co.uk/jobs?keywords=designer",
      "https://www.totaljobs.com/jobs/product-designer",
      "https://www.totaljobs.com/jobs/product-designer/in-london?radius=10",
      "https://www.cwjobs.co.uk/jobs/devops",
      "https://www.seek.com.au/product-designer-jobs",
      "https://www.seek.com.au/product-designer-jobs/in-All-Sydney-NSW",
      "https://www.seek.co.nz/jobs?keywords=designer",
      "https://www.stepstone.de/jobs/designer",
      "https://www.stepstone.de/jobs/designer/in-berlin",
      "https://www.themuse.com/search/keyword/designer",
      "https://www.themuse.com/search?keyword=designer",
      "https://jooble.org/SearchResult?ukw=designer",
      "https://uk.jooble.org/jobs-product-designer/London",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://www.reed.co.uk/jobs/product-designer/51234567",
      "https://www.totaljobs.com/job/product-designer/acme-job12345678",
      "https://www.seek.com.au/job/71234567",
      "https://www.stepstone.de/stellenangebote--Designer-Berlin-Acme-GmbH--1234567-inline.html",
      "https://www.themuse.com/jobs/acme/senior-product-designer",
      "https://jooble.org/desc/-1234567890123456789",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops board pages named '<title>-jobs', Remotive's and Adzuna's category pages, not their postings (#2572)", () => {
    for (const u of [
      "https://www.naukri.com/product-designer-jobs",
      "https://www.naukri.com/product-designer-jobs-in-bangalore",
      "https://startup.jobs/product-designer-jobs",
      "https://www.careerjet.com/product-designer-jobs.html",
      "https://jobspresso.co/remote-design-jobs/",
      "https://www.jobsora.com/jobs-product-designer",
      "https://remotive.com/remote-jobs/design",
      "https://www.adzuna.co.uk/jobs/product-designer",
      "https://www.adzuna.com/jobs?q=designer",
      "https://acme.com/careers/engineering-jobs",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://www.naukri.com/job-listings-product-designer-acme-bangalore-5-to-8-years-011224001234",
      "https://startup.jobs/senior-product-designer-acme-123456",
      "https://remotive.com/remote-jobs/design/senior-product-designer-1234567",
      "https://www.adzuna.co.uk/jobs/details/4567890123",
      "https://www.adzuna.co.uk/details/4567890123",
      "https://acme.com/careers/senior-designer",
      "https://boards.greenhouse.io/acme/jobs/4001234005",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops jobs.ch, InfoJobs, Catho, Computrabajo, Jobindex, Platsbanken and Himalayas search pages, not their postings (#2588)", () => {
    for (const u of [
      "https://www.jobs.ch/en/vacancies/?term=designer",
      "https://www.jobs.ch/de/stellenangebote/?term=designer",
      "https://www.infojobs.net/ofertas-trabajo/designer",
      "https://www.infojobs.net/ofertas-trabajo?keyword=designer",
      "https://www.catho.com.br/vagas/designer/",
      "https://www.catho.com.br/vagas/designer/sao-paulo-sp/",
      "https://www.computrabajo.com/trabajo-de-designer",
      "https://mx.computrabajo.com/empleos-en-jalisco",
      "https://www.jobindex.dk/jobsoegning?q=designer",
      "https://arbetsformedlingen.se/platsbanken/annonser?q=designer",
      "https://himalayas.app/jobs/design",
      "https://himalayas.app/jobs/countries/canada",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://www.jobs.ch/en/vacancies/detail/1b2c3d4e-0000-4000-8000-123456789abc/",
      "https://www.infojobs.net/madrid/disenador-ux/of-i1234567890abcdef",
      "https://www.catho.com.br/vagas/designer-ux/12345678/",
      "https://mx.computrabajo.com/ofertas-de-trabajo/oferta-de-trabajo-de-disenador-ux-en-guadalajara-ABC123DEF456",
      "https://arbetsformedlingen.se/platsbanken/annonser/29012345",
      "https://himalayas.app/companies/acme/jobs/senior-product-designer",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops remote.co, FlexJobs, Remote Rocketship and Authentic Jobs list pages, not their postings (#2665)", () => {
    for (const u of [
      "https://remote.co/remote-jobs/designer/",
      "https://remote.co/remote-jobs/",
      "https://www.flexjobs.com/remote-jobs/design",
      "https://www.flexjobs.com/remote-jobs/graphic-design/new-york",
      "https://www.flexjobs.com/search?search=designer",
      "https://www.remoterocketship.com/jobs/product-designer",
      "https://www.remoterocketship.com/jobs?page=2",
      "https://authenticjobs.com/?search_keywords=designer",
      "https://authenticjobs.com/",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://remote.co/job/senior-product-designer-acme/",
      "https://www.flexjobs.com/publicjobs/senior-designer-1234567",
      "https://www.flexjobs.com/HostedJob.aspx?id=1234567",
      "https://www.remoterocketship.com/company/acme/jobs/senior-product-designer-united-states-remote",
      "https://authenticjobs.com/job/12345/senior-product-designer/",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops an ATS board home that names no job", () => {
    for (const u of [
      "https://jobs.lever.co/acme",
      "https://jobs.eu.lever.co/acme?team=Design",
      "https://job-boards.greenhouse.io/acme",
      "https://boards.greenhouse.io/embed/job_board?for=acme",
      "https://jobs.ashbyhq.com/acme",
      "https://acme.wd1.myworkdayjobs.com/External",
      "https://acme.wd1.myworkdayjobs.com/en-US/External?q=design",
      "https://wd3.myworkdaysite.com/recruiting/acme/External",
    ])
      expect(listPage(u), u).toBe(true);
  });

  it("drops a company's job search with a query, not a job its query names (#1806)", () => {
    for (const u of [
      "https://acme.com/jobs?page=2",
      "https://careers.acme.com/jobs/?location=New%20York",
      "https://www.metacareers.com/jobs?q=designer&teams[0]=Design",
      "https://acme.com/careers/jobs?department=design&sort=new",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://acme.com/careers/jobs?gh_jid=4001234005",
      "https://acme.com/jobs?jobId=abc12",
      "https://acme.com/jobs?id=r-55",
      "https://acme.com/jobs?job=senior-product-designer",
      "https://acme.com/jobs?req=R123",
      "https://acme.com/jobs?ref=12345",
      "https://acme.com/jobs?utm_source=x&opening=0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops a company's careers home and search, not a job under it (#1820)", () => {
    for (const u of [
      "https://acme.com/careers",
      "https://www.acme.com/careers/",
      "https://acme.com/careers?team=design",
      "https://acme.com/careers/search",
      "https://acme.com/job-search?q=designer",
      "https://acme.com/open-positions",
      "https://acme.com/en/careers/open-roles",
      "https://careers.acme.com/",
      "https://jobs.acme.co.uk",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://acme.com/careers/product-designer-1234",
      "https://acme.com/careers?gh_jid=4001234005",
      "https://acme.com/careers/?jobId=abc12",
      "https://acme.com/careers#/jobs/123",
      "https://careers.acme.com/job/senior-designer",
      "https://careers.acme.com/?id=r-55",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops a Phenom careers home and search and more list paths, not a job under them (#1857)", () => {
    for (const u of [
      "https://careers.acme.com/us/en",
      "https://careers.acme.com/us/en/",
      "https://careers.acme.com/en-gb",
      "https://careers.acme.com/us/en/search-results",
      "https://careers.acme.com/us/en/search-results?keywords=designer",
      "https://acme.com/jobs/search",
      "https://acme.com/careers/all-jobs",
      "https://acme.com/careers/job-listings",
      "https://acme.com/careers/positions",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://careers.acme.com/us/en/job/R12345/Product-Designer",
      "https://careers.acme.com/us/en/job/R12345",
      "https://careers.acme.com/design",
      "https://acme.com/careers/positions/product-designer",
      "https://careers.acme.com/role",
      "https://careers.acme.com/us/en/design",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops a career site's category, area and place pages, not a posting with an ID (#2349)", () => {
    for (const u of [
      "https://careers.wexnermedical.osu.edu/career-areas/nursing",
      "https://www.nationwidechildrens.org/careers/whats-your-passion/nursing-careers",
      "https://jobs.lifepointhealth.net/jobs/location/OH/Columbus/",
      "https://www.ayahealthcare.com/healthcare-jobs/nursing/registered-nurse/state/ohio/city/columbus/",
      "https://acme.com/careers/departments/engineering",
      "https://acme.com/careers/category/nursing",
      // A page number is not a job ID.
      "https://jobs.trinity-health.org/c/nursing-jobs?from=1350&s=1",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://tlcnursing.com/healthcare/jobs/travel-registered-nurse-rn-icu-columbus-job-1004618/",
      "https://www.medicaljobsinternational.com/jobs/6833578/travel-critical-care-float-rn-2462-per-week",
      "https://jobs.trinity-health.org/job/TRHEUS00699174MOUNTCARMELENUS/Practice-Setting-Coordinator-Nurse-Educator-Critical-Care",
      "https://jobs.clevelandclinic.org/job/24077315/coordinator-surgery-special-unit-columbus-oh/",
      "https://acme.com/careers/locations/columbus/charge-nurse-icu-48213",
      "https://careers.acme.com/nursing",
      "https://acme.com/careers/nursing-jobs?jobId=4401",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops an Oracle Recruiting Cloud or Avature board, not a posting there (#1881)", () => {
    const oc = "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX";
    for (const u of [oc, `${oc}/`, `${oc}/requisitions`, `${oc}/requisitions?keyword=designer&mode=location`, "https://ea.avature.net/en_US/careers/SearchJobs", "https://ea.avature.net/careers/SearchJobs/?keyword=designer"])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      `${oc}/job/12345`,
      `${oc}/job/12345/?utm_medium=jobshare`,
      `${oc}/requisitions/preview/12345`,
      "https://acme.fa.us2.oraclecloud.com/fscmUI/faces/FuseWelcome",
      "https://ea.avature.net/en_US/careers/JobDetail/Senior-UX-Designer/12345",
      "https://ea.avature.net/careers/JobDetail?jobId=12345",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops a careers site's /search/ page with a query, not a job named in it (#1882)", () => {
    for (const u of [
      "https://careers.acme.com/search/?q=designer&locationsearch=",
      "https://jobs.acme.com/search/?q=&sortColumn=referencedate&sortDirection=desc",
      "https://acme.com/search/",
      "https://acme.com/en/search",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://careers.acme.com/search/?jobId=12345",
      "https://careers.acme.com/search/?q=designer&req=4012345",
      "https://careers.acme.com/job/New-York-Product-Designer-NY-10001/1234567/",
      "https://acme.com/careers/search-designer",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops a /jobs/results search page, not a posting under it (#2664)", () => {
    for (const u of [
      "https://www.google.com/about/careers/applications/jobs/results?q=designer",
      "https://www.google.com/about/careers/applications/jobs/results/?location=New%20York",
      "https://careers.acme.com/jobs/results?keywords=design",
      "https://acme.com/jobs/search/results",
      "https://acme.com/careers/search/results?q=designer",
      "https://acme.com/search-jobs/results?keywords=designer",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://www.google.com/about/careers/applications/jobs/results/1234567890123-senior-ux-designer",
      "https://www.google.com/about/careers/applications/jobs/results/1234567890123-senior-ux-designer?q=designer",
      "https://careers.acme.com/jobs/results?jobId=12345",
      "https://acme.com/research/results",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("keeps single postings, on those sites too", () => {
    for (const u of [
      "https://www.glassdoor.com/job-listing/ux-director-acme-JV_IC1132348_KO0,11_KE12,16.htm?jl=1009",
      "https://www.indeed.com/viewjob?jk=abc123",
      "https://www.linkedin.com/jobs/view/4012345678",
      "https://www.linkedin.com/jobs/view/senior-ux-director-at-acme-4012345678",
      "https://ca.linkedin.com/jobs/view/ux-director-at-acme-4012345678?trk=public_jobs",
      "https://jobs.lever.co/acme/0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b",
      "https://jobs.lever.co/acme/0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b/apply",
      "https://job-boards.greenhouse.io/acme/jobs/4001234005",
      "https://boards.greenhouse.io/embed/job_app?for=acme&token=4001234005",
      "https://jobs.ashbyhq.com/acme/0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b",
      "https://acme.wd1.myworkdayjobs.com/en-US/External/job/New-York-NY/UX-Director_R12345",
      "https://wd3.myworkdaysite.com/recruiting/acme/External/job/New-York/UX-Director_R12345",
      "https://careers.acme.com/jobs/101-ux-director",
      "not a url",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops SmartRecruiters, Workable, Teamtailor, iCIMS, Taleo and Paylocity board pages, not their postings (#1613)", () => {
    for (const u of [
      "https://careers.smartrecruiters.com/Acme",
      "https://jobs.smartrecruiters.com/Acme",
      "https://apply.workable.com/acme/",
      "https://acme.teamtailor.com/",
      "https://acme.teamtailor.com/departments/design",
      "https://careers-acme.icims.com/jobs/intro",
      "https://acme.taleo.net/careersection/2/jobsearch.ftl",
      "https://recruiting.paylocity.com/Recruiting/Jobs/All/0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b/Acme-Inc",
      "https://jobs.dayforcehcm.com/en-US/acme/CANDIDATEPORTAL",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://jobs.smartrecruiters.com/Acme/743999912345678-product-designer",
      "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/0c3f1a2b-4d5e-6f70-8a9b-0c1d2e3f4a5b",
      "https://apply.workable.com/acme/j/ABC123DEF/",
      "https://acme.workable.com/jobs/123456",
      "https://jobs.workable.com/view/abc/product-designer-at-acme",
      "https://acme.teamtailor.com/jobs/12345-designer",
      "https://careers-acme.icims.com/jobs/1234/designer/job",
      "https://acme.taleo.net/careersection/2/jobdetail.ftl?job=ABC",
      "https://chk.tbe.taleo.net/chk01/ats/careers/v2/viewRequisition?org=ACME&cws=39&rid=1234",
      "https://recruiting.paylocity.com/Recruiting/Jobs/Details/123456",
      "https://jobs.dayforcehcm.com/en-US/acme/CANDIDATEPORTAL/jobs/12345",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops BambooHR, Recruitee, Personio, JazzHR and Jobvite board homes, not their postings (#1812)", () => {
    for (const u of [
      "https://acme.bamboohr.com/careers",
      "https://acme.bamboohr.com/careers/",
      "https://acme.recruitee.com/",
      "https://acme.recruitee.com/?department=design",
      "https://acme.jobs.personio.de/",
      "https://acme.jobs.personio.com/?language=en",
      "https://acme.applytojob.com/",
      "https://acme.applytojob.com/apply",
      "https://acme.applytojob.com/apply/jobs",
      "https://jobs.jobvite.com/acme",
      "https://jobs.jobvite.com/acme/search?q=design",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://acme.bamboohr.com/careers/123",
      "https://acme.bamboohr.com/careers/123?source=linkedin",
      "https://acme.bamboohr.com/jobs/view.php?id=45",
      "https://acme.recruitee.com/o/product-designer",
      "https://acme.recruitee.com/o/product-designer/c/new",
      "https://acme.jobs.personio.de/job/123456",
      "https://acme.jobs.personio.de/job/123456?language=en&display=en",
      "https://acme.applytojob.com/apply/AbC123xYz/Product-Designer",
      "https://jobs.jobvite.com/acme/job/oAbC123x",
      "https://jobs.jobvite.com/acme/job/oAbC123x/apply",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops a Rippling board home, not its postings (#1902)", () => {
    for (const u of ["https://ats.rippling.com/acme", "https://ats.rippling.com/acme/", "https://ats.rippling.com/en-GB/acme", "https://ats.rippling.com/acme/jobs"])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://ats.rippling.com/acme/jobs/1b2c3d4e-1111-2222-3333-444455556666",
      "https://ats.rippling.com/en-GB/acme/jobs/1b2c3d4e-1111-2222-3333-444455556666",
      "https://ats.rippling.com/acme/jobs/1b2c3d4e-1111-2222-3333-444455556666/apply?step=application",
    ])
      expect(listPage(u), u).toBe(false);
  });

  it("drops Gem, Breezy HR, Pinpoint, Polymer and Trakstar Hire board homes, not their postings (#1856)", () => {
    for (const u of [
      "https://jobs.gem.com/acme",
      "https://jobs.gem.com/acme/",
      "https://acme.breezy.hr/",
      "https://acme.breezy.hr/?department=design",
      "https://acme.pinpointhq.com/",
      "https://acme.pinpointhq.com/en",
      "https://acme.pinpointhq.com/postings",
      "https://jobs.polymer.co/acme",
      "https://acme.hire.trakstar.com/",
      "https://acme.hire.trakstar.com/jobs",
    ])
      expect(listPage(u), u).toBe(true);
    for (const u of [
      "https://jobs.gem.com/acme/am9icG9zdDo0NjU3",
      "https://acme.breezy.hr/p/1a2b3c4d5e6f-product-designer",
      "https://acme.breezy.hr/p/1a2b3c4d5e6f-product-designer/apply",
      "https://acme.pinpointhq.com/postings/1b2c3d4e-1111-2222-3333-444455556666",
      "https://acme.pinpointhq.com/en/postings/1b2c3d4e-1111-2222-3333-444455556666",
      "https://jobs.polymer.co/acme/12345",
      "https://acme.hire.trakstar.com/jobs/fk0abc/",
    ])
      expect(listPage(u), u).toBe(false);
  });
});

describe("jobPageUrl: a board search link that names one job is that job (#1813)", () => {
  it("turns LinkedIn, Indeed and Glassdoor search links into the job's own page, on the same country site", () => {
    expect(jobPageUrl("https://www.linkedin.com/jobs/collections/recommended/?currentJobId=3912345678")).toBe("https://www.linkedin.com/jobs/view/3912345678/");
    expect(jobPageUrl("https://uk.linkedin.com/jobs/search/?currentJobId=3912345678&keywords=designer")).toBe("https://uk.linkedin.com/jobs/view/3912345678/");
    expect(jobPageUrl("https://www.indeed.com/jobs?q=designer&vjk=0123456789abcdef")).toBe("https://www.indeed.com/viewjob?jk=0123456789abcdef");
    expect(jobPageUrl("https://uk.indeed.com/jobs?q=designer&l=London&vjk=0123456789ABCDEF")).toBe("https://uk.indeed.com/viewjob?jk=0123456789abcdef");
    expect(jobPageUrl("https://www.glassdoor.com/Job/new-york-designer-jobs-SRCH_IL.0,8.htm?jl=1009123456")).toBe(
      "https://www.glassdoor.com/partner/jobListing.htm?jobListingId=1009123456",
    );
  });

  it("keeps the job's own page and every other link as written", () => {
    for (const u of [
      "https://www.linkedin.com/jobs/view/product-designer-at-acme-3912345678",
      "https://www.indeed.com/viewjob?jk=0123456789abcdef&from=serp",
      "https://www.glassdoor.com/partner/jobListing.htm?jobListingId=1009123456&pos=101",
      "https://www.linkedin.com/jobs/search/?keywords=designer",
      "https://www.indeed.com/jobs?q=designer",
      "https://job-boards.greenhouse.io/acme/jobs/4012345",
      "https://acme.com/careers/jobs",
      "not a url",
    ])
      expect(jobPageUrl(u), u).toBe(u);
  });

  it("is read as one job, not a list page, and keys like the job's own page", () => {
    for (const u of [
      "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=3912345678",
      "https://www.indeed.com/jobs?q=designer&vjk=0123456789abcdef",
      "https://www.glassdoor.com/Job/new-york-designer-jobs-SRCH_IL.0,8.htm?jl=1009123456",
    ]) {
      expect(listPage(u), u).toBe(true);
      expect(listPage(jobPageUrl(u)), u).toBe(false);
      expect(jobKey(jobPageUrl(u)), u).toBe(jobKey(u));
    }
  });
});

describe("hiddenByFloor (#1963)", () => {
  const find = { compMin: 102000, compMax: 115000, currency: "USD", addedVia: "agent", pinned: false, stage: "Not applied", applied: false };
  it("hides a range that tops out under the floor", () => {
    expect(hiddenByFloor(find, 220000)).toBe(true);
  });
  it("shows a range that straddles or meets the floor", () => {
    expect(hiddenByFloor({ ...find, compMin: 200000, compMax: 240000 }, 220000)).toBe(false);
    expect(hiddenByFloor({ ...find, compMin: 200000, compMax: 220000 }, 220000)).toBe(false);
  });
  it("shows a find with no pay posted, and every find when there is no floor", () => {
    expect(hiddenByFloor({ ...find, compMin: null, compMax: null }, 220000)).toBe(false);
    expect(hiddenByFloor(find, null)).toBe(false);
  });
  it("counts one number as the top", () => {
    expect(hiddenByFloor({ ...find, compMin: 150000, compMax: null }, 220000)).toBe(true);
  });
  it("leaves pay in another currency, a link the person added, and a find they acted on", () => {
    expect(hiddenByFloor({ ...find, currency: "GBP" }, 220000)).toBe(false);
    expect(hiddenByFloor({ ...find, addedVia: "manual" }, 220000)).toBe(false);
    expect(hiddenByFloor({ ...find, pinned: true }, 220000)).toBe(false);
    expect(hiddenByFloor({ ...find, stage: "Applied" }, 220000)).toBe(false);
    expect(hiddenByFloor({ ...find, applied: true }, 220000)).toBe(false);
  });
});

describe("fullTitle (#838, #2151)", () => {
  it("keeps the parenthetical, so two teams stay two jobs", () => {
    expect(fullTitle("Product Designer (Payments)")).toBe("product designer payments");
    expect(fullTitle("Product Designer (Payments)")).not.toBe(fullTitle("Product Designer (Identity)"));
  });
  it("folds case, accents and punctuation the same way the fingerprint does", () => {
    expect(fullTitle("Sénior UX/UI Designer — Café")).toBe("senior ux ui designer cafe");
    expect(fullTitle("  Lead,  Design  ")).toBe("lead design");
  });
  it("keeps words in other scripts", () => {
    expect(fullTitle("デザイナー")).not.toBe("");
    expect(fullTitle("デザイナー")).not.toBe(fullTitle("エンジニア"));
  });
});

describe("legal forms from Denmark, Norway and Central Europe (#2615)", () => {
  const k = (c: string) => fingerprint(c, "Senior Product Designer", "Copenhagen");
  it.each(["Acme ApS", "Acme ASA", "Acme Sp. z o.o.", "Acme sp. z o. o.", "Acme Sp.z o.o.", "Acme s.r.o.", "Acme, s.r.o.", "Acme Kft.", "Acme Zrt.", "Acme d.o.o."])("%s is Acme", (c) => {
    expect(bareCompany(c)).toBe("Acme");
    expect(k(c)).toBe(k("Acme"));
  });
  it("leaves the bare Norwegian AS and words that only look like a form", () => {
    expect(bareCompany("Acme AS")).toBe("Acme AS");
    expect(bareCompany("Kraft Aps Group")).toBe("Kraft Aps Group");
    expect(bareCompany("ApS")).toBe("ApS");
  });
  it("keeps the key from before #2615 for a posting saved with the form", () => {
    expect(formFingerprint("Acme ApS", "Designer", "Oslo")).not.toBe(fingerprint("Acme ApS", "Designer", "Oslo"));
    expect(formFingerprint("Acme Inc.", "Designer", "Oslo")).toBe(fingerprint("Acme Inc.", "Designer", "Oslo"));
  });
});

describe("'User Experience' is UX and 'User Interface' is UI in the title (#2616)", () => {
  const k = (t: string) => fingerprint("Acme", t, "Remote");
  it("keys both spellings as one", () => {
    expect(k("Lead User Experience Designer")).toBe(k("Lead UX Designer"));
    expect(k("Senior User Interface Engineer")).toBe(k("Sr. UI Engineer"));
    expect(k("User Experience/User Interface Designer")).toBe(k("UX/UI Designer"));
    expect(k("Director of User Experience")).toBe(k("Director, UX"));
  });
  it("leaves other titles apart", () => {
    expect(k("User Researcher")).not.toBe(k("UX Researcher"));
    expect(k("Customer Experience Designer")).not.toBe(k("UX Designer"));
  });
  it("keeps the key from before #2616 for a posting saved with the long form", () => {
    expect(uxFingerprint("Acme", "User Experience Designer", "Remote")).not.toBe(fingerprint("Acme", "User Experience Designer", "Remote"));
    expect(uxFingerprint("Acme", "UX Designer", "Remote")).toBe(fingerprint("Acme", "UX Designer", "Remote"));
    expect(uxFingerprint("Acme ApS", "Designer", "Oslo")).toBe(fingerprint("Acme ApS", "Designer", "Oslo"));
  });
});

describe("an employment type after a dash, comma or bar (#2618)", () => {
  const k = (t: string) => fingerprint("Acme", t, "New York, NY");
  it.each([
    "Product Designer - Contract",
    "Product Designer, Contract",
    "Product Designer – Full-time",
    "Product Designer | Full Time",
    "Product Designer - Part-time",
    "Product Designer - Temporary",
    "Product Designer - Freelance",
    "Product Designer - Permanent",
    "Product Designer - Contract to Hire",
    "Product Designer - 6 Month Contract",
  ])("%s is Product Designer", (t) => {
    expect(k(t)).toBe(k("Product Designer"));
    expect(k(t)).toBe(k("Product Designer (Contract)"));
  });
  it("keeps a team or other word after the dash", () => {
    expect(k("Product Designer - Growth")).not.toBe(k("Product Designer"));
    expect(k("Product Designer - Contracts Team")).not.toBe(k("Product Designer"));
    expect(k("Contract Manager")).not.toBe(k("Manager"));
  });
  it("keeps the key from before #2618 for a posting saved with the type", () => {
    expect(typeFingerprint("Acme", "Product Designer - Contract", "Remote")).not.toBe(fingerprint("Acme", "Product Designer - Contract", "Remote"));
    expect(typeFingerprint("Acme", "Product Designer", "Remote")).toBe(fingerprint("Acme", "Product Designer", "Remote"));
    expect(uxFingerprint("Acme", "UX Designer", "Remote")).toBe(fingerprint("Acme", "UX Designer", "Remote"));
  });
});

describe("'UI/UX' and 'UX/UI' are one pair in the title (#2703)", () => {
  const k = (t: string) => fingerprint("Acme", t, "Remote");
  it.each(["UI/UX Designer", "UI / UX Designer", "UI-UX Designer", "UI & UX Designer", "UI and UX Designer", "UX and UI Designer", "User Interface / User Experience Designer", "Senior UI/UX Designer - Remote"])(
    "%s is UX/UI Designer",
    (t) => {
      const want = t.startsWith("Senior") ? k("Senior UX/UI Designer") : k("UX/UI Designer");
      expect(k(t)).toBe(want);
    },
  );
  it("keeps other titles apart", () => {
    expect(k("UI Designer")).not.toBe(k("UX/UI Designer"));
    expect(k("UX Designer")).not.toBe(k("UX/UI Designer"));
    expect(k("UI Engineer, UX Team")).not.toBe(k("UX/UI Engineer"));
  });
  it("keeps the key from before #2703 for a posting saved as UI/UX", () => {
    expect(pairFingerprint("Acme", "UI/UX Designer", "Remote")).not.toBe(fingerprint("Acme", "UI/UX Designer", "Remote"));
    expect(pairFingerprint("Acme", "UX/UI Designer", "Remote")).toBe(fingerprint("Acme", "UX/UI Designer", "Remote"));
    expect(pairFingerprint("Acme", "Product Designer - Contract", "Remote")).toBe(fingerprint("Acme", "Product Designer - Contract", "Remote"));
    expect(typeFingerprint("Acme", "UI/UX Designer - Contract", "Remote")).not.toBe(fingerprint("Acme", "UI/UX Designer - Contract", "Remote"));
    expect(typeFingerprint("Acme", "UX Designer", "Remote")).toBe(fingerprint("Acme", "UX Designer", "Remote"));
  });
});

describe("a requisition number in the title is not part of the job (#2705)", () => {
  const k = (t: string) => fingerprint("Acme", t, "Remote");
  it.each([
    "Product Designer [REQ-1234]",
    "Product Designer - JR12345",
    "Product Designer | Req #4410",
    "Product Designer #123",
    "R0123456 Product Designer",
    "Product Designer - 2024-0815",
    "Product Designer (R-01234)",
    "Product Designer - Job ID: 98765",
    "Product Designer, Requisition 77881",
    "REQ-1234 - Product Designer",
    "Product Designer – 104552",
  ])("%s is Product Designer", (t) => {
    expect(k(t)).toBe(k("Product Designer"));
  });
  it("keeps a short number, a level and a year", () => {
    expect(k("Product Designer 2")).not.toBe(k("Product Designer"));
    expect(k("Product Designer, Level 3")).not.toBe(k("Product Designer"));
    expect(k("Product Design Intern 2025")).not.toBe(k("Product Design Intern 2026"));
    expect(k("C# Developer")).not.toBe(k("Developer"));
    expect(k("Job Coach")).not.toBe(k("Coach"));
  });
  it("still drops a place after the number", () => {
    expect(fingerprint("Acme", "Product Designer - New York - JR12345", "New York, NY")).toBe(fingerprint("Acme", "Product Designer", "New York, NY"));
  });
  it("keeps the key from before #2705 for a posting saved with its number", () => {
    expect(reqFingerprint("Acme", "Product Designer - JR12345", "Remote")).not.toBe(k("Product Designer - JR12345"));
    expect(reqFingerprint("Acme", "Product Designer", "Remote")).toBe(k("Product Designer"));
  });
});

describe("a bracket with a comma or dash in the title is dropped whole (#2714)", () => {
  const k = (t: string) => fingerprint("Acme", t, "New York, NY");
  it.each([
    ["Senior Product Designer (New York, NY)", "Senior Product Designer"],
    ["Head of Design (Remote - US)", "Head of Design"],
    ["Senior Product Designer [Remote]", "Senior Product Designer"],
    ["Senior Product Designer [New York, NY]", "Senior Product Designer"],
    ["Senior Product Designer (Hybrid, 3 days) - New York", "Senior Product Designer"],
  ])("%s is %s", (a, b) => {
    expect(k(a)).toBe(k(b));
  });
  it("keeps a team after the bracket", () => {
    expect(k("Product Designer (Remote), Payments")).not.toBe(k("Product Designer"));
    expect(k("Product Designer (Remote), Payments")).toBe(k("Product Designer, Payments"));
  });
  it("still tells two bracketed teams apart by the full title", () => {
    expect(fullTitle("Designer [Payments]")).not.toBe(fullTitle("Designer [Identity]"));
  });
  it("keeps the key from before #2714 for a posting saved under it", () => {
    expect(bracketFingerprint("Acme", "Senior Product Designer (New York, NY)", "New York, NY")).not.toBe(k("Senior Product Designer (New York, NY)"));
    expect(bracketFingerprint("Acme", "Senior Product Designer (Remote)", "New York, NY")).toBe(k("Senior Product Designer (Remote)"));
    expect(bracketFingerprint("Acme", "Product Designer - JR12345", "New York, NY")).toBe(k("Product Designer - JR12345"));
  });
});

describe("jobSiteQuery (walkthrough 12-18)", () => {
  it("searches Workday postings where they live", () => {
    expect(jobSiteQuery("Assistant Controller manufacturer Minneapolis site:ashbyhq.com OR site:workday.com")).toBe("Assistant Controller manufacturer Minneapolis site:ashbyhq.com OR site:myworkdayjobs.com");
    expect(jobSiteQuery("Area Director site:www.workday.com")).toBe("Area Director site:myworkdayjobs.com");
  });
  it("leaves other sites alone", () => {
    for (const q of ["Controller site:myworkdayjobs.com", "Controller site:greenhouse.io", "Workday analyst jobs Denver", "site:workday.community"]) expect(jobSiteQuery(q)).toBe(q);
  });
});
