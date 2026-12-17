import { describe, expect, it } from "vitest";
import type { ApplicationReport } from "@/lib/db/schema";
import { KEYWORD_PLAN_SYSTEM, acronymNumber, namesKeyword, otherNumber, testForms, approvedBlock, approvedFor, finalTerms, KEYWORD_CAP, keywordPicks, keywordPlanPrompt, keywordRows, planFrom, postingSnippet, supportFor, trimRows, unapprovedIn, type KeywordRow } from "./evidence";
import { upsertNote } from "./skills";

const posting = `Role: Design Engineer
Company: Acme

About the role. You will build design systems with React and TypeScript. Experience with Kubernetes is a plus.
- Partner with product on accessibility audits.`;
const resume = `# Pat Lee
## Experience
### Lead, Acme | 01/2020 – Present
- Built the firm's design systems site in React, used by 40 teams
- Ran WCAG accessibility audits across 12 products
## Skills
- TypeScript, Figma`;

const report = (r: Partial<ApplicationReport> = {}): ApplicationReport => ({ keywordPlan: [{ term: "design systems" }, { term: "Kubernetes" }, { term: "accessibility audits", cite: "Ran WCAG accessibility audits across 12 products" }, { term: "TypeScript" }], ...r });

describe("keyword evidence (#121)", () => {
  it("keeps only real posting terms from the model's proposal", () => {
    const plan = planFrom({ keywords: [{ term: "React", experience: "" }, { term: "react", experience: "" }, { term: "Blockchain", experience: "x" }, { term: "TypeScript", experience: "TypeScript, Figma" }] }, posting);
    expect(plan).toEqual([{ term: "React" }, { term: "TypeScript", cite: "TypeScript, Figma" }]);
  });

  it("shows the posting sentence each keyword came from, never the facts header", () => {
    expect(postingSnippet(posting, "React")).toBe("You will build design systems with React and TypeScript.");
    expect(postingSnippet(posting, "accessibility audits")).toBe("Partner with product on accessibility audits.");
    // The page title Lookout puts on top is not the posting asking for it (#1662).
    const titled = "TITLE: Mid-Market Sales Manager at Path Robotics (Remote) | Dreamwork\nTEXT:\nYou bring experience with robotics or automation solutions.";
    expect(postingSnippet(titled, "robotics")).toBe("You bring experience with robotics or automation solutions.");
    // A posting stored as JSON-escaped HTML quotes as clean text (#1481).
    const escaped = "end-to-end ownership, and product excellence.\\u003c/li\\u003e\\n\\u003cli\\u003eStrong customer advocacy, with design decisions grounded in data.\\u003c/li\\u003e";
    expect(postingSnippet(escaped, "customer advocacy")).toBe("Strong customer advocacy, with design decisions grounded in data.");
    // Its other JSON escapes and its HTML entities are decoded too (#2038).
    const quoted = "\\u003cp\\u003eWe value \\\"ownership\\\" in our work.\\u003c\\/p\\u003e\\u003cul\\u003e\\u003cli\\u003eFigma \\u0026amp; prototyping\\u003c/li\\u003e\\u003cli\\u003eUsing a C:\\\\ drive \\u0026#39;daily\\u0026#39;\\u003c/li\\u003e\\u003c/ul\\u003e";
    expect(postingSnippet(quoted, "ownership")).toBe('We value "ownership" in our work.');
    expect(postingSnippet(quoted, "Figma")).toBe("Figma & prototyping");
    expect(postingSnippet(quoted, "daily")).toBe("Using a C:\\ drive 'daily'");
    // An abbreviation's dot does not end the quote (#1662): it was cut at "U.S." and "U.S. GAAP" read as not in the posting.
    const gaap = "Ensure revenue recognition and leases are accounted for in accordance with U.S. GAAP. Use tools, e.g. NetSuite, daily.";
    expect(postingSnippet(gaap, "revenue recognition")).toBe("Ensure revenue recognition and leases are accounted for in accordance with U.S. GAAP.");
    expect(postingSnippet(gaap, "U.S. GAAP")).toBe("Ensure revenue recognition and leases are accounted for in accordance with U.S. GAAP.");
    expect(postingSnippet(gaap, "NetSuite")).toBe("Use tools, e.g. NetSuite, daily.");
    // Plain text is left as it was.
    expect(postingSnippet("We use R&amp;D budgets.", "budgets")).toBe("We use R&amp;D budgets.");
    expect(postingSnippet(posting, "Design Engineer")).toBeUndefined();
  });

  it("pairs each keyword with the person's own line, and marks the rest unsupported", () => {
    const rows = keywordRows(report(), posting, resume, []);
    const by = (t: string) => rows.find((r) => r.term === t)!;
    expect(by("design systems").support).toEqual({ line: "Built the firm's design systems site in React, used by 40 teams", from: "resume" });
    expect(by("design systems").snippet).toMatch(/build design systems/);
    expect(by("Kubernetes")).toMatchObject({ support: null, used: false });
    expect(finalTerms(rows)).toEqual(["design systems", "accessibility audits", "TypeScript"]);
  });

  it("only trusts a cited line that is really in the resume or notes", () => {
    expect(supportFor("Kubernetes", "Ran Kubernetes clusters for 5 years", resume, [])).toBeNull();
    expect(supportFor("people leadership", "Ran WCAG accessibility audits across 12 products", resume, [])).toEqual({ line: "Ran WCAG accessibility audits across 12 products", from: "resume" });
  });

  it("a short resume line inside a made-up cite is not backing (#1627)", () => {
    const skills = "## Skills\n- User research\n- Figma";
    expect(supportFor("accessibility audits", "Ran accessibility audits and user research across three products", skills, [])).toBeNull();
    // A cite that is the line plus a little extra still counts.
    expect(supportFor("people leadership", "- Ran WCAG accessibility audits across 12 products.", resume, [])).toEqual({ line: "Ran WCAG accessibility audits across 12 products", from: "resume" });
    expect(supportFor("people leadership", "Acme: Ran WCAG accessibility audits across 12 products", resume, [])).toEqual({ line: "Ran WCAG accessibility audits across 12 products", from: "resume" });
  });

  it("an employer, city or the person's name does not back a skill (#1688)", () => {
    const master = [
      "# Ruby Chen",
      "Senior Software Engineer",
      "Silver Spring, MD • ruby@example.com • 555-123-4567",
      "## Experience",
      "### Senior Software Engineer, American Express | New York, NY | 01/2020 – Present",
      "- Built the card rewards checkout in TypeScript and Node.js",
      "### Acme Corp | 2014 – 2020",
      "#### Product Engineer | 2016 – 2020",
      "- Shipped billing dashboards in Angular",
    ].join("\n");
    for (const t of ["Express", "Spring", "Ruby", "Acme"]) expect(supportFor(t, undefined, master, [])).toBeNull();
    // The title, the headline and the bullets still back a term.
    expect(supportFor("Software Engineer", undefined, master, [])).toEqual({ line: "Senior Software Engineer", from: "resume" });
    expect(supportFor("Product Engineer", undefined, master, [])).toEqual({ line: "Product Engineer", from: "resume" });
    expect(supportFor("Node.js", undefined, master, [])).toEqual({ line: "Built the card rewards checkout in TypeScript and Node.js", from: "resume" });
  });

  it("a note without details is not evidence; a note with details is", () => {
    expect(supportFor("Kubernetes", undefined, resume, upsertNote([], "Kubernetes", ""))).toBeNull();
    expect(supportFor("Kubernetes", undefined, resume, upsertNote([], "kubernetes", "Run the k3s cluster for my side project"))).toEqual({ line: "Run the k3s cluster for my side project", from: "notes" });
  });

  it("the person can remove any keyword and add their own", () => {
    const rows = keywordRows(report({ keywordChoices: { include: ["Figma"], exclude: ["TypeScript"] } }), posting, resume, []);
    expect(rows.find((r) => r.term === "TypeScript")).toMatchObject({ removed: true, used: false });
    expect(rows.find((r) => r.term === "Figma")).toMatchObject({ mine: true, used: true, snippet: undefined });
    expect(finalTerms(rows)).toEqual(["design systems", "accessibility audits", "Figma"]);
  });

  it("edits to notes count the next time keywords are chosen", () => {
    const r = report();
    expect(finalTerms(keywordRows(r, posting, resume, []))).not.toContain("Kubernetes");
    expect(finalTerms(keywordRows(r, posting, resume, upsertNote([], "Kubernetes", "Run a k3s cluster")))).toContain("Kubernetes");
  });

  it("the go holds only for the exact list it was given for", () => {
    const rows = keywordRows(report(), posting, resume, []);
    expect(approvedFor(report(), rows)).toBe(false);
    const ok = report({ keywordsApproved: { terms: finalTerms(rows), at: "2026-10-26" } });
    expect(approvedFor(ok, rows)).toBe(true);
    const changed = keywordRows({ ...ok, keywordChoices: { include: [], exclude: ["design systems"] } }, posting, resume, []);
    expect(approvedFor(ok, changed)).toBe(false);
  });

  it("tells the model exactly the approved terms with their lines, and bans the rest", () => {
    const b = approvedBlock(keywordRows(report(), posting, resume, []));
    expect(b).toContain("- design systems (backed by: Built the firm's design systems site in React, used by 40 teams)");
    expect(b).toMatch(/Do not work in any other posting keyword\. Never use these: Kubernetes\./);
    expect(b).not.toMatch(/- Kubernetes/);
  });

  it("flags unapproved terms a draft carries that the resume doesn't", () => {
    const rows = keywordRows(report(), posting, resume, []);
    expect(unapprovedIn("Led Kubernetes rollouts and design systems", resume, rows)).toEqual(["Kubernetes"]);
  });
});

