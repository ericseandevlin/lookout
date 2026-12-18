import { describe, expect, it } from "vitest";
import type { PersonalStory } from "@/lib/db/schema";
import { fittingStory, isStrategy, letterButtons, suggestStrategy, WRITING_MS, type LetterSet } from "./letterStrategy";
import { answersPrompt, type DraftInputs } from "./draft";

const story = (theme: PersonalStory["theme"], text = "My mother's care team changed how I think about software."): PersonalStory => ({ id: "s1", theme, story: text, updatedAt: "2026-11-01" });

describe("cover letter strategies (#738)", () => {
  it("suggests why-this-team when a story's theme runs through the posting", () => {
    const posting = { title: "Product Designer", text: "We build tools for patients and their care teams. Clinical staff rely on us." };
    expect(fittingStory([story("health")], posting.text)?.id).toBe("s1");
    expect(suggestStrategy(posting, [story("health")]).strategy).toBe("why");
  });

  it("needs two theme hits, not one passing mention", () => {
    expect(fittingStory([story("health")], "We offer health insurance.")).toBeNull();
  });

  it("does not count benefits or tech phrases as a theme (#856)", () => {
    const benefits = "Medical, dental and vision insurance. A health savings account and a wellness stipend. Health and wellness perks.";
    expect(fittingStory([story("health")], benefits)).toBeNull();
    expect(suggestStrategy({ title: "Designer", text: benefits }, [story("health")]).strategy).toBe("match");
    expect(fittingStory([story("education")], "Machine learning and deep learning models. A learning and development budget.")).toBeNull();
    expect(fittingStory([story("entertainment")], "Run our social media. Grow social media reach.")).toBeNull();
    expect(fittingStory([story("family")], "Paid family leave and parental leave. A family-friendly culture.")).toBeNull();
    expect(fittingStory([story("finance")], "We invest in our people and invest in your growth.")).toBeNull();
    expect(fittingStory([story("health")], "We care about craft. We truly care about users.")).toBeNull();
  });

  it("still counts the theme when the company works in it, benefits aside (#856)", () => {
    const text = "We build tools for patients and clinical teams. Plus medical and dental insurance.";
    expect(fittingStory([story("health")], text)?.id).toBe("s1");
    expect(fittingStory([story("education")], "We help students and teachers. Machine learning powers it.")?.id).toBe("s1");
  });

  it("counts 'health care' and 'medical care' as the company's work, not a benefit (#1985)", () => {
    expect(fittingStory([story("health")], "We are a health care company. Our app helps patients book visits.")?.id).toBe("s1");
    expect(fittingStory([story("health")], "We deliver medical care at home to patients.")?.id).toBe("s1");
    expect(fittingStory([story("health")], "Health care benefits and health care coverage. Dental care and vision care.")).toBeNull();
  });

  it("does not count perks that name a theme (#2394)", () => {
    expect(fittingStory([story("health")], "Comprehensive health, dental, and vision coverage. Mental health support.")).toBeNull();
    expect(fittingStory([story("health")], "100% employer-paid health care. Free mental health days.")).toBeNull();
    expect(fittingStory([story("family")], "Generous parental leave. Family health coverage. Fertility and family-forming benefits.")).toBeNull();
    expect(fittingStory([story("education")], "Learning stipend. Tuition reimbursement for continued education. Education assistance program.")).toBeNull();
    expect(fittingStory([story("finance")], "Competitive pay and 401(k) match. Financial wellness program. Equity and financial planning support.")).toBeNull();
    expect(fittingStory([story("entertainment")], "Monthly streaming stipend and gaming nights. A game night every Friday.")).toBeNull();
  });

  it("still fits a company that works in the theme beside those perks (#2394)", () => {
    expect(fittingStory([story("health")], "We run mental health clinics for teen patients. Plus health, dental, and vision coverage.")?.id).toBe("s1");
    expect(fittingStory([story("education")], "An online school for adult learners. Tuition reimbursement for continued education.")?.id).toBe("s1");
    expect(fittingStory([story("finance")], "Payments and investing for everyone. Financial wellness program.")?.id).toBe("s1");
    expect(fittingStory([story("family")], "We help parents and families find childcare. Family health coverage.")?.id).toBe("s1");
  });

  it("does not count the equal opportunity notice as an accessibility company (#2420)", () => {
    const eeo =
      "Senior Backend Engineer. Build payment APIs in Go and Postgres.\nAcme is an equal opportunity employer. We do not discriminate on the basis of race, religion, sex, national origin, disability, or veteran status. We are committed to an inclusive workplace.";
    expect(fittingStory([story("accessibility")], eeo)).toBeNull();
    expect(suggestStrategy({ title: "Backend Engineer", text: eeo }, [story("accessibility")]).strategy).toBe("match");
    expect(
      fittingStory(
        [story("accessibility")],
        "Applicants with disabilities may request a reasonable accommodation. Acme provides equal employment opportunities without regard to disability. We foster an inclusive culture.",
      ),
    ).toBeNull();
  });

  it("still fits an accessibility company beside its equal opportunity notice (#2420)", () => {
    const text = "We build assistive tech for people with disabilities. Accessibility is our product. Acme is an equal opportunity employer and does not discriminate on the basis of disability.";
    expect(fittingStory([story("accessibility")], text)?.id).toBe("s1");
  });

  it("counts healthcare and hospitals as health words (#942)", () => {
    expect(fittingStory([story("health")], "We build software for hospitals. Our healthcare platform runs in 40 states.")?.id).toBe("s1");
    expect(fittingStory([story("health")], "Healthcare benefits and healthcare insurance. Healthcare, dental and vision.")).toBeNull();
  });

  it("suggests lead-with-proof for senior roles and match-the-asks otherwise", () => {
    expect(suggestStrategy({ title: "Senior Design Engineer", text: "Build things." }, []).strategy).toBe("proof");
    expect(suggestStrategy({ title: "Director, UX Engineering", text: "Build things." }, []).strategy).toBe("proof");
    expect(suggestStrategy({ title: "Design Engineer", text: "Build things." }, []).strategy).toBe("match");
  });

  it("reads 'Staff' as senior only on the engineering, design and research ladders (#2421)", () => {
    for (const title of ["Staff Engineer", "Staff Software Engineer", "Staff Product Designer", "Staff Data Scientist", "Staff Product Manager"])
      expect(suggestStrategy({ title, text: "Build things." }, []).strategy).toBe("proof");
    for (const title of ["Staff Accountant", "Staff Nurse, Med/Surg", "Staff Writer", "Staff Pharmacist"])
      expect(suggestStrategy({ title, text: "Do the work." }, []).strategy).toBe("match");
  });

  it("checks strategy names", () => {
    expect(isStrategy("proof")).toBe(true);
    expect(isStrategy("bold")).toBe(false);
  });

  it("puts the chosen strategy's rule in the prompt only when a cover letter is drafted", () => {
    const inp: DraftInputs = { name: "A", email: "a@x.co", linkedinUrl: null, links: [], brief: "", resume: "", posting: { company: "Co", title: "Designer", text: "" }, letterStrategy: "why" };
    expect(answersPrompt(inp, [{ index: 0, kind: "cover_letter", prompt: "Cover letter", required: false }])).toContain("Cover letter strategy: why this team.");
    expect(answersPrompt(inp, [{ index: 0, kind: "answer", prompt: "Why us?", required: false }])).not.toContain("Cover letter strategy");
  });
});

