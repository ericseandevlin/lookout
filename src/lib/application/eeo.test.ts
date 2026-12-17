import { describe, expect, it } from "vitest";
import { classify, DECLINE, type EeoProfile, emptyEeo, matchOption, resolve } from "./eeo";
import { answerKey } from "./saved";

// Real option lists from Greenhouse boards (Attentive, CLEAR, Understood), 2026-10-17.
const attentiveGender = ["Female", "Male", "Nonbinary", "Decline to self-identify"];
const clearGender = ["Man", "Non-binary", "Woman", "I prefer to self-describe", "I don't wish to answer"];
const eeocGender = ["Decline To Self Identify", "Female", "Male"];
const clearVeteran = ["Yes, I am a veteran or active member", "No, I am not a veteran or active member", "I prefer to self-describe", "I don't wish to answer"];
const eeocVeteran = ["I don't wish to answer", "I identify as one or more of the classifications of protected veteran", "I am not a protected veteran"];
// Workday race list (alphabetical, "Not Hispanic" on each race) and the federal CC-305 disability form (#662).
const workdayRace = [
  "American Indian or Alaska Native (Not Hispanic or Latino) (United States of America)",
  "Asian (Not Hispanic or Latino) (United States of America)",
  "Black or African American (Not Hispanic or Latino) (United States of America)",
  "Hispanic or Latino (United States of America)",
  "White (Not Hispanic or Latino) (United States of America)",
  "I do not wish to answer. (United States of America)",
];
const cc305 = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];
const clearRace = ["Black or of African descent", "East Asian", "Hispanic, Latinx or of Spanish Origin", "White", "I don't wish to answer"];

describe("classify", () => {
  it("reads the category from the form's wording", () => {
    expect(classify("How would you describe your gender identity? (mark all that apply)")).toBe("gender");
    expect(classify("Do you identify as transgender?")).toBe("transgender");
    // Transgender as an example in a gender question is the gender question (#929).
    expect(classify("Gender identity (e.g. woman, man, non-binary, transgender)")).toBe("gender");
    expect(classify("What is your gender, such as woman, man, transgender or non-binary?")).toBe("gender");
    expect(classify("Do you identify as transgender? (optional)")).toBe("transgender");
    expect(classify("VeteranStatus")).toBe("veteran");
    expect(classify("Are you a veteran or active member of the United States Armed Forces?")).toBe("veteran");
    expect(classify("How would you describe your racial/ethnic background?")).toBe("race");
    expect(classify("Do you have a disability or chronic condition?")).toBe("disability");
    expect(classify("Why do you want this job?")).toBeNull();
  });

  it("asks the person a question about transgender or non-binary, never fills the transgender answer (#2552)", () => {
    expect(classify("Do you identify as transgender or non-binary?")).toBeNull();
    expect(classify("Do you identify as transgender, non-binary, or gender non-conforming?")).toBeNull();
    expect(classify("Do you identify as transgender or nonbinary?")).toBeNull();
    expect(classify("Do you identify as transgender or genderqueer?")).toBeNull();
    const profile = { answers: { gender: "Non-binary", transgender: "No" }, exact: {} };
    expect(resolve(profile, "Do you identify as transgender or non-binary?", ["Yes", "No", "Prefer not to say"])).toBeNull();
    // Transgender alone, or with non-binary only as an example, is still the transgender question.
    expect(classify("Do you identify as transgender?")).toBe("transgender");
    expect(classify("Do you identify as transgender? (including non-binary people who use that term)")).toBe("transgender");
  });

  it("reads a bare Sex question as gender, and Sexual orientation as orientation (#816)", () => {
    expect(classify("Sex")).toBe("gender");
    expect(classify("Sex *")).toBe("gender");
    expect(classify("Sexual Orientation")).toBe("orientation");
  });

  it("fills a Sex question whose options are the letters M and F (#2621)", () => {
    const woman = { answers: { gender: "Woman" }, exact: {} };
    const man = { answers: { gender: "Man" }, exact: {} };
    expect(resolve(woman, "Sex", ["M", "F", "X"])).toBe("F");
    expect(resolve(man, "Sex", ["M", "F", "X"])).toBe("M");
    expect(resolve(woman, "Gender", ["M.", "F.", "Decline to answer"])).toBe("F.");
    // Only the whole option: a longer option that starts with the letter is not it.
    expect(matchOption("Man", ["Mixed", "Female"])).toBeNull();
    expect(matchOption("Woman", ["Female", "F"])).toBe("Female");
    // Non-binary on a two-letter list still has no answer.
    expect(resolve({ answers: { gender: "Non-binary" }, exact: {} }, "Sex", ["M", "F"])).toBeNull();
  });

  it("reads a Sex question worded as a sentence as gender, not a sex offense question (#1275)", () => {
    expect(classify("What is your sex?")).toBe("gender");
    expect(classify("Please select your legal sex")).toBe("gender");
    expect(classify("Your sex")).toBe("gender");
    expect(classify("Have you ever been convicted of a sex offense?")).toBeNull();
    expect(classify("Is your sex offender registration current?")).toBeNull();
  });

  it("asks, never fills from gender, a question about sex at birth (#1681)", () => {
    expect(classify("Sex assigned at birth")).toBeNull();
    expect(classify("Sex at birth *")).toBeNull();
    expect(classify("Birth sex")).toBeNull();
    expect(classify("Biological sex")).toBeNull();
    expect(classify("What sex were you assigned at birth?")).toBeNull();
    expect(classify("Is your gender identity the same as the sex you were assigned at birth?")).toBeNull();
    const profile = { answers: { gender: "Woman", transgender: "Yes" }, exact: {} };
    expect(resolve(profile, "Sex assigned at birth", ["Female", "Male", "Intersex", "Prefer not to say"])).toBeNull();
    expect(resolve(profile, "Gender", ["Female", "Male", "Prefer not to say"])).toBe("Female");
    // The gender question itself still reads as gender.
    expect(classify("Gender identity")).toBe("gender");
    expect(classify("Sex *")).toBe("gender");
  });

  it("leaves a pronouns question unclassified, so it never gets the gender answer (#1450)", () => {
    expect(classify("Gender pronouns")).toBeNull();
    expect(classify("What gender pronouns do you use?")).toBeNull();
    expect(classify("Pronouns")).toBeNull();
    expect(classify("Preferred pronoun")).toBeNull();
    expect(classify("Gender (pronouns optional)")).toBe("gender");
    expect(classify("What is your gender?")).toBe("gender");
  });

  it("leaves an LGBTQ+ question and a military-spouse question unclassified (#909)", () => {
    expect(classify("Do you identify as LGBTQ+ (lesbian, gay, bisexual, transgender, queer or another identity)?")).toBeNull();
    expect(classify("Do you identify as a member of the LGBTQIA+ community?")).toBeNull();
    expect(classify("Are you a military spouse?")).toBeNull();
    expect(classify("Are you the spouse or dependent of an active duty military member?")).toBeNull();
    expect(classify("Do you identify as transgender?")).toBe("transgender");
    expect(classify("What is your sexual orientation? (e.g. gay, lesbian, bisexual)")).toBe("orientation");
    expect(classify("Protected veteran status")).toBe("veteran");
  });

  it("reads a sexuality or sexual identity question as orientation (#2321)", () => {
    expect(classify("Which of the following best describes your sexuality?")).toBe("orientation");
    expect(classify("Sexuality")).toBe("orientation");
    expect(classify("Sexual identity")).toBe("orientation");
    expect(classify("How would you describe your sexuality? (e.g. straight, gay, bisexual)")).toBe("orientation");
    expect(resolve({ answers: { orientation: "Heterosexual or straight" }, exact: {} }, "Which of the following best describes your sexuality?", ["Heterosexual", "Gay", "Bisexual", "Prefer not to say"])).toBe("Heterosexual");
    // The combined LGBTQ+ question still goes to the person (#909).
    expect(classify("Do you identify as LGBTQ+?")).toBeNull();
  });
});