describe("postingSnippet and a board's page text (#1662)", () => {
  const page = [
    "TITLE: Nurse Educator: NPD Practitioner - Critical Care at Billings Clinic in Billings, Montana | Dreamwork",
    "TEXT:",
    "Nurse Educator: NPD Practitioner - Critical Care at Billings Clinic in Billings, Montana | Dreamwork Home · Billings Clinic · Nurse Educator: NPD Practitioner - Critical Care",
    " • Learning Facilitator: Uses the educational design process for critical care staff.",
    " • Change Agent: Advocates for process change at all levels using change",
    "management strategies and theories.(Maloney & Harper, 2022)",
    " • Leads competency",
    " • management for the unit.",
  ].join("\n");

  it("never quotes the page header that repeats the title as the posting asking for a keyword", () => {
    expect(postingSnippet(page, "critical care")).toBe("Learning Facilitator: Uses the educational design process for critical care staff.");
  });

  it("finds a term the posting wrapped over two lines", () => {
    expect(postingSnippet(page, "change management strategies")).toBe("Change Agent: Advocates for process change at all levels using change management strategies and theories.(Maloney & Harper, 2022)");
    // Two bullets are two lines, not one sentence.
    expect(postingSnippet(page, "competency management")).toBeUndefined();
  });
});