describe("tech words are not a story's theme (#1496)", () => {
  it("does not read familiarity, investigate, streaming data or media queries as a theme", () => {
    expect(fittingStory([story("family")], "Senior Frontend Engineer. Familiarity with design systems. Familiarity with GraphQL is a plus. Familiar with React.")).toBeNull();
    expect(fittingStory([story("finance")], "You will investigate production incidents and lead investigations into outages.")).toBeNull();
    expect(fittingStory([story("entertainment")], "CSS media queries. Streaming data pipelines (Kafka streaming) and streaming APIs.")).toBeNull();
  });

  it("still fits a company that works in the theme", () => {
    expect(fittingStory([story("family")], "We help families find childcare. Parents and families use our app every day.")?.id).toBe("s1");
    expect(fittingStory([story("finance")], "An investment platform for everyday investors. Investing made simple.")?.id).toBe("s1");
    expect(fittingStory([story("entertainment")], "A music streaming service. Music and games for millions.")?.id).toBe("s1");
  });
});

describe("system health, customer care, parent company and game-changing are not a theme (#1998)", () => {
  it("does not read them as the company's work", () => {
    expect(fittingStory([story("health")], "You will own platform health and monitoring, and keep system health dashboards green.")).toBeNull();
    expect(fittingStory([story("health")], "Improve code health and service health checks. Track account health and brand health.")).toBeNull();
    expect(fittingStory([story("health")], "Partner with our Customer Care team. Customer care is the heart of what we do.")).toBeNull();
    expect(fittingStory([story("health")], "Watch customer health scores. Run health-checks on every deploy.")).toBeNull();
    expect(fittingStory([story("family")], "Acme is a subsidiary of our parent company Globex. The parent company is public.")).toBeNull();
    expect(fittingStory([story("family")], "Pass props from the parent component. Each parent node holds its children.")).toBeNull();
    expect(fittingStory([story("entertainment")], "A game-changing fintech with a clear game plan. Bring your A game.")).toBeNull();
  });

  it("still fits a company that works in the theme", () => {
    expect(fittingStory([story("health")], "We work in public health. Our mental health app helps patients.")?.id).toBe("s1");
    expect(fittingStory([story("family")], "An app for parents. Parents plan their children's week with it.")?.id).toBe("s1");
    expect(fittingStory([story("entertainment")], "We make a game for kids. Our games reach millions.")?.id).toBe("s1");
  });
});

describe("strategy buttons (#1484)", () => {
  const draft = { content: "Dear team.", note: "", sources: [], question: null, author: "ai" as const };
  const now = Date.parse("2026-11-21T12:00:00Z");
  const set = (writing?: string): LetterSet => ({ current: "proof", gen: "g1", drafts: { proof: draft }, writing });

  it("shows the current pick and which strategies are stored", () => {
    expect(letterButtons({ ...set(), drafts: { proof: draft, why: draft } }, null, now)).toEqual({ strategy: "proof", ready: ["proof", "why"], writing: false });
  });

  it("is writing until the background work finishes or runs too long", () => {
    expect(letterButtons(set(new Date(now - 1000).toISOString()), null, now).writing).toBe(true);
    expect(letterButtons(set(new Date(now - WRITING_MS - 1).toISOString()), null, now).writing).toBe(false);
  });

  it("falls back to the application's strategy on letters from before #1484", () => {
    expect(letterButtons(undefined, "match", now)).toEqual({ strategy: "match", ready: [], writing: false });
  });
});
