import { describe, expect, it } from "vitest";
import { ANSWERS_SYSTEM, RESUME_SYSTEM, answersPrompt, resumePrompt, todayLine, linkedinUrl, withLinkedin, checkAnswer, fillField, middleNameAsk, hasKeyword, shortWordAt, keywordReport, newNumbers, resumeNote, type DraftInputs } from "./draft";

const inp: DraftInputs = {
  name: "Maya Ortiz Reyes",
  email: "maya@example.com",
  linkedinUrl: "https://www.linkedin.com/in/maya",
  links: [],
  brief: "",
  resume: "",
  posting: { company: "Acme", title: "Director", text: "" },
};

describe("fillField", () => {
  it("fills name, email and LinkedIn from the account", () => {
    expect(fillField("First Name", inp)?.content).toBe("Maya");
    expect(fillField("Last Name", inp)?.content).toBe("Ortiz Reyes");
    expect(fillField("Preferred First Name", inp)?.content).toBe("Maya");
    expect(fillField("Name", inp)?.content).toBe("Maya Ortiz Reyes");
    expect(fillField("Email", inp)?.content).toBe("maya@example.com");
    expect(fillField("LinkedIn Profile", inp)?.content).toBe("https://www.linkedin.com/in/maya");
  });

  it("fills Full Legal Name from the account and asks for a middle name or initial (#2472)", () => {
    expect(fillField("Full Legal Name", inp)?.content).toBe("Maya Ortiz Reyes");
    expect(fillField("Full Legal Name*", inp)?.content).toBe("Maya Ortiz Reyes");
    expect(fillField("Full legal name of your current employer", inp)).toBeNull();
    expect(fillField("Middle Initial", inp)).toBeNull();
    for (const l of ["Middle Initial", "Middle Name (optional)", "Middle initial:"]) {
      const a = middleNameAsk(l);
      expect(a?.content).toBe("");
      expect(a?.question).toMatch(/Leave it empty if you have none/);
    }
    expect(middleNameAsk("Middle Initial:")?.question).toContain('"Middle Initial"');
    expect(middleNameAsk("Middle school attended")).toBeNull();
    expect(middleNameAsk("First Name")).toBeNull();
  });

  it("fills legal, given and family name labels from the account (#1489)", () => {
    expect(fillField("Legal First Name", inp)?.content).toBe("Maya");
    expect(fillField("Legal Last Name *", inp)?.content).toBe("Ortiz Reyes");
    expect(fillField("Legal Name", inp)?.content).toBe("Maya Ortiz Reyes");
    expect(fillField("Given Name", inp)?.content).toBe("Maya");
    expect(fillField("Family Name", inp)?.content).toBe("Ortiz Reyes");
    expect(fillField("Surname", inp)?.content).toBe("Ortiz Reyes");
    expect(fillField("Zip Code", inp)).toBeNull();
  });

  it("fills one field for first and last name with the whole name, in the label's order (#2448)", () => {
    for (const label of ["First Name / Last Name", "First Name, Last Name", "Given Name / Surname *"]) expect(fillField(label, inp)?.content, label).toBe("Maya Ortiz Reyes");
    expect(fillField("Last Name, First Name", inp)?.content).toBe("Ortiz Reyes, Maya");
    expect(fillField("Last Name / Family Name", inp)?.content).toBe("Ortiz Reyes");
    expect(fillField("Surname/Last Name", inp)?.content).toBe("Ortiz Reyes");
    expect(fillField("First Name / Last Name", { ...inp, name: "Maya" })?.content).toBe("Maya");
    expect(fillField("Legal First Name and Last Name", inp)?.content).toBe("Maya Ortiz Reyes");
  });

  it("leaves a first-and-last-name field for someone else to the model (#2450)", () => {
    for (const label of [
      "Emergency contact first name and last name",
      "Reference 1: First Name / Last Name",
      "Supervisor's first name and last name",
      "Is your last name different from the first name on your ID?",
    ])
      expect(fillField(label, inp), label).toBeNull();
  });

  it("fills a full-name label that carries a required marker (#817)", () => {
    for (const label of ["Name *", "Full Name *", "Full name (required)", "Name:", "Full Name*"]) expect(fillField(label, inp)?.content).toBe("Maya Ortiz Reyes");
    expect(fillField("Name pronunciation", inp)).toBeNull();
  });

  it("turns a LinkedIn handle into a URL", () => {
    expect(linkedinUrl("ericseandevlin")).toBe("https://www.linkedin.com/in/ericseandevlin");
    expect(linkedinUrl("linkedin.com/in/maya/")).toBe("https://linkedin.com/in/maya");
    expect(linkedinUrl("https://www.linkedin.com/in/maya")).toBe("https://www.linkedin.com/in/maya");
    expect(fillField("LinkedIn Profile", { ...inp, linkedinUrl: "maya" })?.content).toBe("https://www.linkedin.com/in/maya");
  });

  it("leaves everything else to the model", () => {
    expect(fillField("Phone", inp)).toBeNull();
    expect(fillField("LinkedIn Profile", { ...inp, linkedinUrl: null })).toBeNull();
  });
});