describe("postingSnippet and a page's JSON (#1662)", () => {
  it("quotes the sentence, not the JSON fields after it", () => {
    const tail = String.raw`\",\"datePosted\":\"2026-11-22T14:24:27.000Z\",\"dateModified\":\"2026-11-22T14:24:27.000Z\"`;
    const posting = `Proficiency in Microsoft Office Suite\nExcellent verbal, written and listening interpersonal skills, ability to lead other and influence at various levels of the organization${tail}`;
    expect(postingSnippet(posting, "interpersonal skills")).toBe("Excellent verbal, written and listening interpersonal skills, ability to lead other and influence at various levels of the organization");
    expect(postingSnippet(`Lead the team","datePosted":"2026-11-22"`, "Lead the team")).toBe("Lead the team");
  });
});

describe("postingSnippet window (#1314)", () => {
  const long = `Job expectations include familiarity with at least one area of engineering, acting as a go to reference across the organization, and applying knowledge to improve technical competencies through recruitment and development activities.</p><p><b>Position Summary:</b></p><p>This job is responsible for defining and leading the engineering approach and strategy for AI solutions across ${"the wider program and portfolio of solutions ".repeat(8)}for Global Markets Regulatory Reporting, to deliver significant business outcomes`;
  it("shows the term even when it sits far into a long passage", () => {
    for (const term of ["Regulatory Reporting", "Global Markets"]) {
      const q = postingSnippet(long, term)!;
      expect(q).toContain(term);
      expect(q.startsWith("…")).toBe(true);
      expect(q.length).toBeLessThanOrEqual(221);
    }
  });
  it("starts at the passage when the term is near the front", () => {
    const q = postingSnippet(long, "Job expectations")!;
    expect(q.startsWith("Job expectations")).toBe(true);
    expect(q.endsWith("…")).toBe(true);
  });
  it("cuts around the term as a whole word, not a piece of an earlier word (#1368)", () => {
    const filler = "and partner closely with product, design and data science on a roadmap that spans many teams ".repeat(2);
    const sql = `You will own our PostgreSQL clusters ${filler}and write SQL every day.`;
    expect(sql.length).toBeGreaterThan(220);
    expect(postingSnippet(sql, "SQL")).toMatch(/\bSQL\b/);
    expect(postingSnippet(`You will maintain the platform ${filler}and ship AI features to customers.`, "AI")).toMatch(/\bAI\b/);
  });
});