describe("classify: questions that only sound like EEO (#1512)", () => {
  it("leaves accommodation, discharge and active-duty questions unclassified", () => {
    expect(classify("Do you require a reasonable accommodation for a disability to complete the application process?")).toBeNull();
    expect(classify("Will you need any accommodations due to a disability during the interview?")).toBeNull();
    expect(classify("Have you ever been discharged from the military under other than honorable conditions?")).toBeNull();
    expect(classify("Are you currently serving on active duty in the U.S. Armed Forces?")).toBeNull();
    expect(classify("Are you currently a member of the military or a reservist?")).toBeNull();
    expect(classify("Sex offender registry: have you ever been convicted?")).toBeNull();
    expect(classify("Are you currently enlisted?")).toBeNull();
    expect(classify("Are you currently in the reserves?")).toBeNull();
  });

  it("leaves a question about someone else unclassified (#1746)", () => {
    expect(classify("Is anyone in your family a veteran?")).toBeNull();
    expect(classify("Is a member of your family a veteran?")).toBeNull();
    expect(classify("Is your partner a veteran?")).toBeNull();
    expect(classify("Is your parent or guardian a veteran?")).toBeNull();
    expect(classify("Are you the parent of a veteran?")).toBeNull();
    expect(classify("Are you a family member of someone with a disability?")).toBeNull();
    expect(classify("Are you a caregiver for a person with a disability?")).toBeNull();
    // The person's own status still reads.
    expect(classify("Are you a person with a disability?")).toBe("disability");
    expect(classify("Do you identify as an individual with a disability?")).toBe("disability");
    expect(classify("Are you a protected veteran?")).toBe("veteran");
    expect(classify("Do you have a disability? Your answer is not shared with anyone who decides on your application.")).toBe("disability");
  });

  it("reads 'currently' outside service as the question it is (#1683)", () => {
    expect(classify("Do you currently have a disability?")).toBe("disability");
    expect(classify("Do you have a disability (currently or in the past)?")).toBe("disability");
    expect(classify("How do you currently identify your gender?")).toBe("gender");
    expect(classify("Are you currently a protected veteran?")).toBe("veteran");
  });

  it("still reads the real questions", () => {
    expect(classify("Disability status. If you need an accommodation, contact us.")).toBe("disability");
    expect(classify("Are you a veteran or active member of the United States Armed Forces?")).toBe("veteran");
    expect(classify("Have you served in the U.S. military?")).toBe("veteran");
    expect(classify("Sex")).toBe("gender");
  });

  it("never answers them from the profile", () => {
    const profile = { answers: { disability: "Yes", veteran: "Veteran" }, exact: {} };
    expect(resolve(profile, "Do you require a reasonable accommodation for a disability?", ["Yes", "No"])).toBeNull();
    expect(resolve(profile, "Have you ever been discharged from the military under other than honorable conditions?", ["Yes", "No"])).toBeNull();
  });
});

