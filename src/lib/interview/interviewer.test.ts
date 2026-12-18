import { describe, expect, it } from "vitest";
import { closedTopics, INTERVIEW_SYSTEM, interviewPrompt, nameFinds, namesTopic, noDashes, plainQuestion, shortWhy, STORY_RULES, trueFindCount, dropApplyingClaim } from "./interviewer";
import { asksToStop, isBareNo, isBareYes, isQuestionBack } from "./rules";

describe("shortWhy (#1449)", () => {
  it.each([
    ["4 of your top 5 finds ask for B2B SaaS or enterprise product experience, and nothing in your resume clearly shows it.", "4 of your top 5 finds ask for B2B SaaS or enterprise product experience."],
    ["4 of your top 5 finds ask for B2B SaaS, and nothing in your resume shows it.", "4 of your top 5 finds ask for B2B SaaS."],
    ["3 of your top 5 finds ask for F&B experience, but your resume doesn't show it.", "3 of your top 5 finds ask for F&B experience."],
    ["3 of your top 5 finds ask for F&B experience and your resume doesn't mention it", "3 of your top 5 finds ask for F&B experience."],
    ["2 of your top 5 finds ask for event sales leadership; your resume is silent on it.", "2 of your top 5 finds ask for event sales leadership."],
    ["It's asked by 3 of your top 5 finds. Nothing in your resume backs it.", "It's asked by 3 of your top 5 finds."],
    ["The Director of Events role leads a team of 12, and your resume only shows a team of 9 with no detail on your hiring.", "The Director of Events role leads a team of 12."],
  ])("cuts the resume tail: %s", (input, want) => {
    expect(shortWhy(input)).toBe(want);
  });

  it.each([
    "2 of your top 5 finds ask for event sales leadership.",
    "One of the five setup questions. Every search starts from your answer.",
    "Your resume shows hotel events, and 3 of your top 5 finds ask for weddings.",
    "3 of your top 5 finds ask for budgets, scheduling, and vendor contracts.",
  ])("keeps a reason with no resume tail: %s", (input) => {
    expect(shortWhy(input)).toBe(input);
  });

  it("cuts prompt text a model ran on into", () => {
    const leaked = 'Head of Private Events at The Linden Museum asks for galas and member events at a cultural venue. Bad: "4 of your top 5 finds ask for B2B SaaS or enterprise product experience. " Good: "4 of your top 5 finds ask for B2B SaaS. " - topic: two to five plain words naming';
    expect(shortWhy(leaked)).toBe("Head of Private Events at The Linden Museum asks for galas and member events at a cultural venue.");
    expect(shortWhy("2 of your top 5 finds ask for it - topic: event sales")).toBe("2 of your top 5 finds ask for it");
  });

  it("keeps a name with a dot in one piece (#1662)", () => {
    expect(shortWhy("4 of your top 5 finds ask for a first-level reviewer, such as Customer.io and Hatch.")).toBe("4 of your top 5 finds ask for a first-level reviewer, such as Customer.io and Hatch.");
    expect(shortWhy("Customer.io Americas and Customer.io both ask for a close owner. Node.js is named too.")).toBe("Customer.io Americas and Customer.io both ask for a close owner. Node.js is named too.");
    expect(plainQuestion("Tell me about the close at Customer.io. What did you own?")).toBe("Tell me about the close at Customer.io. What did you own?");
  });

  it("never returns an empty reason", () => {
    expect(shortWhy("Nothing in your resume shows it.")).toBe("Nothing in your resume shows it.");
    expect(shortWhy("")).toBe("");
  });

  it("the prompt asks for the evidence only, with a bad and a good example", () => {
    expect(INTERVIEW_SYSTEM).toContain("Never say what the resume or profile lacks");
    // A fact keeps where it happened, so a draft puts it under the right job (#1662).
    expect(INTERVIEW_SYSTEM).toContain('"At Buckeye Fluid Systems, ran the pilot on one line"');
    expect(INTERVIEW_SYSTEM).toContain("naming it is not confidential");
    expect(INTERVIEW_SYSTEM).toMatch(/Bad: ".*nothing in your resume clearly shows it\."/);
    expect(INTERVIEW_SYSTEM).toContain('Good: "4 of your top 5 finds ask for B2B SaaS or enterprise product experience."');
  });
});

