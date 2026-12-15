import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { draftToDocx } from "./docx";
import { agencyWording, parseDraft, shapeResume } from "./resumeLayout";

// The way a model tends to write it: RPM three times, two short freelance gigs, an agency contract
// written the agency's way, and a branding job inside the Citi years.
const messy = `# Eric Devlin
UX Engineering Lead
New York, NY • ericdevlin@me.com

## Summary
Builds design systems that ship.

## Experience
### Vice President, Citi | New York, NY | 01/2025 – Present
- Leads UX engineering.
### Freelance Brand Designer, Studio Nine | New York, NY | 03/2024 – 09/2024
- Branding for a studio.
### UX Engineering Lead, Photon (client: Citi) | New York, NY | 06/2021 – 12/2024
- Built the design system.
### Senior Developer, RPM | New York, NY | 01/2019 – 05/2021
- Led the web team.
### Developer, RPM | New York, NY | 01/2017 – 12/2018
- Shipped sites.
### Junior Developer, RPM | New York, NY | 06/2016 – 12/2016
- Learned the stack.
### Freelance Web Developer, Weather Company | 01/2015 – 06/2015
- Weather pages.
### Freelance Developer, Computer Lunch | 07/2015 – 05/2016
- Game prototypes.

## Education
BFA, Parsons`;

/** Paragraph text and the color of its first run, in order, from the .docx a recruiter opens. */
async function rendered(md: string, accent?: string) {
  const zip = await JSZip.loadAsync(await draftToDocx(md, "Resume", { template: "cool", accent }));
  const xml = await zip.file("word/document.xml")!.async("string");
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map(([p]) => ({
    text: [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:tab\/>/g)].map((m) => m[1] ?? "\t").join(""),
    color: p.match(/<w:color w:val="([0-9A-F]{6})"/)?.[1],
  }));
}