describe("keywordPicks (#738)", () => {
  const row = (term: string, o: Partial<KeywordRow> = {}): KeywordRow => ({ term, support: null, mine: false, removed: false, used: false, ...o });
  const posting = "Design Systems Engineer. You will own our design systems. Required: React and TypeScript. Design systems experience is a must. Nice to have: Figma.";

  it("picks unbacked keywords the posting leans on, most first, at most three", () => {
    const rows = [row("Figma"), row("design systems"), row("React", { snippet: "Required: React and TypeScript." }), row("TypeScript", { support: { line: "Built it in TypeScript", from: "resume" }, used: true })];
    expect(keywordPicks(rows, posting, "Design Systems Engineer")).toEqual(["design systems", "React"]);
  });

  it("recommends none when nothing stands out", () => {
    expect(keywordPicks([row("Figma")], posting, "Engineer")).toEqual([]);
  });

  it("skips removed keywords", () => {
    expect(keywordPicks([row("design systems", { removed: true })], posting, "Design Systems Engineer")).toEqual([]);
  });
});

describe("keywordPicks: short skills count only as their own word (#1377)", () => {
  const row = (term: string, snippet?: string): KeywordRow => ({ term, snippet, support: null, mine: false, removed: false, used: false });

  it.each([
    ["Go", "You will build backend services in Go.\nPartner with our go-to-market team on go-to-market launches."],
    ["R", "Analyze experiments in R.\nWork with R&D and present to R&D leads."],
    ["C", "Firmware in C.\nTooling in C++ and C#."],
  ])("%s named once is not a pick", (term, posting) => {
    expect(keywordPicks([row(term, posting.split("\n")[0])], posting, "Engineer")).toEqual([]);
  });

  it("Go named twice as its own word still is", () => {
    const posting = "You will build services in Go.\nWe write Go and some Python.";
    expect(keywordPicks([row("Go", "You will build services in Go.")], posting, "Backend Engineer")).toEqual(["Go"]);
  });
});