describe("old Doesn't apply rows (#1449)", () => {
  it("still close a topic after Skip and Doesn't apply were merged", () => {
    const past = [
      { topic: "Event CRM", outcome: "not_applicable" },
      { topic: "budgets", outcome: "skipped" },
      { topic: "catering", outcome: "answered" },
    ];
    expect([...closedTopics(past)].sort()).toEqual(["budgets", "event crm"]);
    const p = interviewPrompt({ profile: "", resume: "", finds: [], facts: [], past, followUpsLeft: 0 });
    expect(p).toContain("Never ask again: budgets; Event CRM");
  });
});

describe("the question only (#1449)", () => {
  it.each([
    ["4 of your top 5 finds are B2B SaaS companies, and your resume shows fashion, media and agency work. Have you worked on B2B or enterprise SaaS products?", "Have you worked on B2B or enterprise SaaS products?"],
    ["Your top find at Harbor Hall has a team of 12, larger than your current 9. How many people have you hired and managed at once, and did you lead that team yourself?", "How many people have you hired and managed at once, and did you lead that team yourself?"],
    ["Have you run F&B for events? If so, how big?", "Have you run F&B for events? If so, how big?"],
    ["Have you worked on B2B SaaS products?", "Have you worked on B2B SaaS products?"],
    ["Tell me about your biggest event.", "Tell me about your biggest event."],
    ["Your top finds all want someone who prototypes with AI and ships real product. Walk me through a time you used AI to take an idea to something shipped.", "Walk me through a time you used AI to take an idea to something shipped."],
    ["Think of your biggest event. Walk me through it.", "Think of your biggest event. Walk me through it."],
  ])("cuts the evidence in front: %s", (input, want) => {
    expect(plainQuestion(input)).toBe(want);
  });

  it("the prompt asks for a plain question with a bad and a good example, and answers a question back", () => {
    expect(INTERVIEW_SYSTEM).toContain('Good: "Tell me about B2B or enterprise software you\'ve worked on');
    expect(INTERVIEW_SYSTEM).toContain('Bad: "Have you managed managers?"');
    expect(INTERVIEW_SYSTEM).toMatch(/Bad: "4 of your top 5 finds are B2B SaaS companies/);
    expect(INTERVIEW_SYSTEM).toContain("why do you ask?");
  });

  it("knows a question back from an answer", () => {
    for (const a of ["Why do you ask?", "what do you mean?", "How is that relevant?", "Sorry, which part?"]) expect(isQuestionBack(a)).toBe(true);
    // A lead-in before the question (#1662).
    for (const a of ["Quick question first: does CFS say if the role is hybrid?", "Hang on. Is this for the CFS role?", "Quick question first: do any of these finds say whether the regional role is in the Twin Cities?", "Wait, have you seen the posting?"]) expect(isQuestionBack(a), a).toBe(true);
    expect(isQuestionBack("ok I think that is enough for today, can we stop here?")).toBe(false);
    // A lead-in clause and a second question (walkthrough 11-29, #1662).
    expect(isQuestionBack("Before I answer, why does that matter for an Accounting Manager role? Will this go on my resume?")).toBe(true);
    expect(isQuestionBack("I managed 4 people, is that enough?")).toBe(false);
    for (const a of ["Yes, I ran F&B for 3 venues.", "I led it. Why? Because nobody else would.", "", "No"]) expect(isQuestionBack(a)).toBe(false);
  });
});

describe("a question is never cut in the middle (#1662)", () => {
  it("keeps a decimal number whole", () => {
    const q = "How did you get central line infections down from 1.9 to 0.6?";
    expect(plainQuestion(q)).toBe(q);
    expect(plainQuestion(`Your top finds ask for quality monitoring. ${q}`)).toBe(q);
    expect(shortWhy("Asked by 3 finds with a 2.5 year minimum.")).toBe("Asked by 3 finds with a 2.5 year minimum.");
  });

  it("keeps the statement a question leans on, and still cuts the evidence", () => {
    const q = "You said you are working toward a certification. Which one, and how far along are you?";
    expect(plainQuestion(q)).toBe(q);
    expect(plainQuestion(`3 of your top finds ask for it. ${q}`)).toBe(q);
  });
});

describe("no dashes in what Lookout writes (#1531)", () => {
  it("turns em and en dashes into commas in reasons and questions", () => {
    expect(noDashes("3 of your top 5 finds ask for it — twice")).toBe("3 of your top 5 finds ask for it, twice");
    expect(shortWhy("Asked by 3 finds – all senior.")).toBe("Asked by 3 finds, all senior.");
    expect(plainQuestion("Quick one—have you led a team?")).toBe("Quick one, have you led a team?");
  });
});

describe("a bare yes or no (#1485)", () => {
  it("knows a yes with no story", () => {
    for (const a of ["yes", "Yes.", "yeah", "Yep!", "I have", "Yes, I have.", "definitely"]) expect(isBareYes(a)).toBe(true);
    for (const a of ["Yes, at Acme I led 3 managers.", "yes but only once in 2019", "no"]) expect(isBareYes(a)).toBe(false);
  });
  it("knows a no", () => {
    for (const a of ["no", "No.", "nope", "Not really", "I haven't", "never"]) expect(isBareNo(a)).toBe(true);
    for (const a of ["No, but I did something close at Acme.", "yes", "not as the lead, I was on the team"]) expect(isBareNo(a)).toBe(false);
  });
  it("asks for stories, in both interviews", () => {
    expect(STORY_RULES).toContain("Ask for a story, not a yes or no");
    expect(INTERVIEW_SYSTEM).toContain(STORY_RULES);
  });
});

describe("the recruiter's stance (#1485)", () => {
  it("coaches from the resume, one open question at a time, never a bare yes or no", async () => {
    const { INTERVIEW_SYSTEM, isYesNoQuestion } = await import("./interviewer");
    expect(INTERVIEW_SYSTEM).toContain("seasoned executive recruiter");
    // A result with numbers and no names is shareable: too careful a lock keeps it out of drafts (#1531).
    expect(INTERVIEW_SYSTEM).toContain("A result with numbers and no names is not confidential");
    // An unnamed client and a public permit are not confidential: both facts of a plant-permit story were locked (2026-12-11).
    expect(INTERVIEW_SYSTEM).toContain("A client described without its name");
    expect(INTERVIEW_SYSTEM).toContain("public permits, regulators and agencies");
    // An unnamed customer's savings and the committee it was shown to were locked as confidential (walkthrough 12-17, #2349).
    expect(INTERVIEW_SYSTEM).toContain("A deal or a customer's savings with no customer named is a result too");
    // Asked who sees the answers, it said "the summary you write for them" and "interview prep" (2026-12-10, 12-11).
    expect(INTERVIEW_SYSTEM).toContain("No employer sees anything unless they send an application");
    expect(INTERVIEW_SYSTEM).toContain("writes no interview prep");
    // It opened "Only from Lookout: each answer is saved..." when the rule said "answer only from this" (2026-12-16, #2349).
    expect(INTERVIEW_SYSTEM).not.toContain("answer only from this");
    expect(INTERVIEW_SYSTEM).toContain("answer their question first");
    expect(INTERVIEW_SYSTEM).toContain('Never make the whole question "Have you done X?"');
    expect(isYesNoQuestion("Have you led production for large events?")).toBe(true);
    expect(isYesNoQuestion("Did you manage the budget?")).toBe(true);
    expect(isYesNoQuestion("Have you led production for large events? Tell me where, and your part.")).toBe(false);
    expect(isYesNoQuestion("Tell me about a time you led other managers.")).toBe(false);
  });
});


describe("asksToStop (#1662)", () => {
  it("reads a request to end the interview", () => {
    for (const a of ["ok I think that is enough for today, can we stop here?", "Can we stop?", "let's pause", "That's it for now", "I need to wrap up", "Let's call it a day", "pick this up later", "Can we pick this up another day?", "Let's come back to it next time", "can we finish this tomorrow?"]) expect(asksToStop(a), a).toBe(true);
  });
  it("leaves answers about work alone", () => {
    for (const a of ["I stopped the bleeding on a $2M project.", "We had to end the contract early.", "Done for the quarter: closed the books in 5 days.", "We had to finish it in another week.", "I continue to lead the close.", "", "x ".repeat(100) + "can we stop?"]) expect(asksToStop(a), a).toBe(false);
  });
});

describe("nameFinds (#1662)", () => {
  const finds = [{ title: "Assistant Controller", company: "CFS" }, { title: "Accounting Manager", company: "Natural Grocers" }];
  it("names a find the model cited by its list number", () => {
    expect(nameFinds("Top find 1 lists standard costing as preferred.", finds)).toBe("Assistant Controller at CFS lists standard costing as preferred.");
    expect(nameFinds("Asked by find #2 and top find 1.", finds)).toBe("Asked by Accounting Manager at Natural Grocers and Assistant Controller at CFS.");
  });
  it("leaves other text and unknown numbers alone", () => {
    expect(nameFinds("3 of your top finds ask for it.", finds)).toBe("3 of your top finds ask for it.");
    expect(nameFinds("Top find 7 asks for it.", finds)).toBe("Top find 7 asks for it.");
  });
});

describe("trueFindCount (#1662)", () => {
  it("rewrites a count above the finds on the board", () => {
    expect(trueFindCount("Regulatory compliance is a priority keyword, and 4 of your top finds ask for controls and audit work.", 2)).toBe(
      "Regulatory compliance is a priority keyword, and your top finds ask for controls and audit work.",
    );
    expect(trueFindCount("4 of your top 5 finds ask for B2B SaaS.", 3)).toBe("Your top finds ask for B2B SaaS.");
  });
  it("keeps a true count", () => {
    expect(trueFindCount("1 of your top 2 finds lists that.", 2)).toBe("1 of your top 2 finds lists that.");
    expect(trueFindCount("3 of your top 5 finds ask for it.", 5)).toBe("3 of your top 5 finds ask for it.");
  });
  it("drops a count-based reason with one find or none", () => {
    expect(trueFindCount("2 of your top finds ask for it.", 1)).toBe("");
  });
});

describe("namesTopic", () => {
  it("passes a question that names its topic, singular or plural", () => {
    expect(namesTopic("Tell me about a design-tool plugin you built.", "design-tool plugins")).toBe(true);
    expect(namesTopic("Where have you used AI to prototype?", "AI-assisted prototyping")).toBe(true);
  });
  it("fails a question that leans on 'it'", () => {
    expect(namesTopic("What did it do, who used it, and what changed for them?", "design-tool plugins")).toBe(false);
    expect(namesTopic("What did you build or change yourself, and what came of it?", "AI-assisted prototyping")).toBe(false);
  });
});

describe("a question back gets an answer to what was asked (walkthrough 12-04, #1662)", () => {
  it("the prompt says to answer their question, and gives the reason only when they ask why", () => {
    expect(INTERVIEW_SYSTEM).toContain("Answer their actual question; give the reason you asked only when they ask why.");
    expect(INTERVIEW_SYSTEM).toContain("It varies");
  });
  it("the why speaks to the person, not about them", () => {
    expect(INTERVIEW_SYSTEM).toContain('never "the role they want"');
  });
  it("a question back is never called an answer or rated (walkthrough 12-08)", () => {
    expect(INTERVIEW_SYSTEM).toContain("never call their question an answer, and never rate it");
  });
  it("the turn prompt passes the reason as an answer to why only", () => {
    const q = "Do districts usually want instructional coaches to keep teaching part time, or is it full time coaching?";
    expect(isQuestionBack(q)).toBe(true);
    const p = interviewPrompt({ profile: "", resume: "", finds: [], facts: [], past: [], followUpsLeft: 1, askedBack: true, askedWhy: "Coaching roles center on adult learning", thread: [{ question: "Tell me about a PD you ran.", answer: q }] });
    expect(p).toContain("start with the answer to what they asked, in one short sentence (if they ask why, the reason Lookout asked: Coaching roles center on adult learning)");
  });
});

describe("why for a keyword question (#1662)", () => {
  it("names the job, never our own word \"priority keyword\"", () => {
    expect(INTERVIEW_SYSTEM).toContain(`why is "The job you're applying to asks for <keyword>."`);
    expect(INTERVIEW_SYSTEM).toContain('Never write "priority keyword"');
  });
});

describe("dropApplyingClaim (#1662)", () => {
  it("drops the applying line when there is no application, and keeps the rest", () => {
    expect(dropApplyingClaim("The job you're applying to asks for leading 8 or more engineers.")).toBe("");
    expect(dropApplyingClaim("The job you’re applying to asks for owning project budgets. Senior Project Engineer at ms consultants lists water treatment design.")).toBe(
      "Senior Project Engineer at ms consultants lists water treatment design.",
    );
    expect(dropApplyingClaim("Senior Engineer at Acme asks for Revit.")).toBe("Senior Engineer at Acme asks for Revit.");
  });
});