describe("matchOption", () => {
  it("matches the same answer across different wordings", () => {
    expect(matchOption("Man", attentiveGender)).toBe("Male");
    expect(matchOption("Man", clearGender)).toBe("Man");
    expect(matchOption("Woman", eeocGender)).toBe("Female");
    expect(matchOption("Non-binary", attentiveGender)).toBe("Nonbinary");
  });

  it("matches cisgender wordings, never a transgender option (#816)", () => {
    const cis = ["Transgender woman", "Transgender man", "Cisgender woman", "Cisgender man", "Non-binary", "Prefer not to say"];
    expect(matchOption("Woman", cis)).toBe("Cisgender woman");
    expect(matchOption("Man", cis)).toBe("Cisgender man");
    expect(matchOption("Man", ["Cis Woman", "Cis Man", "Decline"])).toBe("Cis Man");
    expect(matchOption("Woman", ["Cis-female", "Cis-male"])).toBe("Cis-female");
    expect(matchOption("Man", ["Transgender man", "Decline"])).toBeNull();
  });

  it("matches a list that says Women and Men (#2258)", () => {
    const plural = ["Women", "Men", "Non-binary", "Prefer not to say"];
    expect(matchOption("Woman", plural)).toBe("Women");
    expect(matchOption("Man", plural)).toBe("Men");
    expect(matchOption("Man", ["Women", "Cisgender men", "Transgender men"])).toBe("Cisgender men");
    expect(matchOption("Woman", ["Transgender women", "Decline"])).toBeNull();
    expect(matchOption("Man", ["Menopause", "Decline"])).toBeNull();
  });

  it("finds the decline option however it's worded", () => {
    expect(matchOption(DECLINE, attentiveGender)).toBe("Decline to self-identify");
    expect(matchOption(DECLINE, clearGender)).toBe("I don't wish to answer");
    expect(matchOption(DECLINE, eeocGender)).toBe("Decline To Self Identify");
  });

  it.each(["Prefer to not answer", "I choose to not disclose", "Wish to not answer", "No answer", "Opt out", "Undisclosed", "Not specified"])(
    "finds %s as the decline, and never as No (#754)",
    (o) => {
      expect(matchOption(DECLINE, ["Yes", "No", o])).toBe(o);
      expect(matchOption("No", [o, "Yes", "No"])).toBe("No");
    },
  );

  it("never mixes up veteran and not a veteran", () => {
    expect(matchOption("Not a veteran", clearVeteran)).toBe("No, I am not a veteran or active member");
    expect(matchOption("Veteran", clearVeteran)).toBe("Yes, I am a veteran or active member");
    expect(matchOption("Not a veteran", eeocVeteran)).toBe("I am not a protected veteran");
    expect(matchOption("Veteran", eeocVeteran)).toBe("I identify as one or more of the classifications of protected veteran");
  });

  it("returns nothing rather than guess", () => {
    expect(matchOption("Asian", clearRace)).toBe("East Asian");
    expect(matchOption("Middle Eastern or North African", clearRace)).toBeNull();
  });
});

