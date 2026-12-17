import { describe, expect, it } from "vitest";
import { finishAnalysis, honestyFindings, recruiterChecks } from "./recruiter";

const resume = `# Maya Ortiz
New York, NY • maya@example.com

## Summary
Design systems lead with ten years of experience building component libraries, documentation sites and the teams that run them across large banks, media companies and startups in New York and London, now hoping to move into product management.

## Experience
### UX Engineering Lead, Acme | New York, NY | 07/2021 – Present
- Built the design system site used across the firm.
- Grew the team from 3 to 12 engineers.
- Ran design reviews for the platform group.
### Front-End Developer, Studio | 2016 – 2021
- Shipped sites.

## Skills
- React, TypeScript, Accessibility Concepts`;

describe("recruiterChecks: resume", () => {
  const f = recruiterChecks("resume", resume);

  it("flags a missing headline", () => {
    expect(f.some((x) => x.dim === "scan" && /headline/.test(x.what))).toBe(true);
    expect(recruiterChecks("resume", resume.replace("New York, NY •", "Design Systems Lead\nNew York, NY •")).some((x) => /headline/.test(x.what))).toBe(false);
  });

  it("flags a long summary and 'moving into' framing, quoting the line", () => {
    const long = f.find((x) => /summary runs/.test(x.what))!;
    expect(long.line).toMatch(/^Design systems lead/);
    expect(f.some((x) => x.dim === "relevance" && x.line === long.line)).toBe(true);
  });

  it("checks a summary under an \"Executive Summary\" heading too (#767)", () => {
    const g = recruiterChecks("resume", resume.replace(/^## Summary$/m, "## Executive Summary"));
    expect(g.some((x) => /summary runs/.test(x.what))).toBe(true);
  });

  it("names latest-role bullets with no number, and only those", () => {
    const bare = f.filter((x) => x.dim === "impact" && x.line).map((x) => x.line);
    expect(bare).toEqual(["Built the design system site used across the firm.", "Ran design reviews for the platform group."]);
    expect(f.find((x) => x.line === bare[0])!.fix).toMatch(/ask me/);
  });

  it("counts only work bullets for numbers, not Skills or Education (#704)", () => {
    const one = `# Maya Ortiz
Design Systems Lead

## Experience
### UX Engineering Lead, Acme | 2016 – Present
- Grew the team from 3 to 12 engineers.
- Cut build time by 40%.
- Ran design reviews for the platform group.
- Wrote the contribution guide.
- Shipped 30 components in the first year.
- Led the accessibility audit.

## Skills
- React, TypeScript, Storybook
- Figma, design tokens

## Education
### BFA, Rhode Island School of Design
- Graphic design`;
    const g = recruiterChecks("resume", one);
    expect(g.filter((x) => x.dim === "impact" && x.line).map((x) => x.line)).toEqual(["Ran design reviews for the platform group.", "Wrote the contribution guide.", "Led the accessibility audit."]);
    expect(recruiterChecks("resume", one.replace(/ from 3 to 12 engineers| by 40%|30 /g, " ")).some((x) => /bullets carry a number/.test(x.what))).toBe(true);
    const numbered = one.replace("Wrote the contribution guide.", "Wrote the guide 200 people use.").replace("Led the accessibility audit.", "Led the audit of 40 apps.");
    expect(recruiterChecks("resume", numbered).filter((x) => x.dim === "impact" && x.line).map((x) => x.line)).toEqual(["Ran design reviews for the platform group."]);
    const skillsHeavy = one.replace("- Figma, design tokens", "- Figma, design tokens\n- Sketch\n- Accessibility\n- Prototyping\n- Research");
    expect(skillsHeavy.match(/^- /gm)!.length).toBe(13);
    expect(recruiterChecks("resume", skillsHeavy).some((x) => /bullets carry a number/.test(x.what))).toBe(false);
  });

  it("treats only the first title at the current employer as the latest role (#1282)", () => {
    const grouped = `# Maya Ortiz
Design Systems Lead

## Experience
### Acme | New York, NY | 2015 – Present
#### Senior Designer | 2020 – Present
- Led 12 designers.
- Ran design reviews for the platform group.
#### Designer | 2015 – 2020
- Made mockups for the team.
- Ran usability sessions.`;
    expect(recruiterChecks("resume", grouped).filter((x) => x.dim === "impact" && x.line).map((x) => x.line)).toEqual(["Ran design reviews for the platform group."]);
  });

  it("counts doubled, halved and other multipliers as a number (#776)", () => {
    const lines = ["Doubled sign-ups by rebuilding onboarding.", "Halved support tickets with a new help center.", "Tripled the team's release rate.", "Cut page weight twofold."];
    const g = recruiterChecks("resume", resume.replace("- Built the design system site used across the firm.", lines.map((l) => `- ${l}`).join("\n")));
    expect(g.filter((x) => x.dim === "impact" && x.line).map((x) => x.line)).toEqual(["Ran design reviews for the platform group."]);
    // A word that only starts like one is still bare.
    expect(recruiterChecks("resume", resume.replace("Ran design reviews", "Ran double-blind design reviews")).some((x) => x.line?.startsWith("Ran double-blind"))).toBe(true);
  });

  it("counts number words past ten, like twelve, twenty and twenty-five (#1299)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of ["Managed a team of twelve designers.", "Launched the app in twenty markets.", "Hired fifteen engineers.", "Ran twenty-five usability studies."]) expect(bareOf(line), line).toBe(false);
    expect(bareOf("Led the twentieth-anniversary site."), "twentieth").toBe(true);
  });

  it("doesn't read 1:1s or one-on-ones as a number, but keeps a real number beside them (#1445)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of ["Ran weekly 1:1s and career plans for the design team.", "Led 1-on-1s with the team.", "Coached designers through one-on-one sessions.", "Held one on one coaching with designers.", "Ran 1:1 reviews."]) {
      expect(bareOf(line), line).toBe(true);
    }
    for (const line of ["Ran 1:1s with 8 designers.", "Held one-on-ones with twelve reports.", "Kept a 1:10 manager ratio.", "Led one team of designers."]) {
      expect(bareOf(line), line).toBe(false);
    }
  });

  it("doesn't read 0-to-1, 24/7 or 360-degree as a number, but keeps real scale (#1999)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of [
      "Led 0-to-1 design of the payments app.",
      "Led 0→1 work on onboarding.",
      "Took the product from 0 to 1.",
      "Led zero-to-one product discovery.",
      "Ran 24/7 on-call support for the design system.",
      "Kept a 24x7 status page.",
      "Designed the 360-degree customer view.",
      "Ran 360 feedback for the team.",
    ])
      expect(bareOf(line), line).toBe(true);
    for (const line of ["Grew the app from 0 to 1M users.", "Took 0-to-1 work to 40% adoption.", "Managed 360 accounts.", "Ran 24/7 support for 3 regions."]) expect(bareOf(line), line).toBe(false);
  });

  it("doesn't read a year or a version as a number, but keeps real scale (#1653)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of [
      "Led the 2023 rebrand across the product line.",
      "Brought the checkout to WCAG 2.1 AA.",
      "Migrated the app to React 18.",
      "Built the Section 508 audit process.",
      "Led the COVID-19 response site.",
      "Shipped the v2.1 design tokens in 2024.",
      "Ran the 1990s archive redesign.",
      // A small word ending in s after the year is no count (#2381).
      "Rebuilt the checkout flow in 2023 across web and iOS.",
      "Took over the design system in 2022 as its only engineer.",
      "Led the redesign planned in 2021 with its first user tests.",
      "Relaunched the site in 2024 plus the help center.",
    ])
      expect(bareOf(line), line).toBe(true);
    for (const line of [
      "Rolled the rebrand out to 2,000 stores.",
      "Served 2000 users in the pilot.",
      "Moved 12 teams to React 18.",
      "Lifted Android 30% retention in 2023.",
      "Brought 40 screens to WCAG 2.1 AA.",
      "Grew revenue to $2020 per seat.",
    ])
      expect(bareOf(line), line).toBe(false);
  });

  it("doesn't read names like B2B or HTML5, or one-click, as a number (#1265)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of ["Led the B2B checkout redesign.", "Shipped the HTML5 player.", "Moved hosting to S3.", "Built one-click checkout.", "Led one of the payments squads.", "Added two-factor sign-in."]) {
      expect(bareOf(line), line).toBe(true);
    }
    for (const line of ["Cut costs by two-thirds.", "Made deploys 10x faster.", "Grew revenue to $5M.", "Lifted sign-ups 40%.", "Ran one launch a week for B2B clients.", "Covered 3 B2B markets."]) {
      expect(bareOf(line), line).toBe(false);
    }
  });

  it("reads a size or span hyphened onto a number word as a number, like '6-person' (#2548)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of ["Led a six-person design team across web and mobile.", "Ran a twelve-person sales org.", "Led a three-month redesign.", "Ran a two-day workshop for the board.", "Briefed forty-plus stakeholders."]) {
      expect(bareOf(line), line).toBe(false);
    }
    for (const line of ["Built one-click checkout.", "Added two-factor sign-in."]) expect(bareOf(line), line).toBe(true);
  });

  it("reads cut in half and by a third as a number, like halved (#1273)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of ["Cut onboarding time in half.", "Reduced build time by half.", "Lowered churn by a third.", "Shrank the bundle by a quarter."]) {
      expect(bareOf(line), line).toBe(false);
    }
    for (const line of ["Spoke on behalf of the design team.", "Ran half-day workshops for product teams."]) {
      expect(bareOf(line), line).toBe(true);
    }
  });

  it("reads double-digit, multimillion, by a fifth, quintupled and hundred-plus as scale (#2286)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of [
      "Drove double-digit revenue growth across checkout.",
      "Delivered triple-digit growth in sign-ups.",
      "Managed a multimillion-dollar design budget.",
      "Ran a multi-billion dollar product line.",
      "Grew retention by a fifth.",
      "Cut churn by a tenth.",
      "Quintupled weekly active users.",
      "Scaled the design system to hundred-plus teams.",
    ]) {
      expect(bareOf(line), line).toBe(false);
    }
    for (const line of ["Ran a double-blind usability study.", "Built multi-tenant admin tools.", "Led the fifth redesign of onboarding."]) {
      expect(bareOf(line), line).toBe(true);
    }
  });

  it("reads six-figure and one-fifth as scale (#2454)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of [
      "Closed six-figure enterprise deals.",
      "Managed a seven figure design budget.",
      "Reduced costs by one-fifth.",
      "Cut review time by two-fifths.",
      "Moved nine-tenths of traffic to the new stack.",
    ]) {
      expect(bareOf(line), line).toBe(false);
    }
    for (const line of ["Figured out the onboarding gaps with support.", "Led the fifth redesign of onboarding."]) {
      expect(bareOf(line), line).toBe(true);
    }
  });

  it("reads by a fourth, one-fourth and seven-digit as scale (#2666)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of ["Cut costs by a fourth.", "Reduced review time by one-fourth.", "Moved three-fourths of traffic to the new stack.", "Owned a seven-digit design budget.", "Closed six digit enterprise deals."]) {
      expect(bareOf(line), line).toBe(false);
    }
    for (const line of ["Led the fourth redesign of onboarding.", "Led the fifth redesign of onboarding."]) {
      expect(bareOf(line), line).toBe(true);
    }
  });

  it("reads 3D, 5G, K-12, Tier 1, Phase 2, Level 5 and the 2.0 relaunch as names, not scale (#2667)", () => {
    const bareOf = (line: string) =>
      recruiterChecks("resume", resume.replace("Built the design system site used across the firm.", line)).some((x) => x.dim === "impact" && x.line === line);
    for (const line of [
      "Built the 3D configurator.",
      "Worked on 5G devices.",
      "Designed for the K-12 market.",
      "Built a Tier 1 support dashboard.",
      "Led Phase 2 of the rollout.",
      "Hired for Level 5 roles.",
      "Led the 2.0 relaunch.",
    ]) {
      expect(bareOf(line), line).toBe(true);
    }
    for (const line of [
      "Cut Tier 1 tickets by 30%.",
      "Led Phase 2 across 40 markets.",
      "Built 3D views for 2M users.",
      "Raised CSAT from 3.9 to 4.6.",
      "Raised the app rating to 4.0.",
      "Shipped 3 releases.",
      "Ran 5 rounds of research.",
      "Cut lead time to 2d.",
    ]) {
      expect(bareOf(line), line).toBe(false);
    }
  });

  it("flags vague skill phrases in the skills section", () => {
    expect(f.some((x) => x.what.includes('"Accessibility Concepts"'))).toBe(true);
  });

  it.each(["Familiar with Kubernetes, Terraform", "Exposure to Python and SQL", "Working knowledge of SQL", "Basic knowledge of Swift"])(
    "flags %j at the start of a skills line (#1836)",
    (skill) => {
      const r = `# Maya Ortiz\nSenior Product Designer\n\n## Experience\n### Senior Product Designer, Acme\n- Grew the design system to 40 teams\n\n## Skills\n- ${skill}`;
      expect(recruiterChecks("resume", r).filter((x) => x.what.endsWith("reads as vague."))).toHaveLength(1);
    },
  );

  it("does not read lowercase 'design principles' as vague (#1836)", () => {
    const r = "# Maya Ortiz\n\n## Skills\n- Strong design principles, Figma";
    expect(recruiterChecks("resume", r).some((x) => x.what.endsWith("reads as vague."))).toBe(false);
  });

  it("every finding says what, why and how", () => {
    for (const x of f) expect(x.what && x.why && x.fix).toBeTruthy();
  });

  it("is quiet on an empty draft", () => {
    expect(recruiterChecks("resume", "")).toEqual([]);
  });
});