describe("withLinkedin (#736)", () => {
  const md = "# Maya Lin\nNew York • maya@example.com • maya.co • linkedin.com/in/mayal\n\n## Experience\n- Wrote about linkedin.com/in/someone-else";
  it("puts the profile's link in the contact block and leaves the rest alone", () => {
    const out = withLinkedin(md, "https://www.linkedin.com/in/mayalin/");
    expect(out).toContain("maya.co • linkedin.com/in/mayalin\n");
    expect(out).toContain("linkedin.com/in/someone-else");
  });
  it("replaces a full URL too, and does not double a correct one", () => {
    expect(withLinkedin("# M\nhttps://www.linkedin.com/in/mayal/ • x\n\n## E", "linkedin.com/in/mayalin")).toBe("# M\nlinkedin.com/in/mayalin • x\n\n## E");
    expect(withLinkedin("# M\nlinkedin.com/in/mayalin\n\n## E", "https://www.linkedin.com/in/mayalin")).toBe("# M\nlinkedin.com/in/mayalin\n\n## E");
  });
  it("changes nothing without a profile link", () => {
    expect(withLinkedin(md, null)).toBe(md);
  });
});

describe("keywords", () => {
  it("backs .NET with ASP.NET and VB.NET (#2593)", () => {
    expect(hasKeyword("Built payment APIs in ASP.NET Core and C# for 3 million users", ".NET")).toBe(true);
    expect(hasKeyword("Built APIs in ASP.NET MVC", ".NET")).toBe(true);
    expect(hasKeyword("Built services in VB.NET.", ".NET")).toBe(true);
    expect(hasKeyword("Moved the app to ASP.NET Core", ".NET Core")).toBe(true);
    // Not the bare word, and not the reverse: ".NET" alone doesn't back "ASP.NET".
    expect(hasKeyword("Visited the site example.com and the net", ".NET")).toBe(false);
    expect(hasKeyword("Built services in .NET", "ASP.NET")).toBe(false);
  });

  it("matches a JavaScript tool written with .js or JS (#2484)", () => {
    expect(hasKeyword("Used React.js and Redux", "React")).toBe(true);
    expect(hasKeyword("Built ReactJS apps", "React")).toBe(true);
    expect(hasKeyword("Built UI in Vue.js.", "Vue")).toBe(true);
    expect(hasKeyword("Shipped NodeJS APIs", "Node.js")).toBe(true);
    expect(hasKeyword("Shipped Node.js APIs", "NodeJS")).toBe(true);
    expect(hasKeyword("Shipped Node.js APIs", "node.js")).toBe(true);
    // Not the bare name for an X.js keyword, and not a word that only starts the same.
    expect(hasKeyword("Planned the next release", "Next.js")).toBe(false);
    expect(hasKeyword("Ran Express delivery", "Express.js")).toBe(false);
    expect(hasKeyword("Reactive programming", "React")).toBe(false);
    expect(hasKeyword("Used Angular", "AngularJS")).toBe(false);
  });

  it("matches another common name for the same tool (#2539)", () => {
    expect(hasKeyword("Built on Postgres", "PostgreSQL")).toBe(true);
    expect(hasKeyword("Built on PostgreSQL", "Postgres")).toBe(true);
    expect(hasKeyword("Deployed to K8s", "Kubernetes")).toBe(true);
    expect(hasKeyword("Ran Kubernetes clusters", "K8s")).toBe(true);
    expect(hasKeyword("Wrote Golang services", "Go")).toBe(true);
    expect(hasKeyword("Wrote Go services", "Golang")).toBe(true);
    expect(hasKeyword("Ran workloads on Google Cloud Platform", "GCP")).toBe(true);
    expect(hasKeyword("Ran workloads on GCP", "Google Cloud")).toBe(true);
    expect(hasKeyword("Moved to Amazon Web Services", "AWS")).toBe(true);
    expect(hasKeyword("Designed RESTful APIs", "REST APIs")).toBe(true);
    expect(hasKeyword("Designed REST APIs", "RESTful APIs")).toBe(true);
    expect(hasKeyword("Owned the CICD pipelines", "CI/CD")).toBe(true);
    expect(hasKeyword("Owned the CI/CD pipelines", "CICD")).toBe(true);
    expect(hasKeyword("Modeled in MS Excel", "Microsoft Excel")).toBe(true);
    expect(hasKeyword("Modeled in Microsoft Excel", "MS Excel")).toBe(true);
    expect(hasKeyword("Led user experience design", "UX design")).toBe(true);
    expect(hasKeyword("Led UX design", "user experience design")).toBe(true);
    expect(hasKeyword("Ran a11y audits", "accessibility")).toBe(true);
    expect(hasKeyword("Built ML models", "machine learning")).toBe(true);
    expect(hasKeyword("Built machine learning models", "ML")).toBe(true);
    expect(hasKeyword("Shipped AI features", "artificial intelligence")).toBe(true);
    expect(hasKeyword("Shipped artificial intelligence features", "AI")).toBe(true);
    expect(hasKeyword("Shipped AI-driven search", "Artificial Intelligence")).toBe(true);
    // Not plain English, and not a part of another word.
    expect(hasKeyword("Ready to go live", "Golang")).toBe(false);
    expect(hasKeyword("Mixed 500 mL batches", "machine learning")).toBe(false);
    expect(hasKeyword("Said hi to the team", "artificial intelligence")).toBe(false);
    expect(hasKeyword("Took a rest day", "RESTful")).toBe(false);
    expect(hasKeyword("Earned an MS in HCI", "Microsoft Excel")).toBe(false);
    expect(hasKeyword("Built on MySQL", "Postgres")).toBe(false);
    expect(hasKeyword("Designed the UI kit", "user experience")).toBe(false);
  });

  it("matches an acronym and its spelled-out name (#2652)", () => {
    expect(hasKeyword("Led search engine optimization for the marketing site", "SEO")).toBe(true);
    expect(hasKeyword("Owned SEO for 40 product pages", "Search Engine Optimization")).toBe(true);
    expect(hasKeyword("Owned SEO for 40 product pages", "SEO strategy")).toBe(false);
    expect(hasKeyword("Set the search engine optimization strategy", "SEO strategy")).toBe(true);
    expect(hasKeyword("Built natural language processing pipelines", "NLP")).toBe(true);
    expect(hasKeyword("Built NLP pipelines", "Natural Language Processing")).toBe(true);
    expect(hasKeyword("Shipped features on large language models", "LLMs")).toBe(true);
    expect(hasKeyword("Shipped features on LLMs", "Large Language Models")).toBe(true);
    expect(hasKeyword("Built a large language model evaluation suite", "LLM")).toBe(true);
    expect(hasKeyword("Integrated our customer relationship management system", "CRM")).toBe(true);
    expect(hasKeyword("Ran quality assurance for releases", "QA")).toBe(true);
    expect(hasKeyword("Ran QA for releases", "Quality Assurance")).toBe(true);
    expect(hasKeyword("Practiced test-driven development", "TDD")).toBe(true);
    expect(hasKeyword("Built software as a service products", "SaaS")).toBe(true);
    expect(hasKeyword("Built SaaS products", "Software as a Service")).toBe(true);
    expect(hasKeyword("MS in Human-Computer Interaction", "HCI")).toBe(true);
    expect(hasKeyword("MS in HCI", "Human-Computer Interaction")).toBe(true);
    // Iowa is not information architecture.
    expect(hasKeyword("Product Designer, Des Moines, IA", "Information Architecture")).toBe(false);
  });

  it("matches a slash pair written in the other order (#2540)", () => {
    expect(hasKeyword("Led UI/UX design for the app", "UX/UI design")).toBe(true);
    expect(hasKeyword("Led UX/UI design for the app", "UI/UX design")).toBe(true);
    expect(hasKeyword("Led UX / UI design", "UI/UX")).toBe(true);
    expect(hasKeyword("Ran Scrum/Agile ceremonies", "Agile/Scrum")).toBe(true);
    // Both parts, in either order, side by side.
    expect(hasKeyword("Led UX design", "UI/UX design")).toBe(false);
    expect(hasKeyword("Led UX research and UI design", "UI/UX")).toBe(false);
  });

  it("matches a name ending in an acronym or number split or closed up (#2529)", () => {
    expect(hasKeyword("Built dashboards in PowerBI", "Power BI")).toBe(true);
    expect(hasKeyword("Built dashboards in Power BI", "PowerBI")).toBe(true);
    expect(hasKeyword("Kept SOC2 compliance", "SOC 2")).toBe(true);
    expect(hasKeyword("Kept SOC 2 compliance", "SOC2")).toBe(true);
    expect(hasKeyword("Ran Office365 migration", "Office 365")).toBe(true);
    expect(hasKeyword("Ran ISO 27001 audits", "ISO27001")).toBe(true);
    // Only at that point, and not a plain two-word name or a camel-case word.
    expect(hasKeyword("Built dashboards in Power", "Power BI")).toBe(false);
    expect(hasKeyword("Kept SOC compliance", "SOC2")).toBe(false);
    expect(hasKeyword("Wrote Type Script", "TypeScript")).toBe(false);
    expect(hasKeyword("Built a database", "data base")).toBe(false);
  });

  it("matches whole words, ignoring case and punctuation", () => {
    expect(hasKeyword("Led design systems at scale.", "Design Systems")).toBe(true);
    // A compound hyphenated on one side and closed on the other (#2278).
    expect(hasKeyword("Built ecommerce flows", "e-commerce")).toBe(true);
    expect(hasKeyword("Built e-commerce flows", "ecommerce")).toBe(true);
    expect(hasKeyword("Frontend engineering", "front-end")).toBe(true);
    expect(hasKeyword("Led back-end work", "Backend")).toBe(true);
    expect(hasKeyword("Built e-commerce flows", "commerce")).toBe(true);
    expect(hasKeyword("Owned go-to-market", "Go")).toBe(false);
    expect(hasKeyword("Led C-suite reviews", "C")).toBe(false);
    expect(hasKeyword("Built frontends", "front-end")).toBe(false);
    expect(hasKeyword("Built in React/TypeScript", "TypeScript")).toBe(true);
    expect(hasKeyword("Reactive programming", "React")).toBe(false);
    expect(hasKeyword("C# and .NET", "C#")).toBe(true);
    // A short skill is its own word, not a piece of R&D, go-to-market or C-suite (#1087).
    expect(hasKeyword("Ran the R&D design team of 12", "R")).toBe(false);
    expect(hasKeyword("Led go-to-market launches", "Go")).toBe(false);
    // Nor go-live, go-ahead, go-forward or a go/no-go call (#1759).
    expect(hasKeyword("Led the go-live of the billing platform", "Go")).toBe(false);
    expect(hasKeyword("Got the go-ahead on the rollout", "Go")).toBe(false);
    expect(hasKeyword("Set the go-forward plan", "Go")).toBe(false);
    expect(hasKeyword("Ran the go/no-go review", "Go")).toBe(false);
    expect(hasKeyword("Built Go-based services", "Go")).toBe(true);
    // A lowercase "go", or "Go live" with a space, is English too (#2134).
    expect(hasKeyword("Took three products from concept to go live", "Go")).toBe(false);
    expect(hasKeyword("Built an on-the-go ordering app", "Go")).toBe(false);
    expect(hasKeyword("Let go of 3 vendors", "Go")).toBe(false);
    expect(hasKeyword("Go live in six weeks", "Go")).toBe(false);
    expect(hasKeyword("Owned the Go to market plan", "Go")).toBe(false);
    expect(hasKeyword("Go, Python and SQL", "Go")).toBe(true);
    expect(hasKeyword("Services in GO and Rust", "Go")).toBe(true);
    expect(shortWordAt("built go services", 6, "go")).toBe(true);
    expect(hasKeyword("Presented to the C-suite", "C")).toBe(false);
    expect(hasKeyword("Owned the P&L", "P")).toBe(false);
    expect(hasKeyword("Built models in Python or R.", "R")).toBe(true);
    expect(hasKeyword("R/Python, R&D lead", "R")).toBe(true);
    expect(hasKeyword("Services in Go, C++ and C#", "Go")).toBe(true);
    expect(hasKeyword("Shipped AI-driven search", "AI")).toBe(true);
    expect(hasKeyword("Wrote C and C++", "C")).toBe(true);
  });

  it("reports coverage before and after, with where each was added", () => {
    const r = keywordReport("Led design systems.", "Led design systems and accessibility work.", {
      keywords: ["design systems", "accessibility", "GraphQL", "Accessibility"],
      resume: "",
      changes: [{ keyword: "Accessibility", where: "Experience: Citi" }],
      notes: ["Moved a11y work up."],
    });
    expect(r).toEqual([
      { term: "design systems", before: true, after: true },
      { term: "accessibility", before: false, after: true, where: "Experience: Citi" },
      { term: "GraphQL", before: false, after: false },
    ]);
    expect(resumeNote(r, { keywords: [], resume: "", changes: [], notes: ["Moved a11y work up."] }, ["17+"])).toBe(
      "- Approved keywords in the resume 1/3 → 2/3\n- Added:\n  - accessibility (Experience: Citi)\n- Moved a11y work up.\n- Check these numbers, they aren't in your master resume: 17+",
    );
  });
});