describe("matchOption on Workday and federal forms (#662)", () => {
  it("never gives a Hispanic person a Not Hispanic option", () => {
    expect(matchOption("Hispanic or Latino", workdayRace)).toBe("Hispanic or Latino (United States of America)");
    expect(matchOption("White", workdayRace)).toBe("White (Not Hispanic or Latino) (United States of America)");
    expect(matchOption(DECLINE, workdayRace)).toBe("I do not wish to answer. (United States of America)");
  });

  it("never says Not Hispanic for someone whose profile says Hispanic, whatever their race (#1024)", () => {
    const p = (race: string, hispanic: string) => ({ answers: { race, hispanic }, exact: {} });
    expect(resolve(p("White", "Yes"), "Race/Ethnicity", workdayRace)).toBeNull();
    expect(resolve(p("Asian", "Yes"), "Race/Ethnicity", workdayRace)).toBeNull();
    expect(resolve(p("Hispanic or Latino", "Yes"), "Race/Ethnicity", workdayRace)).toBe("Hispanic or Latino (United States of America)");
    expect(resolve(p(DECLINE, "Yes"), "Race/Ethnicity", workdayRace)).toBe("I do not wish to answer. (United States of America)");
    // A plain race list is unaffected, and Hispanic No still gets the combined option.
    expect(resolve(p("White", "Yes"), "Race", clearRace)).toBe("White");
    expect(resolve(p("White", "No"), "Race/Ethnicity", workdayRace)).toBe("White (Not Hispanic or Latino) (United States of America)");
  });

  it("reads Asian as a word, not inside Caucasian", () => {
    expect(matchOption("Asian", ["White/Caucasian", "Asian", "Decline to self-identify"])).toBe("Asian");
    expect(matchOption("Asian", ["Caucasian", "Black"])).toBeNull();
  });

  it("finds the CC-305 decline and keeps No on the real No", () => {
    expect(matchOption(DECLINE, cc305)).toBe("I do not want to answer");
    expect(matchOption("No", cc305)).toBe("No, I do not have a disability and have not had one in the past");
    expect(matchOption("Yes", cc305)).toBe("Yes, I have a disability, or have had one in the past");
  });

  it("answers a Hispanic question worded without yes or no", () => {
    const opts = ["Hispanic or Latino", "Not Hispanic or Latino", "Decline to self-identify"];
    expect(matchOption("Yes", opts)).toBe("Hispanic or Latino");
    expect(matchOption("No", opts)).toBe("Not Hispanic or Latino");
  });
});

describe("resolve", () => {
  const q = "How would you describe your racial/ethnic background?";
  it("prefers the answer the person picked for this exact wording", () => {
    const p = { answers: { race: "Asian" }, exact: { [answerKey(q)]: "White" } };
    expect(resolve(p, q, clearRace)).toBe("White");
  });

  it("falls back to the category answer, and to nothing", () => {
    expect(resolve({ answers: { gender: "Woman" }, exact: {} }, "Gender", eeocGender)).toBe("Female");
    expect(resolve({ answers: {}, exact: {} }, "Gender", eeocGender)).toBeNull();
  });

  it("answers an ethnicity question with Hispanic options from the Hispanic answer (#805)", () => {
    const p = { answers: { race: "White", hispanic: "No" }, exact: {} };
    expect(resolve(p, "Ethnicity", ["Hispanic or Latino", "Not Hispanic or Latino", "Decline to self-identify"])).toBe("Not Hispanic or Latino");
    expect(resolve(p, "Ethnicity: are you Hispanic or Latino?", ["Yes", "No", "I don't wish to answer"])).toBe("No");
    // A race list that names Hispanic among the races stays the race question.
    expect(resolve(p, "Race/Ethnicity", ["Hispanic or Latino", "White (Not Hispanic or Latino)", "Asian (Not Hispanic or Latino)"])).toBe("White (Not Hispanic or Latino)");
    expect(resolve(p, "How would you describe your racial/ethnic background?", clearRace)).toBe("White");
  });
});

describe("a race answer that fits several options is asked (#954)", () => {
  // Greenhouse's demographic race question, full list.
  const ghRace = ["Black or of African descent", "East Asian", "Hispanic, Latinx or of Spanish Origin", "Indigenous or Native American", "Middle Eastern or North African", "Native Hawaiian or Pacific Islander", "South Asian", "Southeast Asian", "White or European", "I prefer to self-describe", "I don't wish to answer"];
  it("does not guess East Asian for Asian", () => {
    expect(matchOption("Asian", ghRace)).toBeNull();
    expect(resolve({ answers: { race: "Asian" }, exact: {} }, "How would you describe your racial/ethnic background?", ghRace)).toBeNull();
  });
  it("still matches a race with one option on the same list", () => {
    expect(matchOption("White", ghRace)).toBe("White or European");
    expect(matchOption("Black or African American", ghRace)).toBe("Black or of African descent");
  });
  it("still matches Asian when the list has one Asian option", () => {
    expect(matchOption("Asian", ["Asian", "White", "Decline to self-identify"])).toBe("Asian");
  });
});

describe("bisexual or pansexual on a list that names them apart is asked (#2412)", () => {
  const profile = { answers: { orientation: "Bisexual or pansexual" }, exact: {} };
  it("does not guess Bisexual when Pansexual is its own option", () => {
    const opts = ["Heterosexual", "Gay", "Lesbian", "Bisexual", "Asexual", "Queer", "Pansexual", "I don't wish to answer"];
    expect(resolve(profile, "Sexual orientation", opts)).toBeNull();
  });
  it("still picks a combined option or the one option there is", () => {
    expect(resolve(profile, "Sexual orientation", ["Heterosexual", "Gay", "Bisexual and/or pansexual", "I don't wish to answer"])).toBe("Bisexual and/or pansexual");
    expect(resolve(profile, "Sexual orientation", ["Heterosexual", "Gay", "Lesbian", "Bisexual", "I don't wish to answer"])).toBe("Bisexual");
  });
});