describe("a shorter keyword list (#1485)", () => {
  const row = (term: string, extra: Partial<KeywordRow> = {}): KeywordRow => ({ term, support: null, mine: false, removed: false, used: false, ...extra });
  const posting = Array.from({ length: 20 }, (_, i) => `skill ${i}`).join(", ") + ", tools, craft, portfolio.";

  it("caps a new plan at 12 and drops generic single words", () => {
    const terms = ["tools", "craft", ...Array.from({ length: 20 }, (_, i) => `skill ${i}`), "portfolio"];
    const plan = planFrom({ keywords: terms.map((term) => ({ term, experience: "" })) }, posting);
    expect(plan).toHaveLength(KEYWORD_CAP);
    expect(plan.map((p) => p.term)).toEqual(Array.from({ length: 12 }, (_, i) => `skill ${i}`));
  });

  it("trims an older long list to 12, keeping the person's own keywords and the starred picks", () => {
    const rows = [row("tools"), ...Array.from({ length: 20 }, (_, i) => row(`skill ${i}`)), row("portfolio"), row("my own thing", { mine: true })];
    const out = trimRows(rows, ["skill 18", "skill 19"], posting);
    expect(out).toHaveLength(12);
    expect(out.map((r) => r.term)).toEqual([...Array.from({ length: 9 }, (_, i) => `skill ${i}`), "skill 18", "skill 19", "my own thing"]);
  });

  it("leaves a short list alone", () => {
    const rows = [row("Figma"), row("accessibility")];
    expect(trimRows(rows, [], "Figma and accessibility")).toEqual(rows);
  });
});

describe("keywords come from the posting's own text (#1531)", () => {
  const posting = "Role: Senior Product Designer\nCompany: Acme\nLocation: New York\nWork mode: Remote\n\nSenior Product Designer\nYou will own the booking flow on iOS and Android.\nMust have design systems experience and user research.";
  const row = (term: string, extra: Partial<KeywordRow> = {}): KeywordRow => ({ term, support: null, mine: false, removed: false, used: false, ...extra });

  it("drops the title and the fact lines from a new plan", () => {
    const plan = planFrom({ keywords: ["Senior Product Designer", "Product Designer", "Remote", "design systems", "user research", "iOS"].map((term) => ({ term, experience: "" })) }, posting);
    expect(plan.map((p) => p.term)).toEqual(["design systems", "user research", "iOS"]);
  });

  it("drops them from an older list too, even when starred, but keeps the person's own", () => {
    const rows = [row("Remote"), row("Product Designer"), row("design systems"), row("Remote work", { mine: true })];
    expect(trimRows(rows, ["Remote"], posting).map((r) => r.term)).toEqual(["design systems", "Remote work"]);
  });

  it("gives the model the title as context and the posting body to pick from", () => {
    const p = keywordPlanPrompt(posting, "resume", "");
    expect(p).toContain("<job_title context only, not a keyword>\nSenior Product Designer\n</job_title>");
    expect(p).not.toContain("Work mode: Remote");
    expect(p).toContain("Must have design systems experience");
  });

  it("lets a fact the interview saved back a keyword", () => {
    expect(supportFor("design systems", undefined, "Resume without it", [], ["Built the design systems library for 3 apps"])).toEqual({ line: "Built the design systems library for 3 apps", from: "notes" });
    expect(supportFor("Kubernetes", undefined, "Resume", [], ["Built the design systems library"])).toBeNull();
  });
});