describe("keywordReport with the person's picks", () => {
  it("shows picks even when the model skipped them, and marks them", () => {
    const r = keywordReport("Led design systems.", "Led design systems with AI fluency.", { keywords: ["design systems", "SQL"], resume: "", changes: [], notes: [] }, "design systems, SQL, AI fluency", { include: ["AI fluency"], exclude: ["SQL"] });
    expect(r).toEqual([
      { term: "design systems", before: true, after: true },
      { term: "SQL", before: false, after: false, choice: "exclude" },
      { term: "AI fluency", before: false, after: true, choice: "include" },
    ]);
  });
});

describe("keywordReport counts a keyword in the other number (#2656)", () => {
  it("counts 'LLM' for 'large language models' and 'Large Language Models'", () => {
    const r = keywordReport("Shipped LLM features.", "Shipped LLM features. Built the design system.", { keywords: ["large language models", "Large Language Models", "Design Systems"], resume: "", changes: [], notes: [] });
    expect(r).toEqual([
      { term: "large language models", before: true, after: true },
      { term: "Design Systems", before: false, after: true },
    ]);
  });
});

describe("keywordReport with the posting", () => {
  it("drops keywords that aren't in the posting (invented or planted)", () => {
    const r = keywordReport("Led design systems.", "Led design systems and pomegranate work.", { keywords: ["design systems", "pomegranate"], resume: "", changes: [], notes: [] }, "We need design systems leadership.");
    expect(r.map((x) => x.term)).toEqual(["design systems"]);
  });
});