describe("a disability question that mentions veterans (#973)", () => {
  it("is classed and answered as disability", () => {
    const q = "Do you have a disability or a history of one? Veterans with service-connected disabilities should also answer here.";
    expect(classify(q)).toBe("disability");
    expect(classify("Are you a protected veteran? This includes disabled veterans.")).toBe("veteran");
    expect(classify("Disabled veteran status")).toBe("veteran");
    expect(resolve({ answers: { disability: "Yes", veteran: "Not a veteran" }, exact: {} }, q, cc305)).toBe(cc305[0]);
  });
});

describe("guidance after the question does not change its category (#2050)", () => {
  it("reads the first sentence's category over boilerplate that names veterans or disability", () => {
    expect(classify("What is your gender? We do not discriminate on the basis of race, religion, veteran status or disability.")).toBe("gender");
    expect(classify("Gender. Your answer will not affect your application; we never discriminate based on disability or veteran status.")).toBe("gender");
    expect(classify("Gender (select one). The company is a military-friendly employer.")).toBe("gender");
    expect(classify("Race/Ethnicity. Answers are voluntary and are not used in hiring decisions about veterans or people with disabilities.")).toBe("race");
    expect(classify("Are you Hispanic or Latino? This is never shared with the hiring team, nor is your veteran status.")).toBe("hispanic");
  });

  it("ticks the person's ethnicity, not their veteran answer, on a Yes/No Hispanic question", () => {
    const q = "Are you Hispanic or Latino? This is never shared with the hiring team, nor is your veteran status.";
    expect(resolve({ answers: { hispanic: "No", veteran: "Veteran" }, exact: {} }, q, ["Yes", "No", "Decline to self-identify"])).toBe("No");
    expect(resolve({ answers: { hispanic: "Yes", veteran: "Not a veteran" }, exact: {} }, q, ["Yes", "No", "Decline to self-identify"])).toBe("Yes");
  });

  it("still uses the rest of the prompt when the first sentence names no category", () => {
    expect(classify("Please select one. Are you a protected veteran?")).toBe("veteran");
    expect(classify("Voluntary self-identification. Disability status")).toBe("disability");
  });
});

describe("a non-veteran never gets a veteran's answer (#961)", () => {
  it("skips \"I am a veteran, but not a protected veteran\" listed first", () => {
    const opts = ["I am a veteran, but not a protected veteran", "I am not a veteran", "I identify as one or more of the classifications of protected veteran", "I do not wish to self-identify"];
    expect(matchOption("Not a veteran", opts)).toBe("I am not a veteran");
  });

  it("skips \"I identify as a veteran, just not a protected veteran\" listed first (#1003)", () => {
    const opts = ["I identify as a veteran, just not a protected veteran", "I am not a veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"];
    expect(matchOption("Not a veteran", opts)).toBe("I am not a veteran");
  });
  it("also asks for short labels: 'Veteran, not protected' and 'Non-Protected Veteran' (#1639)", () => {
    for (const split of ["Veteran, not protected", "Non-Protected Veteran", "Non Protected Veteran", "Veteran - Not Protected"]) {
      const opts = ["Not a Veteran", "Protected Veteran", split, "Decline to answer"];
      expect(matchOption("Veteran", opts)).toBeNull();
      expect(matchOption("Not a veteran", opts)).toBe("Not a Veteran");
    }
    // A list without the split still answers.
    expect(matchOption("Veteran", ["Not a Veteran", "Protected Veteran", "Decline to answer"])).toBe("Protected Veteran");
  });
});


describe("a veteran never gets the decline option (#1142)", () => {
  it("skips a decline that says protected veteran", () => {
    const opts = ["I decline to self-identify as a protected veteran", "I identify as one or more of the classifications of protected veteran", "I am not a protected veteran"];
    expect(matchOption("Veteran", opts)).toBe("I identify as one or more of the classifications of protected veteran");
    expect(matchOption(DECLINE, opts)).toBe("I decline to self-identify as a protected veteran");
  });
});

describe("a veteran is asked when the list splits protected and not protected (#1244)", () => {
  const workday = ["I am not a veteran", "I identify as a veteran, just not a protected veteran", "I identify as one or more of the classifications of protected veterans", "I don't wish to answer"];
  it("does not claim protected status", () => {
    expect(matchOption("Veteran", workday)).toBeNull();
    expect(resolve({ answers: { veteran: "Veteran" }, exact: {} }, "Veteran Status", workday)).toBeNull();
  });
  it("uses the remembered wording", () => {
    expect(resolve({ answers: { veteran: "Veteran" }, exact: { [answerKey("Veteran Status")]: workday[1] } }, "Veteran Status", workday)).toBe(workday[1]);
  });
  it("also asks for the \"but not a protected veteran\" wording", () => {
    const opts = ["I am a veteran, but not a protected veteran", "I am not a veteran", "I identify as one or more of the classifications of protected veteran", "I do not wish to self-identify"];
    expect(matchOption("Veteran", opts)).toBeNull();
    expect(matchOption("Not a veteran", opts)).toBe("I am not a veteran");
  });
});