describe("recruiterChecks: cover letter", () => {
  it("flags the stock opening, framing and length", () => {
    const letter = `Dear Hiring Manager,\n\nI am writing to apply for the Product Designer role. I have led design work for years.\n\nI am hoping to move into product design full time. ${"More detail here. ".repeat(110)}\n\nSincerely,\nMaya`;
    const f = recruiterChecks("cover_letter", letter);
    expect(f.find((x) => x.dim === "scan")!.line).toBe("I am writing to apply for the Product Designer role.");
    expect(f.some((x) => x.dim === "relevance")).toBe(true);
    expect(f.some((x) => x.dim === "length")).toBe(true);
  });

  it("checks a letter written with single line breaks, without its greeting and sign-off (#706)", () => {
    const letter = `Dear Hiring Manager,\nI am writing to apply for the Product Designer role. ${"More detail here. ".repeat(110)}\nThanks,\nMaya Ortiz\nmaya@example.com`;
    const f = recruiterChecks("cover_letter", letter);
    expect(f.find((x) => x.dim === "scan")!.line).toBe("I am writing to apply for the Product Designer role.");
    expect(f.find((x) => x.dim === "length")!.what).toBe("About 340 words.");
    const sameLine = recruiterChecks("cover_letter", "Dear Team, I am excited to apply for this role.\nI grew Acme's design system to 40 teams.");
    expect(sameLine.find((x) => x.dim === "scan")!.line).toBe("I am excited to apply for this role.");
    expect(recruiterChecks("cover_letter", "Hi Sam,\nI grew Acme's design system to 40 teams in two years.\nThank you for your time.\nBest regards,\nMaya")).toEqual([]);
  });

  it("leaves the sign-off and a full contact block out of the length (#777)", () => {
    const body = `I grew Acme's design system to 40 teams. ${"More detail here. ".repeat(70)}`.trim();
    const contact = "Best,\nMaya Ortiz\nmaya@example.com\n555 123 4567\nlinkedin.com/in/mayaortiz\nmayaortiz.design\n\n";
    expect(recruiterChecks("cover_letter", `Dear Team,\n\n${body}\n\n${contact}`)).toEqual([]);
    expect(recruiterChecks("cover_letter", `Dear Team,\n${body}\n${contact}`)).toEqual([]);
    expect(recruiterChecks("cover_letter", `Dear Team,\n\n${body} One more line of detail here.\n\n${contact}`).find((x) => x.dim === "length")!.what).toBe("About 224 words.");
  });

  it("leaves the contact block out after 'Yours sincerely', 'Respectfully' and the other sign-offs (#1846)", () => {
    const body = `I grew Acme's design system to 40 teams. ${"More detail here. ".repeat(70)}`.trim();
    for (const so of ["Yours sincerely,", "Yours truly,", "Yours faithfully,", "Sincerely yours,", "Respectfully,", "Many thanks,", "With gratitude,", "With appreciation,", "Gratefully,", "Thank you for your consideration,", "Thank you for your time and consideration,"]) {
      const contact = `${so}\nMaya Ortiz\nmaya@example.com\n555 123 4567\nlinkedin.com/in/mayaortiz\nmayaortiz.design`;
      expect(recruiterChecks("cover_letter", `Dear Team,\n\n${body}\n\n${contact}`), so).toEqual([]);
    }
    // A closing sentence is still letter: "Thank you for your time." ends with a full stop.
    const long = `Dear Team,\n\n${body}\n\nThank you for your time and consideration of my application today.\n\nBest,\nMaya`;
    expect(recruiterChecks("cover_letter", long).find((x) => x.dim === "length")!.what).toBe("About 229 words.");
  });

  it("flags the person moving into a field, not a team or product changing (#768)", () => {
    const framed = (s: string) => recruiterChecks("cover_letter", `Dear Team,\n\n${s}\n\nBest,\nMaya`).some((x) => x.dim === "relevance");
    for (const s of [
      "I am looking to transition into product management.",
      "I’m transitioning to product design after ten years in engineering.",
      "My career pivot to research started last year.",
      "I am eager to break into fintech.",
      "As a career changer, I bring a fresh view.",
    ])
      expect(framed(s)).toBe(true);
    for (const s of [
      "At Acme I led the pivot to subscriptions, which grew revenue 20%.",
      "I ran the company's transition into cloud billing for 40 teams.",
      "I helped the brand break into three new markets.",
      "I am moving to Boston in June and grew Acme's design system to 40 teams.",
    ])
      expect(framed(s)).toBe(false);
    expect(recruiterChecks("resume", resume.replace(/now hoping to move into product management/, "led the transition into cloud billing")).some((x) => x.dim === "relevance")).toBe(false);
  });

  it("flags the stock opening with a curly apostrophe and other stock openers (#769)", () => {
    const stock = (s: string) => recruiterChecks("cover_letter", `Dear Team,\n\n${s}\n\nBest,\nMaya`).some((x) => x.dim === "scan");
    for (const s of ["I’m writing to apply for the role.", "I’d like to apply for the role.", "I am reaching out about the role.", "I would love to join your team."]) expect(stock(s)).toBe(true);
    expect(stock("I’ve grown Acme's design system to 40 teams.")).toBe(false);
  });

  it.each(["I am very excited to apply for the Product Designer role at Acme.", "I am so excited to apply for the role.", "I’m really excited to apply for the role.", "I was so excited to see this role."])(
    "flags the stock opening %j with an adverb in it (#1837)",
    (s) => {
      expect(recruiterChecks("cover_letter", `Dear Hiring Manager,\n\n${s}\n\nBest,\nMaya`).some((x) => x.what === "The opening line is the stock one.")).toBe(true);
    },
  );

  it("does not flag an opening that only starts with 'I am so' (#1837)", () => {
    expect(recruiterChecks("cover_letter", "Dear Team,\n\nI am so used to shipping weekly that Acme's pace fits me.\n\nBest,\nMaya").some((x) => x.what === "The opening line is the stock one.")).toBe(false);
  });

  it.each([
    "I am eager to apply for the Senior Designer role at Acme.",
    "I’m keen to apply for this role.",
    "I am delighted to apply for the Senior Designer role.",
    "I am happy to apply for this role.",
    "I was delighted to see the Senior Designer opening.",
    "I am submitting my application for the Senior Designer role.",
    "Please consider my application for the Senior Designer role.",
    "I came across your posting for a Senior Designer and knew I had to apply.",
    "I recently came across the Senior Designer role.",
    "It is with great enthusiasm that I apply for the Senior Designer role.",
    "I would be thrilled to join Acme.",
    "I’d be delighted to join the team.",
    "Allow me to introduce myself.",
  ])("flags the stock opening %j (#1888)", (s) => {
    expect(recruiterChecks("cover_letter", `Dear Hiring Team,\n\n${s} I led the checkout redesign, which lifted conversion 12%.\n\nBest regards,\nMaya`).some((x) => x.what === "The opening line is the stock one.")).toBe(true);
  });

  it.each(["I am confident Acme's checkout can convert 12% better; I did it at Shopco.", "I am happy shipping weekly, and I grew Acme's design system to 40 teams.", "I came to design from journalism and grew Acme's newsroom tools to 40 teams."])(
    "does not flag %j (#1888)",
    (s) => {
      expect(recruiterChecks("cover_letter", `Dear Team,\n\n${s}\n\nBest,\nMaya`).some((x) => x.what === "The opening line is the stock one.")).toBe(false);
    },
  );

  it("passes a strong short letter", () => {
    expect(recruiterChecks("cover_letter", "Dear Team,\n\nI grew Acme's design system to 40 teams in two years.\n\nBest,\nMaya")).toEqual([]);
  });
});