describe("newNumbers", () => {
  it("reads 'doubled', 'tripled' and 'halved' in the master as 2x, 3x and 50% (#2594)", () => {
    expect(newNumbers("- Doubled trial-to-paid conversion in 2023", "- Drove 2x trial-to-paid conversion in 2023")).toEqual([]);
    expect(newNumbers("- Tripled pipeline in a year", "- Grew pipeline 3x in a year")).toEqual([]);
    expect(newNumbers("- Halved build times", "- Cut build times 50%")).toEqual([]);
    expect(newNumbers("- Cut build times in half", "- Cut build times by 50%")).toEqual([]);
    // The master side only: a draft's "doubled" doesn't excuse its own "3x".
    expect(newNumbers("- Doubled pipeline", "- Grew pipeline 3x")).toEqual(["3x"]);
    expect(newNumbers("- Grew pipeline", "- Doubled pipeline to 3x")).toEqual(["3x"]);
  });

  it("flags numbers the master resume never had, not years", () => {
    const master = "Grew revenue 40% to $2.5M across 12 teams, 2019 to 2024.";
    expect(newNumbers(master, "Grew revenue 40% to $2.5M across 12 teams.")).toEqual([]);
    expect(newNumbers(master, "Grew revenue 45% across 30 teams in 2021.")).toEqual(["45%", "30"]);
  });

  it("doesn't take the next word's first letter as a unit (#891)", () => {
    expect(newNumbers("Mentored 6 designers across 3 teams.", "Mentored 6 mid-level designers across 3 business teams.")).toEqual([]);
    // A number word in the master is the same fact as its digits in the draft (#1760).
    expect(newNumbers("Managed a team of five designers", "Managed a team of 5 designers")).toEqual([]);
    expect(newNumbers("Ran Twelve launches across three regions.", "Ran 12 launches across 3 regions.")).toEqual([]);
    expect(newNumbers("Managed a team of five designers", "Managed a team of 8 designers")).toEqual(["8"]);
    expect(newNumbers("One of the leads on the team", "1 of 4 leads")).toEqual(["1", "4"]);
    expect(newNumbers("Cut load time to 100ms for 5 brands.", "Cut load time to 100ms for 5 key brands.")).toEqual([]);
    expect(newNumbers("Raised $2M with 10x growth.", "Raised $3M with 10x growth and 10+ hires.")).toEqual(["$3m", "10+"]);
    expect(newNumbers("Led 4 teams.", "Led 4 teams and $5 million in spend.")).toEqual(["$5m"]);
  });

  it("doesn't take a word like B2B, K-12 or M&A after a number as its unit (#1932)", () => {
    expect(newNumbers("Launched 3 B2B products", "Launched 3 products")).toEqual([]);
    expect(newNumbers("Built tools for 4 K-12 districts", "Built tools for 4 school districts")).toEqual([]);
    expect(newNumbers("Supported 12 M&A deals", "Supported 12 deals")).toEqual([]);
    expect(newNumbers("Launched 3 products", "Launched 3 B2B products")).toEqual([]);
    // Units still read: a range, a plus, and a unit before a stop.
    expect(newNumbers("Raised $5M-$10M from 50K+ users", "Raised $5M-$10M from 50K+ users")).toEqual([]);
    expect(newNumbers("Raised $5M.", "Raised $6M.")).toEqual(["$6m"]);
    expect(newNumbers("Grew to 5K users", "Grew from 5K-10K users")).toEqual(["10k"]);
  });

  it("reads tens, hundreds, a dozen and 'per cent' in the master as the draft's digits (#1798)", () => {
    expect(newNumbers("Led thirty engineers", "Led 30 engineers")).toEqual([]);
    expect(newNumbers("Opened Forty stores", "Opened 40 stores")).toEqual([]);
    expect(newNumbers("Managed twenty-five designers and sixty one vendors", "Managed 25 designers and 61 vendors")).toEqual([]);
    expect(newNumbers("Served one hundred clients", "Served 100 clients")).toEqual([]);
    expect(newNumbers("Served two hundred and fifty clients", "Served 250 clients")).toEqual([]);
    expect(newNumbers("Ran a dozen launches", "Ran 12 launches")).toEqual([]);
    expect(newNumbers("Cut costs by ten percent", "Cut costs by 10%")).toEqual([]);
    expect(newNumbers("Grew revenue by 35 per cent", "Grew revenue by 35%")).toEqual([]);
    expect(newNumbers("Grew revenue by 35%", "Grew revenue by 35 per cent")).toEqual([]);
    expect(newNumbers("Reached ten thousand users", "Reached 10,000 users")).toEqual([]);
    // Still flagged: a different number, and "hundreds" or "dozens" are no count.
    expect(newNumbers("Led thirty engineers", "Led 35 engineers")).toEqual(["35"]);
    expect(newNumbers("Served hundreds of clients across dozens of teams", "Served 100 clients across 12 teams")).toEqual(["100", "12"]);
    expect(newNumbers("One of the leads on the team", "1 of the leads")).toEqual(["1"]);
  });

  it("flags a made-up number the draft spells out (#1931)", () => {
    expect(newNumbers("Managed a team of 6 designers", "Managed a team of twelve designers")).toEqual(["12"]);
    expect(newNumbers("10 years in product design", "I bring fifteen years of product design")).toEqual(["15"]);
    expect(newNumbers("Reached 10,000 users", "Reached one million users")).toEqual(["1m"]);
    // The same fact in words on either side, and a lone "one", stay unflagged.
    expect(newNumbers("Managed a team of 6 designers", "Managed a team of six designers")).toEqual([]);
    expect(newNumbers("Led thirty engineers", "Led thirty engineers")).toEqual([]);
    expect(newNumbers("Led 4 teams", "One of the leads across 4 teams")).toEqual([]);
  });

  it("reads 'one million', 'a thousand' and 'half a million' in the master as the draft's digits (#1920)", () => {
    expect(newNumbers("Reached one million users", "Reached 1 million users")).toEqual([]);
    expect(newNumbers("Reached One Million users", "Reached 1M users")).toEqual([]);
    expect(newNumbers("Opened one thousand stores", "Opened 1,000 stores")).toEqual([]);
    expect(newNumbers("Served a million riders", "Served 1M riders")).toEqual([]);
    expect(newNumbers("Managed one billion dollars in spend", "Managed 1 billion dollars in spend")).toEqual([]);
    expect(newNumbers("Grew to half a million users", "Grew to 500K users")).toEqual([]);
    expect(newNumbers("Grew to half a million users", "Grew to 500,000 users")).toEqual([]);
    expect(newNumbers("Processed half a billion events", "Processed 500M events")).toEqual([]);
    // Still flagged: a different count, and a lone "one" is no count.
    expect(newNumbers("Reached one million users", "Reached 2 million users")).toEqual(["2m"]);
    expect(newNumbers("Grew to half a million users", "Grew to 600K users")).toEqual(["600k"]);
    expect(newNumbers("One of the leads on the team", "1 of the leads")).toEqual(["1"]);
  });

  it("reads a + after a unit the way it reads one after a plain number (#1611)", () => {
    expect(newNumbers("Served 50K+ users.", "Served over 50,000 users.")).toEqual([]);
    expect(newNumbers("Served over 50,000 users.", "Served 50K+ users.")).toEqual([]);
    expect(newNumbers("Managed $2MM+ budgets.", "Managed budgets of more than $2 million.")).toEqual([]);
    expect(newNumbers("Lifted conversion 20%+.", "Lifted conversion over 20%.")).toEqual([]);
    expect(newNumbers("Served 50K+ users.", "Served 50K users.")).toEqual([]);
    expect(newNumbers("Served 50K users.", "Served 50K+ users.")).toEqual(["50k+"]);
  });

  it("reads one fact in two spellings as the same number (#901)", () => {
    expect(newNumbers("Grew revenue to $1.2 million in 2021.", "Grew revenue to $1.2M in 2021.")).toEqual([]);
    expect(newNumbers("Managed a $300 thousand budget, up 20 percent.", "Managed a $300K budget, up 20%.")).toEqual([]);
    expect(newNumbers("Over 15 years leading teams.", "15+ years leading teams.")).toEqual([]);
    expect(newNumbers("More than 40 engineers.", "40+ engineers.")).toEqual([]);
    expect(newNumbers("Staff Engineer, Jan 2020 to 03/2023.", "Staff Engineer, 01/2020 to 03/2023.")).toEqual([]);
  });

  it("still flags a number the master never had, in any spelling (#901)", () => {
    expect(newNumbers("Grew revenue to $1.2 million.", "Grew revenue to $1.5M.")).toEqual(["$1.5m"]);
    expect(newNumbers("15 years leading teams.", "15+ years leading teams.")).toEqual(["15+"]);
    expect(newNumbers("Over 15 years.", "20+ years.")).toEqual(["20+"]);
  });

  it("flags a count with a thousands comma even when its digits look like a year (#1218)", () => {
    expect(newNumbers("Grew the community to 200 members, 2019 to 2024.", "Grew the community to 2,000 members.")).toEqual(["2000"]);
    expect(newNumbers("Led a team of 12.", "Shipped to 1,950 stores.")).toEqual(["1950"]);
    // A bare year is still a year.
    expect(newNumbers("Led a team of 12.", "Led a team of 12 since 2019.")).toEqual([]);
  });
});