describe("options worded as a sentence (#1432)", () => {
  const gender = ["I identify as a woman", "I identify as a man", "I identify as a transgender man", "I don't wish to answer"];
  it("finds the answer after \"I identify as\"", () => {
    expect(matchOption("Woman", gender)).toBe("I identify as a woman");
    expect(matchOption("Man", gender)).toBe("I identify as a man");
    expect(matchOption("White", ["I am Asian", "I am White", "I am Black or African American"])).toBe("I am White");
    expect(matchOption("Heterosexual or straight", ["I identify as gay", "I identify as straight"])).toBe("I identify as straight");
  });
  it("still keeps a transgender answer apart, and veteran lists as they were", () => {
    expect(matchOption("Man", ["I identify as a transgender man", "I don't wish to answer"])).toBeNull();
    const vet = ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"];
    expect(matchOption("Veteran", vet)).toBe(vet[1]);
    expect(matchOption("Not a veteran", vet)).toBe(vet[0]);
  });
  it("reads \"I am not Hispanic or Latino\" as No", () => {
    expect(matchOption("No", ["I am Hispanic or Latino", "I am not Hispanic or Latino"])).toBe("I am not Hispanic or Latino");
    expect(matchOption("Yes", ["I am Hispanic or Latino", "I am not Hispanic or Latino"])).toBe("I am Hispanic or Latino");
  });
});

describe("options spelled 'Non-' read as 'not' (#1736)", () => {
  const nonRace = ["Hispanic or Latino", "White (Non-Hispanic)", "Black or African American (Non-Hispanic)", "Asian (Non-Hispanic)", "Two or More Races (Non-Hispanic)", "Decline to self-identify"];
  const p = (race: string, hispanic: string) => ({ answers: { race, hispanic }, exact: {} });
  it("never gives a Hispanic person a (Non-Hispanic) race option", () => {
    expect(resolve(p("White", "Yes"), "Race", nonRace)).toBeNull();
    expect(resolve(p("Black or African American", "Yes"), "Race", nonRace)).toBeNull();
    expect(resolve(p("White", "No"), "Race", nonRace)).toBe("White (Non-Hispanic)");
  });
  it("picks the Hispanic option, not the Non-Hispanic ones that also name it", () => {
    const opts = ["Hispanic/Latino", "White (Non-Hispanic)", "Asian (Non Hispanic)", "Decline to self-identify"];
    expect(matchOption("Hispanic or Latino", opts)).toBe("Hispanic/Latino");
  });
  it("answers No with 'Non-Hispanic or Latino'", () => {
    const opts = ["Hispanic or Latino", "Non-Hispanic or Latino", "Decline to self-identify"];
    expect(resolve(p("White", "No"), "Ethnicity", opts)).toBe("Non-Hispanic or Latino");
    expect(resolve(p("White", "Yes"), "Ethnicity", opts)).toBe("Hispanic or Latino");
  });
  it("answers Not a veteran with 'Non-Veteran' or 'Nonveteran', and a veteran never gets it", () => {
    for (const non of ["Non-Veteran", "Nonveteran", "Non Veteran"]) {
      const opts = ["Protected Veteran", non, "Decline to answer"];
      expect(matchOption("Not a veteran", opts)).toBe(non);
      expect(matchOption("Veteran", opts)).toBe("Protected Veteran");
    }
  });
});

describe("a question about one kind of veteran (#1832)", () => {
  const veteran = { answers: { veteran: "Veteran" }, exact: {} } as const;
  const notVeteran = {
    answers: { veteran: "Not a veteran" },
    exact: {},
  } as const;
  const kinds = [
    "Are you a disabled veteran?",
    "Are you a special disabled veteran?",
    "Are you a recently separated veteran?",
    "Are you an active duty wartime or campaign badge veteran?",
    "Are you an Armed Forces service medal veteran?",
    "Do you identify as a recently-separated veteran?",
  ];
  it("asks a veteran instead of filling Yes", () => {
    for (const q of kinds)
      expect(resolve({ ...veteran }, q, ["Yes", "No"])).toBeNull();
  });
  it("still fills No for a non-veteran", () => {
    for (const q of kinds)
      expect(resolve({ ...notVeteran }, q, ["Yes", "No"])).toBe("No");
  });
  it("uses the answer the person gave for that question", () => {
    const q = kinds[0];
    expect(
      resolve(
        { answers: { veteran: "Veteran" }, exact: { [answerKey(q)]: "No" } },
        q,
        ["Yes", "No"],
      ),
    ).toBe("No");
  });
  it("leaves service in another country's forces unclassified", () => {
    for (const q of [
      "Did you serve in the military of a country other than the United States?",
      "Have you served in a foreign military?",
      "Have you served in the armed forces of another country?",
      "Any non-U.S. military service?",
    ]) {
      expect(classify(q)).toBeNull();
      expect(resolve({ ...notVeteran }, q, ["Yes", "No"])).toBeNull();
    }
  });
  it("keeps the veteran status questions as they were", () => {
    expect(
      resolve({ ...veteran }, "Are you a protected veteran?", ["Yes", "No"]),
    ).toBe("Yes");
    expect(
      resolve({ ...veteran }, "Disabled veteran status", ["Yes", "No"]),
    ).toBe("Yes");
    expect(
      resolve({ ...veteran }, "Have you served in the U.S. military?", [
        "Yes",
        "No",
      ]),
    ).toBe("Yes");
    expect(
      resolve(
        { ...veteran },
        "Veteran Status. If you are a disabled veteran, recently separated veteran, active duty wartime or campaign badge veteran, or Armed Forces service medal veteran, select the first option.",
        [
          "I identify as one or more of the classifications of protected veteran",
          "I am not a protected veteran",
        ],
      ),
    ).toBe(
      "I identify as one or more of the classifications of protected veteran",
    );
  });
});