describe("honestyFindings", () => {
  it("turns invented numbers and role swaps into findings", () => {
    const f = honestyFindings(["40%"], ['"Built X" is under B here, but under A in your master resume. Check it.']);
    expect(f.map((x) => x.dim)).toEqual(["honesty", "honesty"]);
    expect(f[1].fix).toContain("40%");
  });
});

describe("finishAnalysis", () => {
  const doc = "### Lead, Acme | 2021 – Present\n- Built the design system site used across the firm.\n- Grew the team from 3 to 12 engineers.";
  const code = recruiterChecks("resume", doc);

  it("clamps scores, averages to 0-100, keeps real quotes and drops made-up ones", () => {
    const a = finishAnalysis(
      "v1",
      doc,
      {
        scores: { scan: 12, impact: 6, relevance: 7.4, honesty: -1, length: 8 },
        verdict: " Solid. ",
        findings: [
          { dim: "relevance", line: "Grew the team from 3 to 12 engineers.", what: "No tie to the posting.", why: "x", fix: "Tie it." },
          { dim: "scan", line: "A line that isn't in the document at all", what: "Made up.", why: "x", fix: "Fix it." },
        ],
      },
      code,
      new Date("2026-11-03T00:00:00Z"),
    );
    expect(a.scores).toEqual({ scan: 10, impact: 6, relevance: 7, honesty: 0, length: 8 });
    expect(a.overall).toBe(62);
    expect(a.verdict).toBe("Solid.");
    expect(a.findings.find((f) => f.what === "No tie to the posting.")!.line).toBe("Grew the team from 3 to 12 engineers.");
    expect(a.findings.find((f) => f.what === "Made up.")!.line).toBeUndefined();
  });

  it("drops a model finding about a line code already flagged", () => {
    const flagged = code.find((f) => f.line)!;
    const a = finishAnalysis("v1", doc, { scores: { scan: 5, impact: 5, relevance: 5, honesty: 5, length: 5 }, verdict: "", findings: [{ dim: "impact", line: flagged.line!, what: "Same thing.", why: "x", fix: "y" }] }, code);
    expect(a.findings.filter((f) => f.from === "model")).toEqual([]);
  });
});