describe("Experience shape in code (#137)", () => {
  const r = shapeResume(messy);

  it("puts each employer's titles under one heading, newest first", () => {
    const b = parseDraft(r.md);
    expect(b.filter((x) => x.t === "role" && /RPM/.test(x.text))).toEqual([{ t: "role", text: "RPM | New York, NY", right: "06/2016 – 05/2021" }]);
    const i = b.findIndex((x) => x.t === "role" && x.text.startsWith("RPM"));
    expect(b.slice(i + 1).filter((x) => x.t === "subrole").slice(0, 3).map((x) => x.text)).toEqual(["Senior Developer", "Developer", "Junior Developer"]);
  });

  it("writes agency contracts the recruiter way and keeps them with the brand", () => {
    expect(agencyWording("UX Engineering Lead, Photon (client: Citi)")).toBe("UX Engineering Lead (contract via Photon), Citi");
    expect(agencyWording("UX Engineering Lead, Citi (via Photon)")).toBe("UX Engineering Lead (contract via Photon), Citi");
    expect(agencyWording("UX Engineering Lead (contract via Photon), Citi")).toBe("UX Engineering Lead (contract via Photon), Citi");
    const b = parseDraft(r.md);
    expect(b.filter((x) => x.t === "role" && /Citi/.test(x.text))).toEqual([{ t: "role", text: "Citi | New York, NY", right: "06/2021 – Present" }]);
    expect(b.filter((x) => x.t === "subrole").slice(0, 2).map((x) => x.text)).toEqual(["Vice President", "UX Engineering Lead (contract via Photon)"]);
  });

  it("keeps a title with a comma whole when it groups one employer's roles (#1267)", () => {
    const md = `# A\n\n## Experience\n### Director, UX, Acme | NYC | 2019 – Present\n- One thing done here well.\n### Senior Manager, UX, Acme | NYC | 2016 – 2019\n- Another thing done well.\n### Designer, Globex, Inc. (Paris, France) | 2014 – 2016\n- Earlier work.\n### Intern, Globex, Inc. (Paris, France) | 2013 – 2014\n- First job.\n`;
    const s = shapeResume(md);
    const b = parseDraft(s.md);
    expect(b.filter((x) => x.t === "role").map((x) => x.text)).toEqual(["Acme | NYC", "Globex, Inc. (Paris, France)"]);
    expect(b.filter((x) => x.t === "subrole").map((x) => x.text)).toEqual(["Director, UX", "Senior Manager, UX", "Designer", "Intern"]);
    expect(s.fixed.join(" ")).toContain("titles at Acme under one heading");
  });

  it("keeps a title with a comma whole in the agency wording (#1367)", () => {
    expect(agencyWording("Director, UX, Acme (via Photon)")).toBe("Director, UX (contract via Photon), Acme");
    expect(agencyWording("Director, UX, Photon (client: Acme)")).toBe("Director, UX (contract via Photon), Acme");
    expect(agencyWording("Designer, Globex, Inc. (via Photon)")).toBe("Designer (contract via Photon), Globex, Inc.");
    expect(agencyWording("Designer (via Photon)")).toBe("Designer (via Photon)");
    const md = `# A\n\n## Experience\n### Director, UX, Acme (via Photon) | NYC | 2019 – Present\n- Led the design system.\n`;
    expect(parseDraft(shapeResume(md).md).find((b) => b.t === "role")?.text).toBe("Director, UX (contract via Photon), Acme | NYC");
  });

  it("leaves a company note that starts like a keyword alone (#1152)", () => {
    for (const line of ["Product Designer, Meta (formerly Facebook)", "UX Lead, Acme (Fortune 500 retailer)", "Engineer, Initech (Atlanta office)", "Designer, Globex (Client Services)"])
      expect(agencyWording(line)).toBe(line);
    expect(agencyWording("Designer, Photon (for Acme)")).toBe("Designer (contract via Photon), Acme");
    expect(agencyWording("Designer, Photon (at Acme)")).toBe("Designer (contract via Photon), Acme");
    expect(agencyWording("Designer, Photon (on assignment to Acme)")).toBe("Designer (contract via Photon), Acme");
  });

  it("shows freelance once, as an umbrella with the clients named", () => {
    const b = parseDraft(r.md);
    const all = b.map((x) => x.t === "section" && x.text);
    const roles = b.slice(all.indexOf("Experience"), all.indexOf("Selected Projects")).filter((x) => x.t === "role");
    expect(roles.filter((x) => /freelance/i.test(x.text))).toEqual([{ t: "role", text: "Freelance", right: "01/2015 – 05/2016" }]);
    const i = b.findIndex((x) => x.t === "role" && x.text === "Freelance");
    expect(b.slice(i + 1).filter((x) => x.t === "subrole").map((x) => x.text)).toEqual(["Developer, Computer Lunch", "Web Developer, Weather Company"]);
  });

  it("moves side work that overlaps a job to Selected Projects", () => {
    const b = parseDraft(r.md);
    const sections = b.flatMap((x, i) => (x.t === "section" ? [[x.text, i] as const] : []));
    expect(sections.map((s) => s[0])).toEqual(["Summary", "Experience", "Selected Projects", "Education"]);
    const proj = sections.find((s) => s[0] === "Selected Projects")![1];
    expect(b[proj + 1]).toEqual({ t: "role", text: "Freelance Brand Designer, Studio Nine | New York, NY", right: "03/2024 – 09/2024" });
    expect(r.fixed.join(" ")).toContain("Selected Projects");
  });

  it("keeps every bullet", () => {
    for (const l of messy.split("\n").filter((l) => l.startsWith("- "))) expect(r.md).toContain(l);
  });

  it("leaves a resume that already follows the rules untouched", () => {
    expect(shapeResume(r.md)).toEqual({ md: r.md, fixed: [] });
  });

  it("doesn't group or move jobs that don't overlap and have different employers", () => {
    const plain = "# A\n\n## Experience\n### Lead, Acme | 2020 – Present\n- x\n### Dev, Beta | 2015 – 2019\n- y";
    expect(shapeResume(plain).fixed).toEqual([]);
  });

  it("keeps a current job in Experience when an older job also runs to Present (#916)", () => {
    const md = "# A\n\n## Experience\n### Senior Engineer, BigCo | 03/2021 – Present\n- x\n### Founder, Doe Studio | 2015 – Present\n- y";
    const r = shapeResume(md);
    expect(r.md).not.toContain("Selected Projects");
    expect(r.md).toContain("### Senior Engineer, BigCo | 03/2021 – Present");
    expect(r.fixed.join(" ")).not.toContain("Selected Projects");
  });

  it("keeps a year-only job in Experience when it shares a year with another job (#939)", () => {
    const md = "# M\n## Experience\n### Designer, Beta | NY | 2021 – 2022\n- b\n### Designer, Alpha | NY | 2018 – 2021\n- a\n### Intern, Gamma | NY | 2018\n- g\n";
    const r = shapeResume(md);
    expect(r.md).not.toContain("Selected Projects");
    expect(r.fixed.join(" ")).not.toContain("Selected Projects");
    expect(parseDraft(r.md).filter((x) => x.t === "role").map((x) => x.text)).toEqual(["Designer, Beta | NY", "Designer, Alpha | NY", "Intern, Gamma | NY"]);
    // Months on one side only: the other side's bare year still makes the edge a tie.
    expect(shapeResume(md.replace("| 2018\n", "| Jun 2018 – Aug 2018\n")).md).not.toContain("Selected Projects");
    // A year-only job strictly inside another job's years is still side work.
    expect(shapeResume(md.replace("| 2018\n", "| 2019\n")).md).toContain("Selected Projects");
    // Months on both sides: a summer inside the year is containment.
    expect(shapeResume(md.replace("2018 – 2021", "01/2018 – 06/2021").replace("| 2018\n", "| 06/2018 – 08/2018\n")).md).toContain("Selected Projects");
  });

  it("keeps two stints at one employer apart when another job sits between them (#896)", () => {
    const md = `# A

## Experience
### Staff Engineer, Acme | 03/2019 – Present
- Leads platform.
### Senior Engineer, Globex | 06/2015 – 02/2019
- Built billing.
### Engineer, Acme | 01/2012 – 05/2015
- Shipped search.`;
    const out = shapeResume(md);
    const b = parseDraft(out.md);
    expect(b.filter((x) => x.t === "section").map((x) => x.text)).toEqual(["Experience"]);
    expect(b.filter((x) => x.t === "role").map((x) => [x.text, x.right])).toEqual([
      ["Staff Engineer, Acme", "03/2019 – Present"],
      ["Senior Engineer, Globex", "06/2015 – 02/2019"],
      ["Engineer, Acme", "01/2012 – 05/2015"],
    ]);
    expect(out.fixed).toEqual([]);
    // Back to back at one employer, with nothing between, still merges.
    const promo = md.replace(/### Senior Engineer, Globex[^\n]*\n- Built billing.\n/, "").replace("01/2012 – 05/2015", "01/2012 – 02/2019");
    expect(parseDraft(shapeResume(promo).md).filter((x) => x.t === "role").map((x) => x.text)).toEqual(["Acme"]);
  });

  it("keeps the stints apart with year-only dates too (#2406)", () => {
    const md = `# A

## Experience
### Lead Designer, Acme | New York | 2019 – Present
- Leads design.
### Senior Designer, Beta | New York | 2017 – 2019
- Built the design system.
### Designer, Acme | New York | 2015 – 2017
- Shipped onboarding.`;
    const out = shapeResume(md);
    const b = parseDraft(out.md);
    expect(b.filter((x) => x.t === "section").map((x) => x.text)).toEqual(["Experience"]);
    expect(b.filter((x) => x.t === "role").map((x) => x.text)).toEqual(["Lead Designer, Acme | New York", "Senior Designer, Beta | New York", "Designer, Acme | New York"]);
    expect(out.fixed).toEqual([]);
    // A job inside the one year two back-to-back stints share may be either side of the change: they still merge.
    const promo = md.replace("2017 – 2019", "2017").replace("2019 – Present", "2017 – Present");
    expect(parseDraft(shapeResume(promo).md).filter((x) => x.t === "role").map((x) => x.text)).toEqual(["Acme | New York", "Senior Designer, Beta | New York"]);
  });

  it("reads right in the rendered file, not just the data", async () => {
    const p = await rendered(r.md, "4338CA");
    const text = p.map((x) => x.text);
    expect(text.filter((t) => /^RPM\b/.test(t))).toEqual(["RPM | New York, NY\t06/2016 – 05/2021"]);
    expect(text.filter((t) => /RPM/.test(t))).toHaveLength(1);
    const experience = text.slice(text.indexOf("Experience"), text.indexOf("Selected Projects"));
    expect(experience.filter((t) => /^Freelance\b/.test(t))).toEqual(["Freelance\t01/2015 – 05/2016"]);
    const at = (t: string) => text.indexOf(t);
    expect(at("Senior Developer\t01/2019 – 05/2021")).toBeGreaterThan(at("RPM | New York, NY\t06/2016 – 05/2021"));
    expect(at("Developer\t01/2017 – 12/2018")).toBeGreaterThan(at("Senior Developer\t01/2019 – 05/2021"));
    expect(at("Junior Developer\t06/2016 – 12/2016")).toBeGreaterThan(at("Developer\t01/2017 – 12/2018"));
    expect(text).toContain("UX Engineering Lead (contract via Photon)\t06/2021 – 12/2024");
    expect(at("Freelance Brand Designer, Studio Nine | New York, NY\t03/2024 – 09/2024")).toBeGreaterThan(at("Selected Projects"));
    expect(at("Selected Projects")).toBeGreaterThan(at("Experience"));
    expect(at("Freelance Brand Designer, Studio Nine | New York, NY\t03/2024 – 09/2024")).toBeGreaterThan(at("Junior Developer\t06/2016 – 12/2016"));
    // Titles under an employer carry the chosen highlight; the employer heading stays plain ink.
    expect(p.find((x) => x.text.startsWith("Vice President"))?.color).toBe("4338CA");
    expect(p.find((x) => x.text.startsWith("Citi |"))?.color).toBe("161616");
  });

  it("uses the Cool default when no highlight was picked", async () => {
    const p = await rendered(r.md);
    expect(p.find((x) => x.text.startsWith("Vice President"))?.color).toBe("C2410C");
  });
});