describe("a keyword with a second name in brackets (#1662)", () => {
  it("is backed by a line that names both, in any order", () => {
    const fact = "Capitalized sales commissions on new contracts under ASC 340-40, amortized over 4 years";
    expect(namesKeyword(fact, "capitalized sales commissions (ASC 340-40)")).toBe(true);
    expect(supportFor("capitalized sales commissions (ASC 340-40)", undefined, "Senior Accountant\n- Own the month-end close", [], [fact])).toEqual({ line: fact, from: "notes" });
    expect(supportFor("revenue recognition (ASC 606)", undefined, "- Lead revenue recognition for hardware contracts under ASC 606", [])).toMatchObject({ from: "resume" });
  });
  it("is not backed by one name alone", () => {
    expect(namesKeyword("Wrote SQL reports", "SQL (advanced)")).toBe(false);
    expect(namesKeyword("Booked the ASC 340-40 entry", "capitalized sales commissions (ASC 340-40)")).toBe(false);
  });
});

describe("a testing keyword and the tests themselves (#2528)", () => {
  it("is backed by a line that names the tests", () => {
    expect(namesKeyword("Ran usability tests with 40 users", "usability testing")).toBe(true);
    expect(namesKeyword("Ran A/B tests on onboarding", "A/B testing")).toBe(true);
    expect(namesKeyword("Wrote unit tests with Jest", "unit testing")).toBe(true);
    expect(namesKeyword("Ran a usability test each sprint", "Usability Testing")).toBe(true);
    expect(supportFor("usability testing", undefined, "- Ran usability tests with 40 users", [])).toEqual({ line: "Ran usability tests with 40 users", from: "resume" });
  });
  it("backs a tests keyword with the testing line too", () => {
    expect(namesKeyword("Led usability testing for checkout", "usability tests")).toBe(true);
    expect(namesKeyword("Led usability testing for checkout", "usability test")).toBe(true);
  });
  it("needs the same words before it", () => {
    expect(namesKeyword("Wrote unit tests with Jest", "usability testing")).toBe(false);
    expect(namesKeyword("Ran tests every release", "testing")).toBe(false);
    expect(testForms("testing")).toEqual([]);
    expect(testForms("contest")).toEqual([]);
    expect(testForms("load testing")).toEqual(["load test", "load tests"]);
  });
});

describe("a keyword is not backed by work that is only near it (#1662)", () => {
  it("tells the model a wider field does not back a narrower one, and to list the tools the posting names", () => {
    expect(KEYWORD_PLAN_SYSTEM).toContain("A wider or neighboring kind of work does not back a narrower one");
    expect(KEYWORD_PLAN_SYSTEM).toContain('"Water and sewer projects" does not back "wastewater treatment design"');
    expect(KEYWORD_PLAN_SYSTEM).toContain("A tool or software the posting names in its requirements");
  });

  it("gives the model the find's own Not a match reasons, and no block when there are none", () => {
    const posting = "Role: Project Manager\n\nLead water and wastewater treatment projects. BioWin preferred.";
    const p = keywordPlanPrompt(posting, "resume", "", ["Emphasis on treatment plant design and BioWin,\n while your strength is conveyance", " ", "Requires VA PE"]);
    expect(p).toContain("<gaps what the match scoring found this person lacks for this job>\n- Emphasis on treatment plant design and BioWin, while your strength is conveyance\n- Requires VA PE\n</gaps>");
    expect(KEYWORD_PLAN_SYSTEM).toContain("When <gaps> is given");
    expect(keywordPlanPrompt(posting, "resume", "")).not.toContain("<gaps");
    expect(keywordPlanPrompt(posting, "resume", "", [])).not.toContain("<gaps");
  });

  it("tells the resume step a keyword never changes what a line says the person worked on", () => {
    const rows = [{ term: "wastewater treatment", used: true, support: { line: "Project manager for 14 water and sewer projects", from: "resume" } }] as unknown as KeywordRow[];
    expect(approvedBlock(rows)).toContain("A keyword never changes what a line says the person worked on");
  });
});