describe("fix now or needs a fact (#738)", () => {
  it("marks the number checks as needing a fact from the person", () => {
    const md = "# Ana Ruiz\n## Experience\n### Lead Designer, Acme\n- Ran the design system\n- Shipped the new checkout";
    const f = recruiterChecks("resume", md);
    expect(f.filter((x) => x.dim === "impact").every((x) => x.needsFact)).toBe(true);
    expect(f.find((x) => x.dim === "scan" && x.what.startsWith("No headline"))?.needsFact).toBeUndefined();
  });

  it("keeps the model's needsFact flag", () => {
    const a = finishAnalysis("v1", "Some text here.", { scores: { scan: 5, impact: 5, relevance: 5, honesty: 5, length: 5 }, verdict: "", findings: [{ dim: "impact", line: "", what: "No team size.", why: "x", fix: "Ask me for the team size.", needsFact: true }] }, []);
    expect(a.findings[0].needsFact).toBe(true);
  });
});

describe("recruiterChecks: a greeting with no comma (#1396)", () => {
  const whats = (text: string) => recruiterChecks("cover_letter", text).map((x) => x.what);
  const body = "I am writing to apply for the Staff Designer role at Acme, where I can help.\n\nBest,\nEric";

  it.each(["Hello! ", "Hi there! ", "Dear Ms. Lee, "])("finds the stock opening after %j", (greeting) => {
    expect(whats(greeting + body)).toContain("The opening line is the stock one.");
  });

  // Other greetings (#1761).
  it.each(["To the Hiring Team,\n\n", "To the hiring manager: ", "Greetings,\n", "Hey team, ", "Good morning, "])("finds the stock opening after %j", (greeting) => {
    expect(whats(greeting + body)).toContain("The opening line is the stock one.");
  });

  it("keeps a first sentence that starts 'To the'", () => {
    const f = recruiterChecks("cover_letter", "To the best of my knowledge, I am writing to apply.\n\nBest,\nEric");
    expect(f.map((x) => x.what)).not.toContain("The opening line is the stock one.");
  });
});

