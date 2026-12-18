import { describe, expect, it } from "vitest";
import { contactParts, humanize, letterHeaderFrom, parseDraft, splitRole, toPlain } from "./resumeLayout";

const md = `# Maya Ortiz
New York, NY • maya@example.com • 646.555.0100
UX Engineer | Design Systems Lead

## Summary
Leads design systems — and the teams that build them.

## Experience
### UX Engineering Lead, Acme | New York, NY | 07/2021 – Present
- Built the **design system** site used across the firm.
### Front-End Developer, Studio — 2016 — 2021
- Shipped *fast* sites.`;

describe("parseDraft", () => {
  it("reads name, contact lines, sections, roles with dates, bullets", () => {
    expect(parseDraft(md)).toEqual([
      { t: "name", text: "Maya Ortiz" },
      { t: "headline", text: "UX Engineer | Design Systems Lead" },
      { t: "contact", text: "New York, NY • maya@example.com • 646.555.0100" },
      { t: "section", text: "Summary" },
      { t: "text", text: "Leads design systems, and the teams that build them." },
      { t: "section", text: "Experience" },
      { t: "role", text: "UX Engineering Lead, Acme | New York, NY", right: "07/2021 – Present" },
      { t: "bullet", text: "Built the design system site used across the firm." },
      { t: "role", text: "Front-End Developer, Studio", right: "2016 – 2021" },
      { t: "bullet", text: "Shipped fast sites." },
    ]);
  });

  it("never leaves an em dash", () => {
    expect(humanize("Lead — Citi — 2021—Present")).toBe("Lead, Citi, 2021 – Present");
    // A month name after the dash is the end of a range (#925).
    expect(humanize("March 2019 — June 2021")).toBe("March 2019 – June 2021");
    expect(humanize("Mar. 2019—Sept. 2021")).toBe("Mar. 2019 – Sept. 2021");
    expect(humanize("2019 — now")).toBe("2019 – now");
    expect(humanize("Shipped 2 apps — May was the launch")).toBe("Shipped 2 apps, May was the launch");
    expect(parseDraft("### Product Designer, Acme | New York | March 2019 — June 2021").find((b) => b.t === "role")).toMatchObject({ right: "March 2019 – June 2021" });
    expect(JSON.stringify(parseDraft(md))).not.toContain("—");
  });

  it("splits dates off role lines", () => {
    expect(splitRole("Designer, Coach | Jan 2010 – Mar 2015")).toEqual({ text: "Designer, Coach", right: "Jan 2010 – Mar 2015" });
    expect(splitRole("Designer, Coach")).toEqual({ text: "Designer, Coach" });
  });

  it("splits short years and other open ends off role lines (#1997)", () => {
    for (const right of ["Jan '19 – Mar '21", "Mar’19 – Present", "2019 – Today", "2019 – Ongoing", "March 2019 – to date", "2019 – Till date", "2019 to date", "2019 till date", "2019 - until now"])
      expect(splitRole(`Designer, Acme | ${right}`)).toEqual({ text: "Designer, Acme", right });
    expect(splitRole("Designer, Acme, Jan '19 – Present")).toEqual({ text: "Designer, Acme", right: "Jan '19 – Present" });
    // A word that only starts like an open end is not one.
    expect(splitRole("Designer, Acme | 2019 – Nowhere Labs")).toEqual({ text: "Designer, Acme | 2019 – Nowhere Labs" });
  });

  it("splits ISO year-month dates off role lines (#2480)", () => {
    for (const right of ["2020-01 – 2021-03", "2020-01 - Present", "2019-12 to 2020-06", "Jan 2020 – 2021-03"])
      expect(splitRole(`Engineer, Acme | ${right}`)).toEqual({ text: "Engineer, Acme", right });
    expect(splitRole("Engineer, Acme, 2020-01 – Present")).toEqual({ text: "Engineer, Acme", right: "2020-01 – Present" });
    expect(splitRole("M.S., Stanford University, 2018-05")).toEqual({ text: "M.S., Stanford University", right: "2018-05" });
    // Two years with a hyphen stay a year range.
    expect(splitRole("Engineer, Acme | 2019-2021")).toEqual({ text: "Engineer, Acme", right: "2019-2021" });
  });

  it("splits MM/YY dates and a two-digit end year off role lines (#2541)", () => {
    for (const right of ["01/20 – 03/22", "1/20 - 3/22", "01/20 – Present", "2019 – 21", "2020-21", "Jan 2019 – 21"])
      expect(splitRole(`Designer, Acme | ${right}`)).toEqual({ text: "Designer, Acme", right });
    expect(splitRole("Designer, Acme, 01/20 – 03/22")).toEqual({ text: "Designer, Acme", right: "01/20 – 03/22" });
    expect(splitRole("Designer, Acme 2019 – 21")).toEqual({ text: "Designer, Acme", right: "2019 – 21" });
    // Not a fraction or a full date, and not a count after a year.
    expect(splitRole("Designer, Acme | 24/7 support")).toEqual({ text: "Designer, Acme | 24/7 support" });
    expect(splitRole("Designer, Acme | 13/20 – 03/22")).toEqual({ text: "Designer, Acme | 13/20 – 03/22" });
  });

  it("keeps a month or season with a lone year (#2048)", () => {
    expect(splitRole("B.A., New York University, May 2020")).toEqual({ text: "B.A., New York University", right: "May 2020" });
    expect(splitRole("Design Intern, Acme, Summer 2019")).toEqual({ text: "Design Intern, Acme", right: "Summer 2019" });
    expect(splitRole("Designer, Acme, June 2021")).toEqual({ text: "Designer, Acme", right: "June 2021" });
    expect(splitRole("Designer, Acme Sept. 2019")).toEqual({ text: "Designer, Acme", right: "Sept. 2019" });
    expect(splitRole("M.S., Stanford University, 2018")).toEqual({ text: "M.S., Stanford University", right: "2018" });
    // Only whole month names: "Marketing" is not March.
    expect(splitRole("Head of Marketing 2019")).toEqual({ text: "Head of Marketing", right: "2019" });
    expect(splitRole("B.A. | NYU | May 2020")).toEqual({ text: "B.A. | NYU", right: "May 2020" });
  });

  it("gives plain text with no markup", () => {
    const t = toPlain(md);
    expect(t).not.toMatch(/[#*]/);
    expect(t).toContain("EXPERIENCE");
    expect(t).toContain("• Built the design system site used across the firm.");
  });
});

describe("contactParts", () => {
  it("makes email, phone, site and LinkedIn into links, leaves the city as text", () => {
    expect(contactParts("New York, NY • ericdevlin@me.com • 646.555.0100 • ericdevlin.co • linkedin.com/in/ericseandev")).toEqual([
      { text: "New York, NY" },
      { text: "ericdevlin@me.com", href: "mailto:ericdevlin@me.com" },
      { text: "646.555.0100", href: "tel:6465550100" },
      { text: "ericdevlin.co", href: "https://ericdevlin.co" },
      { text: "linkedin.com/in/ericseandev", href: "https://linkedin.com/in/ericseandev" },
    ]);
  });

  it("links a labeled piece and splits a comma list around links (#2481)", () => {
    expect(contactParts("Email: jane@x.com | Phone: 555-123-4567 | LinkedIn: linkedin.com/in/jane")).toEqual([
      { text: "Email: jane@x.com", href: "mailto:jane@x.com" },
      { text: "Phone: 555-123-4567", href: "tel:5551234567" },
      { text: "LinkedIn: linkedin.com/in/jane", href: "https://linkedin.com/in/jane" },
    ]);
    expect(contactParts("New York, NY, jane@x.com, (555) 123-4567, linkedin.com/in/jane")).toEqual([
      { text: "New York, NY" },
      { text: "jane@x.com", href: "mailto:jane@x.com" },
      { text: "(555) 123-4567", href: "tel:5551234567" },
      { text: "linkedin.com/in/jane", href: "https://linkedin.com/in/jane" },
    ]);
    // A label on text that is no link stays plain, and a city with no link beside it stays whole.
    expect(contactParts("Location: Brooklyn, NY")).toEqual([{ text: "Location: Brooklyn, NY" }]);
    expect(contactParts("Website: coming soon")).toEqual([{ text: "Website: coming soon" }]);
  });
});

describe("header order", () => {
  it("puts the headline right under the name even when the draft lists contact first", () => {
    const b = parseDraft("# Eric Devlin\nNew York, NY • ericdevlin@me.com\nUX Engineering Lead\n## Summary\nShips things.");
    expect(b.slice(0, 3).map((x) => x.t)).toEqual(["name", "headline", "contact"]);
  });
});

import { contrastOnWhite, readable, styleFor } from "./resumeLayout";

describe("grouped roles", () => {
  it("reads titles under one employer heading", () => {
    const b = parseDraft("## Experience\n### RPM | New York, NY | 07/2017 – 07/2021\n#### Web Development Team Lead | 11/2018 – 07/2021\n- Led a team of five.\n#### Developer | 01/2018 – 11/2018");
    expect(b.map((x) => [x.t, x.t === "role" || x.t === "subrole" ? x.right : undefined])).toEqual([
      ["section", undefined],
      ["role", "07/2017 – 07/2021"],
      ["subrole", "11/2018 – 07/2021"],
      ["bullet", undefined],
      ["subrole", "01/2018 – 11/2018"],
    ]);
  });
});

describe("highlight color", () => {
  it("keeps readable colors and darkens light ones to 4.5:1 on white", () => {
    expect(readable("C2410C")).toBe("C2410C");
    expect(contrastOnWhite(readable("#FFD54F"))).toBeGreaterThanOrEqual(4.5);
    expect(readable("nonsense")).toBe("C2410C");
  });

  it("applies only to Cool", () => {
    expect(styleFor("cool", "4338CA").accent).toBe("4338CA");
    expect(styleFor("modern", "4338CA").accent).toBe("2F4A5C");
  });
});

import { roleParts } from "./resumeLayout";

describe("roleParts", () => {
  it("splits the job title from the company, and leaves employer headings plain", () => {
    const b = parseDraft("## Experience\n### Citi | New York, NY | 2021 – Present\n#### Vice President | 2025 – Present\n### Web Development Team Lead, RPM | New York, NY | 2017 – 2021\n### Freelance Web Developer | New York, NY | 2016 – 2017");
    expect(roleParts(b, 1)).toEqual({ title: "", rest: "Citi | New York, NY" });
    expect(roleParts(b, 3)).toEqual({ title: "Web Development Team Lead", rest: ", RPM | New York, NY" });
    expect(roleParts(b, 4)).toEqual({ title: "Freelance Web Developer", rest: " | New York, NY" });
  });
});

import { liftHeadline, sentences, shapeResume, SUMMARY_HEADING } from "./resumeLayout";

describe("headline in the contact line (#129)", () => {
  it("lifts a title off the front of the contact line and puts it above", () => {
    const b = parseDraft("# Eric Devlin\nUX Engineering Lead | New York, NY • ericdevlin@me.com • ericdevlin.co\n## Summary\nShips things.");
    expect(b.slice(0, 3)).toEqual([
      { t: "name", text: "Eric Devlin" },
      { t: "headline", text: "UX Engineering Lead" },
      { t: "contact", text: "New York, NY • ericdevlin@me.com • ericdevlin.co" },
    ]);
  });

  it("leaves a plain contact line alone", () => {
    expect(liftHeadline("New York, NY • ericdevlin@me.com")).toEqual({ rest: "New York, NY • ericdevlin@me.com" });
    expect(liftHeadline("Brooklyn • me@x.com").headline).toBeUndefined();
  });
});

describe("sentences", () => {
  it("doesn't split on abbreviations", () => {
    expect(sentences("Led design at U.S. Bank and Acme Inc. Teams for 10 years.")).toHaveLength(1);
    expect(sentences("Builds design systems. Leads teams of 12.")).toHaveLength(2);
  });

  it('keeps "e.g." and "i.e." inside the sentence (#890)', () => {
    expect(sentences("UX engineer who builds design systems in modern frameworks (e.g. React and Vue) used by 40 product teams.")).toHaveLength(1);
    expect(sentences("Leads platform work, i.e. Design tokens and components. Mentors 6 designers.")).toHaveLength(2);
    expect(sentences("Ships tools for regulated teams. E.g. Banking apps.")).toHaveLength(2);
  });

  it('keeps "Bros." and "Mt." and other name abbreviations inside the sentence (#1656)', () => {
    for (const s of [
      "Product designer at Warner Bros. Discovery with 8 years shipping streaming apps.",
      "Nurse informaticist at Mt. Sinai Health System, leading 3 rollouts.",
      "Engineer at Acme Mfg. Group and Globex Intl. Holdings.",
      "Researcher at the Dept. Of Energy, working with Prof. Lee for 4 years.",
    ])
      expect(sentences(s), s).toHaveLength(1);
    expect(sentences("Led design at Warner Bros. Leads 12 designers.")).toHaveLength(1);
    expect(sentences("Shipped the redesign at Warner. Leads 12 designers.")).toHaveLength(2);
  });
});

describe("shapeResume (#129)", () => {
  const draft = `# Maya Ortiz
UX Engineer
New York, NY • maya@example.com

## Summary
Builds design systems that ship. Leads teams of 12.

## Skills
- React, TypeScript

## Experience
### UX Engineering Lead, Acme | 07/2021 – Present
- Built the design system.

## Education
BFA, Parsons`;

  it("cuts the summary to one sentence and moves Experience right after it", () => {
    const r = shapeResume(draft);
    const b = parseDraft(r.md);
    expect(b.filter((x) => x.t === "section").map((x) => x.text)).toEqual(["Summary", "Experience", "Skills", "Education"]);
    expect(b[4]).toEqual({ t: "text", text: "Builds design systems that ship." });
    expect(r.fixed).toHaveLength(2);
    expect(r.fixed[0]).toContain("Leads teams of 12.");
  });

  it("leaves a draft that already follows the rules untouched", () => {
    const ok = shapeResume(draft).md;
    expect(shapeResume(ok)).toEqual({ md: ok, fixed: [] });
  });

  it("knows the other summary headings, and keeps Experience under them (#767)", () => {
    for (const h of ["Executive Summary", "Career Summary", "Professional Profile", "Profile Summary", "Summary of Qualifications", "About Me"]) {
      const b = parseDraft(shapeResume(draft.replace("## Summary", `## ${h}`)).md);
      expect(b.filter((x) => x.t === "section").map((x) => x.text)).toEqual([h, "Experience", "Skills", "Education"]);
      expect(b[4]).toEqual({ t: "text", text: "Builds design systems that ship." });
    }
    expect(SUMMARY_HEADING.test("Selected Projects")).toBe(false);
    expect(SUMMARY_HEADING.test("Company Profile Work")).toBe(false);
  });

  it("puts one title with its employer's dates on one line, dates once (2026-12-10 walkthrough)", () => {
    const md = "# Jo\n## Experience\n### Pinecrest Software | Denver, CO | 2021 – present\n#### Senior Accountant | 2021 – present\n- Own the close.\n### Ridgeline | Golden, CO | 2017 – 2021\n#### Staff Accountant | 2017 – 2021\n- Ran AP.";
    const r = shapeResume(md);
    expect(r.md).toContain("### Senior Accountant, Pinecrest Software | Denver, CO | 2021 – present\n- Own the close.");
    expect(r.md).toContain("### Staff Accountant, Ridgeline | Golden, CO | 2017 – 2021\n- Ran AP.");
    expect(r.md).not.toContain("####");
    expect(shapeResume(r.md)).toEqual({ md: r.md, fixed: [] });
  });

  it("keeps the employer heading when the one title has its own, shorter dates", () => {
    const md = "# Jo\n## Experience\n### Citi | New York, NY | 2021 – Present\n#### Vice President | 2025 – Present\n- Led it.";
    expect(shapeResume(md).md).toContain("#### Vice President | 2025 – Present");
  });

  it("moves a summary that sits below Experience up above it (#1281)", () => {
    const md = "# Jo\n## Experience\n### Lead, Acme | 2021 – Present\n- did\n## Summary\nOne thing.\n## Skills\n- x";
    const r = shapeResume(md);
    expect(parseDraft(r.md).filter((x) => x.t === "section").map((x) => x.text)).toEqual(["Summary", "Experience", "Skills"]);
    expect(r.fixed).toEqual(["Moved your summary above Experience, so it's the first thing a recruiter reads."]);
    expect(shapeResume(r.md)).toEqual({ md: r.md, fixed: [] });
    const below = shapeResume("# Jo\n## Experience\n### Lead, Acme | 2021 – Present\n- did\n## Skills\n- x\n## Summary\nOne thing.");
    expect(parseDraft(below.md).filter((x) => x.t === "section").map((x) => x.text)).toEqual(["Summary", "Experience", "Skills"]);
  });
});

describe("headline or contact line (#1651)", () => {
  const head = (line: string) => parseDraft(`# Sam Rivera\n${line}\nBrooklyn, NY • sam@example.com • 646.555.0100\n## Summary\nx`).slice(0, 3);

  it("reads a headline with ASP.NET or an @ before the employer as the headline", () => {
    for (const line of ["Senior ASP.NET Developer", "Product Designer @ Spotify", "VB.NET and C# Engineer"])
      expect(head(line).map((b) => b.t)).toEqual(["name", "headline", "contact"]);
  });

  it("puts the real contact line in the cover letter header", () => {
    expect(letterHeaderFrom("# Sam Rivera\nSenior ASP.NET Developer\nBrooklyn, NY • sam@example.com • 646.555.0100\n## Summary\nx", "Sam")).toEqual({
      name: "Sam Rivera",
      contact: "Brooklyn, NY • sam@example.com • 646.555.0100",
      headline: "Senior ASP.NET Developer",
    });
  });

  it("still reads emails, handles, domains, links and phones as contact", () => {
    for (const line of ["sam@example.com", "Brooklyn • @samdesigns", "samrivera.net", "Portfolio: samrivera.design", "linkedin.com/in/sam", "https://sam.example", "(646) 555-0100", "+44 20 7946 0958"])
      expect(head(line)[1].t).toBe("contact");
  });

  it("reads a headline naming LinkedIn or GitHub as the headline (#1690)", () => {
    for (const line of ["Staff Engineer, GitHub Actions and CI/CD", "Senior Software Engineer, LinkedIn Talent Solutions"])
      expect(head(line).map((b) => b.t)).toEqual(["name", "headline", "contact"]);
    expect(letterHeaderFrom("# Jane Doe\nStaff Engineer, GitHub Actions\nNew York, NY • jane@example.com • (555) 123-4567\n## Summary\nx", "Jane").contact).toBe(
      "New York, NY • jane@example.com • (555) 123-4567",
    );
    // A link or a label, or a line of link words alone, is still contact.
    for (const line of ["linkedin.com/in/jane", "github.com/jane", "GitHub: jane", "LinkedIn: /in/jane", "LinkedIn | GitHub | Portfolio", "LinkedIn"])
      expect(head(line)[1].t).toBe("contact");
  });
});

describe("titles at one employer in different cities (#2080)", () => {
  it("keeps each title's city on its line, and the employer names none", () => {
    const { md } = shapeResume("# Ann\n\n## Experience\n### Senior Designer, Acme | London | 2019 – 2021\n- Led A\n### Designer, Acme | New York | 2016 – 2019\n- Did B\n");
    expect(md).toContain("#### Senior Designer | London | 2019 – 2021");
    expect(md).toContain("#### Designer | New York | 2016 – 2019");
    expect(md).toMatch(/^### Acme \| 2016 – 2021$/m);
  });
  it("keeps one shared city on the employer", () => {
    const { md } = shapeResume("# Ann\n\n## Experience\n### Senior Designer, Acme | London | 2019 – 2021\n- Led A\n### Designer, Acme | London | 2016 – 2019\n- Did B\n");
    expect(md).toMatch(/^### Acme \| London \| 2016 – 2021$/m);
    expect(md).toContain("#### Senior Designer | 2019 – 2021");
  });
});

describe("shapeResume: 'Today', 'Ongoing' and 'to date' are open ends like 'Present' (#2160)", () => {
  it.each(["Today", "Ongoing", "to date", "Present"])("a role ending %j goes above an older one", (end) => {
    const md = `# Jane\n\n## Experience\n\n### Designer, Acme | NYC | 2015 – 2018\n- a\n\n### Senior Designer, Beta | NYC | 2018 – ${end}\n- b\n`;
    const out = shapeResume(md).md;
    expect(out.indexOf("Beta")).toBeLessThan(out.indexOf("Acme"));
  });

  it("a role written '2018 to date' goes above an older one", () => {
    const md = `# Jane\n\n## Experience\n\n### Designer, Acme | NYC | 2015 – 2018\n- a\n\n### Senior Designer, Beta | NYC | 2018 to date\n- b\n`;
    const out = shapeResume(md).md;
    expect(out.indexOf("Beta")).toBeLessThan(out.indexOf("Acme"));
  });
});

describe("open ends without a dash (#2380)", () => {
  it("keeps a current job written 'till date' or 'until now' in Experience", () => {
    for (const end of ["Mar 2019 till date", "Mar 2019 until now", "Mar 2019 til date"]) {
      const md = ["# Priya Shah", "## Experience", `### Senior Designer, Acme | ${end}`, "- Led the design system", "### Designer, Beta | Jun 2016 – Apr 2019", "- Shipped checkout"].join("\n");
      const out = shapeResume(md).md;
      expect(out, end).not.toContain("Selected Projects");
      expect(out.indexOf("Acme"), end).toBeLessThan(out.indexOf("Beta"));
    }
  });

  it("still moves real side work inside a 'till date' job", () => {
    const md = ["# Priya Shah", "## Experience", "### Senior Designer, Acme | Mar 2019 till date", "- Led the design system", "### Mentor, ADPList | Jan 2021 – Jun 2021", "- Mentored designers"].join("\n");
    expect(shapeResume(md).md).toContain("## Selected Projects");
  });
});