describe("a remembered select-all answer (#2076)", () => {
  const prompt = "Race (select all that apply)";
  const options = ["Asian", "Black or African American", "White", "Decline to self-identify"];
  it("goes in whole, not just the category answer", () => {
    const profile = { answers: { race: "White" }, exact: { [answerKey(prompt)]: "Asian\nWhite" } };
    expect(resolve(profile, prompt, options, true)).toBe("Asian\nWhite");
  });
  it("is not used when a line is not on this form's list", () => {
    const profile = { answers: { race: "White" }, exact: { [answerKey(prompt)]: "Asian\nPacific Islander" } };
    expect(resolve(profile, prompt, options, true)).toBe("White");
  });
});

describe("'Two or more races' worded other ways (#2268)", () => {
  it.each(["Mixed race", "Multi-racial", "Multi-Racial / Multi-Ethnic", "Biracial", "Bi-racial", "More than one race", "Mixed or multiple ethnic groups", "Mixed ethnicity"])("matches %s", (o) => {
    expect(matchOption("Two or more races", ["White", "Black", o, "Prefer not to say"])).toBe(o);
  });
  it("still picks 'Two or more races' itself on a list that has it", () => {
    expect(matchOption("Two or more races", ["White", "Two or More Races (Not Hispanic or Latino)", "Decline to self-identify"])).toBe("Two or More Races (Not Hispanic or Latino)");
  });
  it("does not give these options to another race answer", () => {
    const opts = ["White", "Black", "Mixed race", "Biracial", "Prefer not to say"];
    expect(matchOption("White", opts)).toBe("White");
    expect(matchOption("Black or African American", opts)).toBe("Black");
  });
  it("an Ethnicity list naming Mixed race is still the race question, not the Hispanic one", () => {
    const profile = { answers: { race: "Two or more races", hispanic: "No" }, exact: {} };
    expect(resolve(profile, "Ethnicity", ["Hispanic or Latino", "Mixed race", "Prefer not to say"])).toBe("Mixed race");
  });
});

describe("Native American and First Nations are the American Indian or Alaska Native answer (#2280)", () => {
  const answer = "American Indian or Alaska Native";
  it("matches the option a list words that way", () => {
    expect(matchOption(answer, ["Native American", "Asian", "White", "Black"])).toBe("Native American");
    expect(matchOption(answer, ["First Nations", "Asian", "White"])).toBe("First Nations");
    expect(matchOption(answer, ["Alaskan Native", "Asian"])).toBe("Alaskan Native");
  });
  it("never puts Native Hawaiian on it, nor Native American on a Hawaiian answer", () => {
    expect(matchOption(answer, ["Native Hawaiian or Other Pacific Islander", "Asian"])).toBeNull();
    expect(matchOption("Native Hawaiian or Pacific Islander", ["Native American", "Native Hawaiian"])).toBe("Native Hawaiian");
  });
  it("an Ethnicity list naming Native American is the race question, not the Hispanic one", () => {
    const profile = { answers: { race: answer, hispanic: "No" }, exact: {} };
    expect(resolve(profile, "Ethnicity", ["Hispanic or Latino", "Native American", "Prefer not to say"])).toBe("Native American");
  });
});

describe("a transgender list worded as I do or do not identify as transgender (#2292)", () => {
  const opts = ["I identify as transgender", "I do not identify as transgender", "Decline to self-identify"];
  it("matches No and Yes to their sentences", () => {
    expect(matchOption("No", opts)).toBe("I do not identify as transgender");
    expect(matchOption("Yes", opts)).toBe("I identify as transgender");
    expect(matchOption("No", ["I identify as trans", "I don't identify as trans"])).toBe("I don't identify as trans");
  });
  it("never reads I identify as cisgender as Yes", () => {
    expect(matchOption("Yes", ["I identify as cisgender", "No"])).toBeNull();
  });
  it("fills the transgender question from the profile", () => {
    const profile = { answers: { transgender: "No" }, exact: {} };
    expect(resolve(profile, "Do you identify as transgender?", opts)).toBe("I do not identify as transgender");
  });
  it("leaves other Yes and No lists as they were", () => {
    expect(matchOption("Yes", ["Yes, I have a disability", "No, I do not have a disability"])).toBe("Yes, I have a disability");
    expect(matchOption("No", ["Hispanic or Latino", "Not Hispanic or Latino"])).toBe("Not Hispanic or Latino");
  });
});