describe("recruiterChecks: length counts words, not markdown marks (#1447)", () => {
  // 15 words with a number, so the impact checks stay quiet.
  const bullet = "Led the redesign of the checkout flow for 12 markets with design and engineering partners";
  const draft = (roles: number, bullets: number) =>
    `# Pat Lee\nDesign Director\n## Experience\n` +
    Array.from({ length: roles }, (_, i) => `### Acme ${i} | New York, NY | 201${i % 10} – 201${(i + 1) % 10}\n` + Array.from({ length: bullets }, () => `- ${bullet}`).join("\n")).join("\n");
  const length = (md: string) => recruiterChecks("resume", md).find((x) => x.dim === "length");

  it("a resume under 900 real words isn't called too long for its bullets, bars and dashes", () => {
    // 9 roles of 6 bullets: 878 words, and 970 tokens when every "-", "###", "|" and "–" counted.
    expect(length(draft(9, 6))).toBeUndefined();
  });

  it("a resume over 900 real words still is, and the count is of words", () => {
    // 10 roles of 6 bullets: 975 words.
    expect(length(draft(10, 6))?.what).toBe("About 975 words, likely more than two pages.");
  });
});

describe("recruiterChecks: the summary is judged whole (#2082)", () => {
  const top = "# Ann Lee\nProduct Designer\nann@x.com\n\n## Summary\n";
  const rest = "\n\n## Experience\n### Designer, Acme | 2019 – Present\n- Grew signups 20% with a new onboarding flow\n";
  it("checks a summary written as a bullet for 'moving into' framing", () => {
    const f = recruiterChecks("resume", top + "- Visual designer with eight years at agencies, now looking to move into product design at a startup." + rest);
    expect(f.some((x) => x.dim === "relevance")).toBe(true);
  });
  it("counts a summary wrapped over two lines as one", () => {
    const f = recruiterChecks(
      "resume",
      top +
        "Product designer with eight years building consumer apps at agencies and fast-growing startups, leading user research, rapid prototyping\nand design systems work for teams of up to twelve people across web, iOS and Android, with a focus on onboarding." +
        rest,
    );
    expect(f.filter((x) => /summary runs \d+ words/.test(x.what))).toHaveLength(1);
  });
  it("does not word-count a Summary made only of bullets", () => {
    const bullets = Array.from({ length: 4 }, (_, i) => `- Led a team of ${i + 5} designers shipping a new checkout flow used by millions of customers each month`).join("\n");
    expect(recruiterChecks("resume", top + bullets + rest).some((x) => /summary runs/.test(x.what))).toBe(false);
  });
});