describe("repeated follow-ups (#2084)", () => {
  it("names the question a follow-up belongs to, in the draft and in the question back", () => {
    const item = { index: 4, kind: "answer" as const, prompt: "If yes, please explain", required: true, follows: "Are you bound by a non-compete?" };
    expect(checkAnswer(item, undefined).question).toBe('What should go in "If yes, please explain (after "Are you bound by a non-compete?")"?');
  });
});

describe("checkAnswer", () => {
  const sel = { index: 3, kind: "answer" as const, prompt: "Will you require sponsorship?", required: true, options: ["Yes", "No"] };

  it("keeps a real option, matching its exact spelling", () => {
    expect(checkAnswer(sel, { index: 3, content: "no", sources: ["profile: work authorization"], question: "", note: "" })).toMatchObject({ content: "No", question: null });
  });

  it("keeps an answer spelled like the option apart from quotes, dashes, a required mark or spacing (#1524)", () => {
    const eeo = { ...sel, options: ["I don’t wish to answer", "Yes – I am authorized*", "Full-time"] };
    const ask = (content: string) => checkAnswer(eeo, { index: 3, content, sources: [], question: "", note: "" });
    expect(ask("I don't wish to answer")).toMatchObject({ content: "I don’t wish to answer", question: null });
    expect(ask("Yes - I am authorized")).toMatchObject({ content: "Yes – I am authorized*", question: null });
    expect(ask("Full time")).toMatchObject({ content: "Full-time", question: null });
    expect(checkAnswer({ ...sel, multi: true, options: ["Full-time", "Part-time"] }, { index: 3, content: "Full time\nPart time", sources: [], question: "", note: "" }).content).toBe("Full-time\nPart-time");
  });

  it("still never takes a prefix: No is not None (#1524)", () => {
    const d = checkAnswer({ ...sel, options: ["None", "Some"] }, { index: 3, content: "No", sources: [], question: "", note: "" });
    expect(d.content).toBe("");
  });

  it("never fills a choice the model picked while asking or saying it can't tell (#1662)", () => {
    const heard = { index: 5, kind: "answer" as const, prompt: "How did you hear about this opportunity?", required: true, options: ["Employee Referral", "Company website", "LinkedIn", "Other"] };
    const guess = checkAnswer(heard, { index: 5, content: "Employee Referral", sources: [], question: "", note: "I can't tell how you heard of this role, so please confirm the right option." });
    expect(guess.content).toBe("");
    expect(guess.question).toMatch(/Employee Referral, Company website, LinkedIn, Other/);
    const sponsor = checkAnswer(sel, { index: 3, content: "No", sources: [], question: "", note: "Your materials don't address sponsorship, so please confirm." });
    expect(sponsor).toMatchObject({ content: "", question: expect.stringMatching(/sponsorship/) });
    const asked = checkAnswer(sel, { index: 3, content: "No", sources: [], question: "Will you need sponsorship?", note: "" });
    expect(asked).toMatchObject({ content: "", question: "Will you need sponsorship?" });
    // A sure answer with a plain note still goes in.
    expect(checkAnswer(sel, { index: 3, content: "No", sources: ["profile"], question: "", note: "Your profile says you are a US citizen." }).content).toBe("No");
    expect(checkAnswer(sel, { index: 3, content: "No", sources: [], question: "", note: "Your materials show no prior work with this company." }).content).toBe("No");
  });

  it("turns a made-up option into a question", () => {
    const d = checkAnswer(sel, { index: 3, content: "Not at this time", sources: [], question: "", note: "" });
    expect(d.content).toBe("");
    expect(d.question).toMatch(/Yes, No/);
  });

  it("asks when the model left it blank or skipped it", () => {
    expect(checkAnswer(sel, undefined).question).toMatch(/sponsorship/);
    expect(checkAnswer({ ...sel, options: null }, { index: 3, content: "", sources: [], question: "", note: "" }).question).toMatch(/sponsorship/);
  });

  describe("select-any questions (#624)", () => {
    const multi = { index: 4, kind: "answer" as const, prompt: "Which areas have you worked in?", required: false, options: ["Design systems", "Research", "Front-end"], multi: true };
    const raw = (content: string) => ({ index: 4, content, sources: [], question: "", note: "" });

    it("keeps every real option, one per line, in the form's spelling", () => {
      expect(checkAnswer(multi, raw("design systems\n- Front-end\n\nDesign systems"))).toMatchObject({ content: "Design systems\nFront-end", question: null });
    });

    it("asks when any line isn't an option", () => {
      const d = checkAnswer(multi, raw("Design systems\nMarketing"));
      expect(d.content).toBe("");
      expect(d.question).toMatch(/Design systems, Research, Front-end/);
    });

    it("still wants a single option when the question isn't select-any", () => {
      expect(checkAnswer({ ...multi, multi: false }, raw("Design systems\nResearch")).content).toBe("");
    });
  });

  it("marks select-any questions in the prompt (#624)", () => {
    const p = answersPrompt(inp, [{ index: 0, kind: "answer", prompt: "Areas?", required: false, options: ["A", "B"], multi: true }, { index: 1, kind: "answer", prompt: "Sponsorship?", required: true, options: ["Yes", "No"] }]);
    expect(p).toContain("0. [answer, select any] Areas?");
    expect(p).toContain("1. [answer, required] Sponsorship?");
  });
});