describe("Never served in the military is the Not a veteran answer (#2293)", () => {
  it("matches the option a list words that way", () => {
    expect(matchOption("Not a veteran", ["Never served in the military", "Veteran", "Decline"])).toBe("Never served in the military");
    expect(matchOption("Not a veteran", ["I have served in the military", "I have never served in the military"])).toBe("I have never served in the military");
  });
  it("is never a veteran's answer", () => {
    expect(matchOption("Veteran", ["Never served in the military", "Veteran", "Decline"])).toBe("Veteran");
    expect(matchOption("Veteran", ["Never served in the military", "Decline"])).toBeNull();
  });
});

describe("MENA and SWANA are the Middle Eastern or North African answer (#2294)", () => {
  const answer = "Middle Eastern or North African";
  it("matches the option a list words that way", () => {
    expect(matchOption(answer, ["MENA", "White", "Asian"])).toBe("MENA");
    expect(matchOption(answer, ["SWANA", "White", "Asian"])).toBe("SWANA");
    expect(matchOption(answer, ["Southwest Asian and North African (SWANA)", "Asian", "White"])).toBe("Southwest Asian and North African (SWANA)");
  });
  it("never puts SWANA on an Asian answer, nor a word holding mena", () => {
    expect(matchOption("Asian", ["Southwest Asian and North African (SWANA)", "Asian", "White"])).toBe("Asian");
    expect(matchOption(answer, ["Menard", "White"])).toBeNull();
  });
  it("an Ethnicity list naming MENA is the race question, not the Hispanic one", () => {
    const profile = { answers: { race: answer, hispanic: "No" }, exact: {} };
    expect(resolve(profile, "Ethnicity", ["Hispanic or Latino", "MENA", "Prefer not to say"])).toBe("MENA");
  });
});

describe("resolve: cisgender options need the profile's transgender No (#2376)", () => {
  const split = ["Cisgender woman", "Cisgender man", "Transgender woman", "Transgender man", "Non-binary", "I don't wish to answer"];
  const cis = ["Cis Woman", "Cis Man", "Trans Woman", "Trans Man", "Prefer not to say"];

  it("fills the cisgender option when the profile says transgender No", () => {
    expect(resolve({ answers: { gender: "Woman", transgender: "No" }, exact: {} }, "Gender", split)).toBe("Cisgender woman");
    expect(resolve({ answers: { gender: "Man", transgender: "No" }, exact: {} }, "Gender identity", cis)).toBe("Cis Man");
  });

  it.each([["Yes"], [DECLINE], [undefined]])("asks instead when the transgender answer is %s", (transgender) => {
    const answers = transgender ? { gender: "Woman", transgender } : { gender: "Woman" };
    expect(resolve({ answers, exact: {} }, "Gender", split)).toBeNull();
    expect(resolve({ answers: { ...answers, gender: "Man" }, exact: {} }, "Gender identity", cis)).toBeNull();
  });

  it("still fills plain options and the person's own saved wording", () => {
    const answers = { gender: "Woman", transgender: "Yes" };
    expect(resolve({ answers, exact: {} }, "Gender", ["Female", "Male", "Decline to self-identify"])).toBe("Female");
    expect(resolve({ answers, exact: { [answerKey("Gender")]: "Transgender woman" } }, "Gender", split)).toBe("Transgender woman");
    expect(resolve({ answers: { gender: "Non-binary", transgender: "Yes" }, exact: {} }, "Gender", split)).toBe("Non-binary");
  });
});

describe("an exact answer stored before #2488 still applies", () => {
  it("finds 'United States' wording under its old key", () => {
    const profile = { ...emptyEeo(), exact: { "are you a protected veteran in the united states": "I am not a protected veteran" } };
    const options = ["I am a protected veteran", "I am not a protected veteran", "I don't wish to answer"];
    expect(resolve(profile, "Are you a protected veteran in the United States?", options)).toBe("I am not a protected veteran");
  });
});

describe("race: a bare 'Mixed' option (#2628)", () => {
  const p = (race: string) => ({ answers: { race }, exact: {} }) as EeoProfile;
  it("is two or more races", () => {
    expect(resolve(p("Two or more races"), "Ethnicity", ["White", "Black", "Asian", "Mixed", "Other"])).toBe("Mixed");
    expect(resolve(p("Two or more races"), "Race", ["White", "Mixed background", "Asian"])).toBe("Mixed background");
  });
  it("is not White, Black or Asian, and a word inside an option is not it", () => {
    expect(resolve(p("White"), "Ethnicity", ["White", "Black", "Asian", "Mixed", "Other"])).toBe("White");
    expect(resolve(p("Two or more races"), "Race", ["White", "Mixed feelings about this", "Asian"])).toBe(null);
  });
});