describe("recruiterChecks: 'Kindest regards', 'Warmest regards' and 'With best regards' are sign-offs (#2165)", () => {
  const body = Array.from({ length: 215 }, (_, i) => (i % 2 ? "design" : "shipped")).join(" ") + ".";
  const letter = (so: string) => `Dear Hiring Manager,\n\n${body}\n\n${so}\nJane Doe\njane.doe@example.com | (555) 123-4567 | linkedin.com/in/janedoe`;

  it.each(["Kindest regards,", "Warmest regards,", "With best regards,", "With kind regards,", "Kind regards,", "Best regards,"])(
    "leaves the contact block after %j out of the word count",
    (so) => {
      expect(recruiterChecks("cover_letter", letter(so)).map((f) => f.what)).toEqual([]);
    },
  );
});

describe("recruiterChecks: a name and contact header above the greeting (#2287)", () => {
  const whats = (text: string) => recruiterChecks("cover_letter", text).map((x) => x.what);
  const body = "Dear Hiring Manager,\n\nI am writing to apply for the Senior Designer role.\n\nBest regards,\nJane Doe";

  it.each([
    "# Jane Doe\njane@example.com | 555-1234\n\n",
    "Jane Doe\njane@example.com\nDecember 10, 2026\n\n",
    "Jane Doe | jane@example.com | Brooklyn, NY\n",
  ])("finds the stock opening under %j", (header) => {
    expect(whats(header + body)).toContain("The opening line is the stock one.");
  });

  it("doesn't count the header toward length", () => {
    const para = `${Array.from({ length: 21 }, () => "I led the redesign that cut churn by a third.").join(" ")} I also ran weekly research.`;
    const letter = (header: string) => `${header}Dear Hiring Manager,\n\n${para}\n\nBest,\nJane`;
    const len = (t: string) => recruiterChecks("cover_letter", t).find((x) => x.dim === "length")?.what;
    expect(len(letter(""))).toBeUndefined();
    expect(len(letter("# Jane Doe\njane@example.com | 555-1234 | linkedin.com/in/janedoe | Brooklyn, NY\n\n"))).toBeUndefined();
  });

  it("keeps a first paragraph that has a greeting-like line further down", () => {
    const long = "I am writing to apply for the Senior Designer role at Acme, because your team ships the work I care about most.";
    expect(whats(`${long}\nHi there, team.\n\nBest,\nJane`)).toContain("The opening line is the stock one.");
  });
});