describe("newNumbers: the same number spelled another way (#1148)", () => {
  it("a plain number the master states with \"over\" is not new", () => {
    expect(newNumbers("Managed over 20 engineers.", "Managed 20 engineers.")).toEqual([]);
  });
  it("round numbers compare across spellings", () => {
    expect(newNumbers("Grew to 1,000,000 users.", "Grew to 1M users.")).toEqual([]);
    expect(newNumbers("Saved $250K a year.", "Saved $250,000 a year.")).toEqual([]);
    expect(newNumbers("Raised $1,200,000.", "Raised $1.2 million.")).toEqual([]);
  });
  it("\"MM\" is millions (#1170)", () => {
    expect(newNumbers("Managed a $5M budget", "Managed a $5MM budget")).toEqual([]);
    expect(newNumbers("Managed a $5,000,000 budget", "Managed a $5 MM budget")).toEqual([]);
    expect(newNumbers("Managed a $5MM budget", "Managed a $5M budget")).toEqual([]);
    expect(newNumbers("Managed a $5MM budget", "Managed a $6MM budget")).toEqual(["$6m"]);
  });
  it("dollars and USD in words are the $ sign (#2276)", () => {
    expect(newNumbers("Closed a $3M deal.", "Closed a 3 million dollar deal.")).toEqual([]);
    expect(newNumbers("Saved $300K.", "Saved 300,000 dollars.")).toEqual([]);
    expect(newNumbers("Budget of USD 2M.", "Budget of $2M.")).toEqual([]);
    expect(newNumbers("A 2 million USD budget.", "A $2M budget.")).toEqual([]);
    expect(newNumbers("Saved 1.2 million dollars.", "Saved $1.2M.")).toEqual([]);
    expect(newNumbers("Raised US$4M.", "Raised $4M.")).toEqual([]);
    expect(newNumbers("Grew to $5M USD.", "Grew to $5M.")).toEqual([]);
    // A currency the master never named is still new, and so is another amount.
    expect(newNumbers("Saved 1.2M in costs.", "Saved $1.2M in costs.")).toEqual(["$1.2m"]);
    expect(newNumbers("Closed a $3M deal.", "Closed a 4 million dollar deal.")).toEqual(["$4m"]);
  });
  it("a bigger claim is still new", () => {
    expect(newNumbers("Managed 20 engineers.", "Managed over 20 engineers.")).toEqual(["20+"]);
    expect(newNumbers("Grew to 1,000,000 users.", "Grew to 2M users.")).toEqual(["2m"]);
  });
});