describe("one or many of the same thing backs a keyword (#1662)", () => {
  it("lets a saved fact about one estimate back the keyword for estimates, and the other way round", () => {
    const fact = "At Piedmont Civil Group, built the construction cost estimate for a $4.2M pump station upgrade, within 3% of the low bid";
    expect(namesKeyword(fact, "construction cost estimates")).toBe(true);
    expect(namesKeyword("Wrote technical specifications for pumps and valves", "technical specification")).toBe(true);
    expect(namesKeyword("Managed 3 media agencies", "media agency")).toBe(true);
    expect(supportFor("construction cost estimates", undefined, "Resume without it", [], [fact])).toEqual({ line: fact, from: "notes" });
  });

  it("does not turn one word into another", () => {
    // Short words, names with capitals inside, and words that only look plural stay exact.
    for (const t of ["C#", "iOS", "AWS", "SaaS", "cloud DevOps", "data analysis", "small business", "Kubernetes status", "customer focus"]) expect(otherNumber(t)).toBeNull();
    // A one-word keyword is often a tool's name: it stays exact.
    for (const t of ["Spring", "React", "Kubernetes", "estimates"]) expect(otherNumber(t)).toBeNull();
    expect(namesKeyword("Opened the office in Colorado Springs", "Spring")).toBe(false);
    expect(otherNumber("cost estimates")).toBe("cost estimate");
    expect(otherNumber("cost estimate")).toBe("cost estimates");
    expect(otherNumber("media agency")).toBe("media agencies");
    // "process model" does not back "processing models", and a different last word never matches.
    expect(namesKeyword("Built a process model", "processing models")).toBe(false);
    expect(namesKeyword("Ran construction administration on a pump station", "construction cost estimates")).toBe(false);
  });

  it("keeps a capitalized name exact and drops 'es' after ss, ch, sh and x (#1988)", () => {
    expect(otherNumber("Microsoft Teams")).toBeNull();
    expect(supportFor("Microsoft Teams", undefined, "## Experience\n### Buyer, Acme\n- Partnered with the Microsoft team on a 2,000-seat licensing renewal", [])).toBeNull();
    expect(otherNumber("business processes")).toBe("business process");
    expect(otherNumber("sales pitches")).toBe("sales pitch");
    expect(otherNumber("search boxes")).toBe("search box");
    expect(namesKeyword("Redesigned the business process for vendor onboarding", "business processes")).toBe(true);
    expect(otherNumber("data pipelines")).toBe("data pipeline");
  });
});

describe("a Title Case keyword in the other number (#2653)", () => {
  it("is backed by the same plain words in the other number", () => {
    expect(namesKeyword("Built the design system for 12 teams", "Design Systems")).toBe(true);
    expect(namesKeyword("Led three design systems", "Design System")).toBe(true);
    expect(namesKeyword("Data visualizations for execs", "Data Visualization")).toBe(true);
    expect(namesKeyword("Shipped two mobile apps. Mobile app reviews rose 20%", "Mobile Apps")).toBe(true);
    expect(namesKeyword("Shipped the iOS app; Product roadmaps were next", "Product Roadmap")).toBe(true);
    expect(namesKeyword("- Design systems for 3 brands", "Design System")).toBe(true);
    expect(namesKeyword("Ran the design-systems guild", "Design System")).toBe(true);
    expect(namesKeyword("Owned software as a service products", "Software as a Service")).toBe(true);
  });
  it("is not backed by a name in capitals", () => {
    expect(namesKeyword("Partnered with the Microsoft team on a renewal", "Microsoft Teams")).toBe(false);
    expect(namesKeyword("Moved the team to Design Systems Inc", "Design System")).toBe(false);
    expect(namesKeyword("Shipped the design tool", "Design Systems")).toBe(false);
    expect(namesKeyword("Built the design system", "UX Design Systems")).toBe(false);
  });
});