describe("newNumbers: a digit inside a word is not a number (#1393)", () => {
  it.each([
    ["Led design for SaaS products.", "Led design for B2B SaaS products."],
    ["Built sites in HTML and CSS.", "Built sites in HTML5 and CSS3."],
    ["Stored assets in the cloud.", "Stored assets in S3 and HTML55."],
  ])("%s -> %s adds no number", (master, draft) => {
    expect(newNumbers(master, draft)).toEqual([]);
  });

  it("still flags a real new number next to one", () => {
    expect(newNumbers("Grew B2B revenue.", "Grew B2B revenue 40%.")).toEqual(["40%"]);
  });
});

describe("todayLine (#1662)", () => {
  it("gives the drafting prompts the month, so a role that runs to present is counted to today", () => {
    expect(todayLine(new Date("2026-11-29T15:00:00Z"))).toContain("Today is November 2026.");
    const inp = { name: "Dana", email: "d@example.com", brief: "", resume: "Senior Accountant, March 2021 to present", links: [], posting: { title: "Accounting Manager", company: "Acme", text: "Own the close." } } as unknown as DraftInputs;
    expect(resumePrompt(inp).startsWith("Today is ")).toBe(true);
    expect(answersPrompt(inp, [{ index: 0, kind: "cover_letter", prompt: "Cover letter", required: false }]).startsWith("Today is ")).toBe(true);
  });
});

describe("the resume keeps the field the person worked in (#1662)", () => {
  it("says so in the system prompt, for the headline and the summary too", () => {
    expect(RESUME_SYSTEM).toContain("Keep the field and specialty each line states");
    expect(RESUME_SYSTEM).toContain("This holds for the headline and the summary too.");
  });
});

describe("the resume never swaps a fact for a keyword (#1662)", () => {
  it("says so in the system prompt, with the tag-on-the-end case", () => {
    expect(RESUME_SYSTEM).toContain("Never swap what a line says the person did for a posting keyword");
    expect(RESUME_SYSTEM).toContain("A keyword never goes on the end of a line as a tag");
  });
});

describe("ANSWERS_SYSTEM cover letter (#1662)", () => {
  it("writes the letter instead of leaving it empty to ask about relocation", () => {
    // Seen on staging: an on-site posting in another state gave an empty letter with only a relocation question,
    // and switching strategy asked again after the person had answered in the revise box.
    expect(ANSWERS_SYSTEM).toContain("never leave the letter empty to ask about them");
  });
});