describe("a Title Case spelled-out keyword is backed by its short name in the other number (#2656)", () => {
  it("backs 'Large Language Models' with 'LLM'", () => {
    expect(namesKeyword("Shipped LLM features", "Large Language Models")).toBe(true);
    expect(namesKeyword("Shipped LLM features", "large language models")).toBe(true);
    expect(namesKeyword("Built an llm eval harness", "Large Language Models")).toBe(true);
    expect(namesKeyword("Rolled out a CRM system for sales", "Customer Relationship Management Systems")).toBe(true);
    expect(namesKeyword("Trained ML models on claims data", "Machine Learning Model")).toBe(true);
  });
  it("keeps the case rules", () => {
    expect(namesKeyword("Rolled out a CRM System for sales", "Customer Relationship Management Systems")).toBe(false);
    expect(namesKeyword("Mixed 500 ml models of resin", "Machine Learning Model")).toBe(false);
    expect(namesKeyword("Shipped search features", "Large Language Models")).toBe(false);
  });
});

describe("an acronym in the other number backs a keyword (#2535)", () => {
  it("backs 'APIs' with 'API' and the reverse", () => {
    expect(namesKeyword("Built an API for partner billing", "APIs")).toBe(true);
    expect(namesKeyword("Built public APIs for partner billing", "API")).toBe(true);
    expect(namesKeyword("Built REST APIs for partner billing", "REST API")).toBe(true);
    expect(namesKeyword("Set team KPIs each quarter", "KPI")).toBe(true);
    expect(namesKeyword("Owned the SDK for iOS and Android", "SDKs")).toBe(true);
  });
  it("leaves short codes, names and acronyms ending in S alone", () => {
    for (const t of ["IT", "AWS", "SaaS", "iOS", "QA", "Kubernetes", "design systems"]) expect(acronymNumber(t)).toBeNull();
    expect(namesKeyword("Grew its team to 12", "IT")).toBe(false);
    expect(namesKeyword("Built an API", "SDKs")).toBe(false);
    expect(acronymNumber("APIs")).toBe("API");
    expect(acronymNumber("REST API")).toBe("REST APIs");
  });
});

describe("a US standard (2026-12-10 walkthrough)", () => {
  it("is backed by the plain acronym", () => {
    expect(namesKeyword("NetSuite, Sage Intacct, ASC 606, GAAP, SOX controls", "US GAAP")).toBe(true);
    expect(namesKeyword("Closed the books under GAAP", "U.S. GAAP")).toBe(true);
  });
  it("leaves words that are not an acronym alone", () => {
    expect(namesKeyword("Served in the Army", "US Army")).toBe(false);
    expect(namesKeyword("Wrote SOX controls", "US GAAP")).toBe(false);
  });
});

describe("a British spelling backs the American keyword and the reverse (#2609)", () => {
  it.each([
    ["Built data visualisation dashboards in D3", "data visualization"],
    ["Built data visualization dashboards in D3", "data visualisation"],
    ["Optimised checkout funnels for mobile", "optimized"],
    ["Led conversion optimisation across 4 markets", "conversion optimization"],
    ["Organisational design for a 40-person studio", "organizational design"],
    ["Researched user behaviour in onboarding", "user behavior"],
    ["Ran programme management for 3 launches", "program management"],
    ["Built financial modelling for the board", "financial modeling"],
    ["Analysed churn by cohort", "analyzed"],
    ["Moved two data centres to the cloud", "data centers"],
    ["Redesigned order fulfilment", "fulfillment"],
    ["Colour and typography for the design system", "color"],
    ["Shipped a product catalogue for 10,000 SKUs", "product catalog"],
    ["Defence contracts", "defense"],
  ])("%j backs %j", (line, term) => {
    expect(namesKeyword(line, term)).toBe(true);
  });

  it.each([
    ["Worked 40 hours a week", "hors"],
    ["Metric dashboards for sales", "meter"],
    ["Analyses of churn by cohort", "analysis"],
  ])("%j does not back %j", (line, term) => {
    expect(namesKeyword(line, term)).toBe(false);
  });
});
