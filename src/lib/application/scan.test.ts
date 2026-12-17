import { describe, expect, it } from "vitest";
import { applyUrlFor, ashbyOrgFromHtml, boardFromHtml, boardGuesses, copyIndex, detectAts, followsOf, fromPage, isFollowUp, kindFor, parseAshby, parseGreenhouse, routeFor, withBasics } from "./scan";

describe("detectAts", () => {
  it("reads Greenhouse, Lever and Ashby URLs", () => {
    expect(detectAts("https://job-boards.greenhouse.io/attentive/jobs/4415182009")).toEqual({ ats: "greenhouse", board: "attentive", id: "4415182009" });
    expect(detectAts("https://boards.greenhouse.io/clear/jobs/8262132?gh_src=x")).toEqual({ ats: "greenhouse", board: "clear", id: "8262132" });
    expect(detectAts("https://boards.greenhouse.io/embed/job_app?for=via&token=8796174002")).toEqual({ ats: "greenhouse", board: "via", id: "8796174002" });
    expect(detectAts("https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000000")).toMatchObject({ ats: "lever", site: "acme" });
    expect(detectAts("https://jobs.ashbyhq.com/Citizen/ec0690d5-be5e-4e8b-be78-d832f166b242")).toEqual({ ats: "ashby", org: "Citizen", id: "ec0690d5-be5e-4e8b-be78-d832f166b242" });
  });

  it("spots company pages that embed Greenhouse", () => {
    expect(detectAts("https://www.redventures.com/careers/positions/open?gh_jid=8008090")).toEqual({ ats: "greenhouse", board: "", id: "8008090" });
    expect(applyUrlFor(detectAts("https://www.redventures.com/careers/positions/open?gh_jid=8008090"), "https://www.redventures.com/careers/positions/open?gh_jid=8008090")).toBe(
      "https://www.redventures.com/careers/positions/open?gh_jid=8008090",
    );
    expect(boardFromHtml(`<script src="https://boards.greenhouse.io/embed/job_board/js?for=redventures"></script>`)).toBe("redventures");
    expect(boardFromHtml(`fetch("https://boards-api.greenhouse.io/v1/boards/acme_co/jobs")`)).toBe("acme_co");
    expect(boardFromHtml("<p>no board</p>")).toBeNull();
    expect(boardGuesses("careers.red-ventures.com")).toEqual(["red-ventures", "redventures"]);
    // A country's second-level name is not the company (#834).
    expect(boardGuesses("careers.acme.co.uk")).toEqual(["acme"]);
    expect(boardGuesses("jobs.big-co.com.au")).toEqual(["big-co", "bigco"]);
    expect(boardGuesses("acme.co")).toEqual(["acme"]);
    expect(boardGuesses("careers.acme.io")).toEqual(["acme"]);
  });

  it("reads an embed link with only ?token= as an embed, not board \"embed\" (#674)", () => {
    const u = "https://job-boards.greenhouse.io/embed/job_app?token=8008090";
    expect(detectAts(u)).toEqual({ ats: "greenhouse", board: "", id: "8008090" });
    expect(applyUrlFor(detectAts(u), u)).toBe(u);
  });

  it("spots company pages that embed Ashby (#676)", () => {
    const page = "https://www.acme.com/careers?ashby_jid=ec0690d5-be5e-4e8b-be78-d832f166b242";
    expect(detectAts(page)).toEqual({ ats: "ashby", org: "", id: "ec0690d5-be5e-4e8b-be78-d832f166b242" });
    expect(applyUrlFor(detectAts(page), page)).toBe(page);
    expect(detectAts("https://www.acme.com/careers?ashby_jid=nope")).toEqual({ ats: "other" });
    expect(ashbyOrgFromHtml(`<script src="https://jobs.ashbyhq.com/Acme%20Co/embed?version=2"></script>`)).toBe("Acme Co");
    expect(ashbyOrgFromHtml(`<iframe src="https://jobs.ashbyhq.com/acme/ec0690d5-be5e-4e8b-be78-d832f166b242/embed">`)).toBe("acme");
    expect(ashbyOrgFromHtml(`fetch("https://jobs.ashbyhq.com/api/non-user-graphql")`)).toBeNull();
    expect(ashbyOrgFromHtml("<p>no board</p>")).toBeNull();
    // #1162: a bad escape is kept as written, not thrown.
    expect(detectAts("https://jobs.ashbyhq.com/acme%E9/ec0690d5-be5e-4e8b-be78-d832f166b242")).toMatchObject({ ats: "ashby", org: "acme%E9" });
    expect(ashbyOrgFromHtml(`<iframe src="https://jobs.ashbyhq.com/acme%E9/embed">`)).toBe("acme%E9");
  });

  it("reads EU Greenhouse links like an embed, keeping the EU host (#634)", () => {
    const eu = "https://job-boards.eu.greenhouse.io/acme/jobs/4500123101";
    expect(detectAts(eu)).toEqual({ ats: "greenhouse", board: "", id: "4500123101" });
    expect(applyUrlFor(detectAts(eu), eu)).toBe(eu);
  });

  it("reads EU Lever links as Lever, keeping the EU host (#638)", () => {
    const eu = "https://jobs.eu.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000000";
    expect(detectAts(eu)).toEqual({ ats: "lever", host: "jobs.eu.lever.co", site: "acme", id: "1b2c3d4e-0000-4000-8000-000000000000" });
    expect(applyUrlFor(detectAts(eu), eu)).toBe(`${eu}/apply`);
    expect(routeFor(detectAts(eu).ats)).toBe("browser");
  });

  it("names Workday and SmartRecruiters, and falls back to other", () => {
    expect(detectAts("https://citi.wd5.myworkdayjobs.com/en-US/2/job/123").ats).toBe("workday");
    expect(detectAts("https://wd3.myworkdaysite.com/recruiting/acme/Careers/job/Newark-NJ/Designer_R1").ats).toBe("workday");
    expect(detectAts("https://jobs.smartrecruiters.com/Acme/7444").ats).toBe("smartrecruiters");
    expect(detectAts("https://careers.blackrock.com/job/new-york/director/45831/1").ats).toBe("other");
    expect(detectAts("not a url").ats).toBe("other");
  });

  it("builds the page a person applies on", () => {
    expect(applyUrlFor(detectAts("https://jobs.ashbyhq.com/archive/cb7678cf"), "x")).toBe("https://jobs.ashbyhq.com/archive/cb7678cf/application");
    expect(applyUrlFor(detectAts("https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000000"), "x")).toBe("https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000000/apply");
    expect(applyUrlFor({ ats: "other" }, "https://example.com/job")).toBe("https://example.com/job");
  });
});

describe("kindFor", () => {
  it("keeps an upload that sets itself apart from the resume out of the resume slot (#1937)", () => {
    expect(kindFor("Portfolio (in addition to your resume)", "file")).toBe("portfolio");
    expect(kindFor("Work samples (separate from your resume)", "file")).toBe("portfolio");
    expect(kindFor("Writing sample (separate from your resume)", "file")).toBe("answer");
    expect(kindFor("Transcript (not your resume)", "file")).toBe("answer");
    expect(kindFor("Writing sample, not a resume", "file")).toBe("answer");
    expect(kindFor("Additional documents beyond your CV", "file")).toBe("answer");
    // Still the resume.
    expect(kindFor("Please upload your resume", "file")).toBe("resume");
    expect(kindFor("Upload your resume (references optional)", "file")).toBe("resume");
    expect(kindFor("Attach CV", "file")).toBe("resume");
  });

  it("sorts fields, uploads and questions", () => {
    expect(kindFor("Resume/CV", "file")).toBe("resume");
    // A leading word before the resume on an upload (#935).
    expect(kindFor("Please upload your resume", "file")).toBe("resume");
    expect(kindFor("Your Résumé", "file")).toBe("resume");
    expect(kindFor("Attach an updated CV *", "file")).toBe("resume");
    expect(kindFor("Please upload your resume", "text")).toBe("answer");
    expect(kindFor("Please attach your cover letter, not your resume", "file")).toBe("cover_letter");
    // One upload for both is the resume's slot, so the resume goes in it, not the letter (#1633).
    for (const l of ["Resume/Cover Letter", "Resume and Cover Letter", "Resume & Cover Letter *", "CV / Cover Letter", "Upload your resume and cover letter", "Cover letter and résumé"]) expect(kindFor(l, "file")).toBe("resume");
    expect(kindFor("Resume/Cover Letter", "text")).toBe("cover_letter");
    expect(kindFor("Anything in your resume to explain?", "file")).toBe("answer");
    expect(kindFor("Cover Letter", "file")).toBe("cover_letter");
    expect(kindFor("LinkedIn Profile", "text")).toBe("field");
    expect(kindFor("First Name", "text")).toBe("field");
    expect(kindFor("Will you now or in the future require sponsorship?", "select")).toBe("answer");
    expect(kindFor("Website", "textarea")).toBe("answer");
  });

  it("reads a text question that starts with the resume words as a question (#972)", () => {
    for (const l of ["Resume gap explanation", "CV summary", "Résumé highlights", "Resume gaps: anything to explain"]) expect(kindFor(l, "textarea"), l).toBe("answer");
    for (const l of ["Resume", "Resume/CV *", "CV (PDF preferred)", "Resume or CV", "Upload your resume", "Resume link", "Résumé:"]) expect(kindFor(l, "text"), l).toBe("resume");
    expect(kindFor("Resume gap explanation", "file")).toBe("resume");
  });

  it("reads a question that mentions a cover letter as a question (#804)", () => {
    expect(kindFor("Would you like to include a cover letter?", "select")).toBe("answer");
    expect(kindFor("Why do you want to work here? (No cover letter needed)", "textarea")).toBe("answer");
    expect(kindFor("I have attached a cover letter", "checkbox")).toBe("answer");
    // A box that only mentions the letter is a question, so the letter keeps its own slot (#2503).
    for (const l of [
      "Anything else not covered in your resume or cover letter",
      "Additional information (optional, instead of a cover letter)",
      "In lieu of a cover letter, tell us why you want to join",
      "Writing sample (in addition to your cover letter)",
      "Tell us about yourself (no cover letter)",
    ])
      expect(kindFor(l, "textarea"), l).toBe("answer");
    for (const l of ["Paste your cover letter", "Cover Letter / Additional Information", "Please attach your cover letter, not your resume"]) expect(kindFor(l, "textarea"), l).toBe("cover_letter");
    expect(kindFor("Cover letter", "textarea")).toBe("cover_letter");
    expect(kindFor("Cover Letter (optional)", "file")).toBe("cover_letter");
  });

  it("keeps field labels with their usual extras as fields", () => {
    for (const l of ["Email Address", "Phone Number *", "LinkedIn Profile URL", "Current Location (City, State)", "Preferred First Name", "Name (first and last)", "Website or portfolio link", "Location:"]) expect(kindFor(l, "text"), l).toBe("field");
  });

  // Fields are approved without review, so these must reach the person (#579).
  it("treats questions that start with a field word as answers", () => {
    expect(kindFor("Location: are you open to relocating to New York?", "select")).toBe("answer");
    expect(kindFor("Email address of your referrer", "text")).toBe("answer");
    expect(kindFor("Name of the person who referred you", "text")).toBe("answer");
    expect(kindFor("Address any gaps in your employment history", "text")).toBe("answer");
    expect(kindFor("Phone number for a reference", "text")).toBe("answer");
  });

  it("treats a field whose bracket names someone else as an answer (#2502)", () => {
    for (const l of ["Email (referrer)", "Email Address (of the person who referred you)", "Name (Emergency Contact)", "Full name (referrer)", "Phone (for a reference)", "Phone number (manager)", "Name (Spouse/Partner)"])
      expect(kindFor(l, "text"), l).toBe("answer");
    for (const l of ["Name (first and last)", "Email (required)", "Phone (mobile)", "Current Location (City, State)", "Preferred Name (optional)"]) expect(kindFor(l, "text"), l).toBe("field");
  });

  it("treats a field word followed by more than the field's name as an answer (#725)", () => {
    for (const l of ["Current company size", "Email me job updates", "Name pronunciation", "Location preference", "Phone screen availability"]) expect(kindFor(l, "text"), l).toBe("answer");
    for (const l of ["Website URL", "Portfolio link", "GitHub URL", "Mobile number", "Address"]) expect(kindFor(l, "text"), l).toBe("field");
  });

  it("reads accented and spelled-out resume labels as the resume (#680)", () => {
    for (const l of ["Résumé", "Résumé/CV", "Résumé *", "Resume", "resume/cv", "CV (PDF)", "Curriculum Vitae", "Upload your resume", "Attach a CV"]) expect(kindFor(l, "file"), l).toBe("resume");
    for (const l of ["Resume gaps: anything to explain?", "Résumé gaps?", "Resumes reviewed by", "CVS Health experience", "Cvent experience"]) expect(kindFor(l, "textarea"), l).toBe("answer");
  });
});

describe("parseGreenhouse", () => {
  // Trimmed from boards-api.greenhouse.io/v1/boards/attentive/jobs/4415182009?questions=true
  const job = {
    questions: [
      { label: "First Name", required: true, fields: [{ type: "input_text", values: [] }] },
      { label: "Resume/CV", required: true, fields: [{ type: "input_file" }, { type: "textarea" }] },
      { label: "Cover Letter", required: false, fields: [{ type: "input_file" }, { type: "textarea" }] },
      { label: "Will you now or in the future require sponsorship to work in the US?", required: true, fields: [{ type: "multi_value_single_select", values: [{ label: "Yes" }, { label: "No" }] }] },
      { label: "If \"YES\", what is the basis of your current employment authorization? ", required: false, fields: [{ type: "textarea" }] },
    ],
    location_questions: [
      { label: "Longitude", required: true, fields: [{ type: "input_hidden" }] },
      { label: "Latitude", required: true, fields: [{ type: "input_hidden" }] },
      { label: "Location", required: true, fields: [{ type: "input_text" }] },
    ],
    demographic_questions: { header: "Voluntary Self-Identification", questions: [] },
  };

  it("returns the full description with title, location and pay in front", () => {
    const r = parseGreenhouse({
      ...job,
      title: "Group AI Product Manager | Digital",
      location: { name: "New York, NY" },
      pay_input_ranges: [{ min_cents: 23000000, max_cents: 26000000, currency_type: "USD", title: "Total cash" }],
      content: "&lt;p&gt;Own the P&amp;amp;L.&lt;/p&gt;",
    });
    expect(r.postingHtml).toBe("<p>Title: Group AI Product Manager | Digital</p><p>Location: New York, NY</p><p>Total cash: $230,000 – $260,000 USD</p><p>Own the P&amp;L.</p>");
  });

  it("reads the employer's own 'Gender' and 'Veteran Status' lists as EEO, not as questions to draft (#2601)", () => {
    const sel = (label: string, values: string[], required = false) => ({ label, required, fields: [{ type: "multi_value_single_select", values: values.map((v) => ({ label: v })) }] });
    const r = parseGreenhouse({
      ...job,
      questions: [
        ...job.questions,
        sel("Gender", ["Male", "Female", "Prefer not to say"]),
        sel("Veteran Status", ["I am a veteran", "I am not a veteran", "Prefer not to say"], true),
        sel("Race / Ethnicity", ["Asian", "White", "Prefer not to say"]),
      ],
    });
    const kind = (p: string) => r.items.find((i) => i.prompt === p)?.kind;
    expect(kind("Gender")).toBe("eeo");
    expect(kind("Veteran Status")).toBe("eeo");
    expect(kind("Race / Ethnicity")).toBe("eeo");
    expect(r.items.find((i) => i.prompt === "Veteran Status")?.required).toBe(true);
    expect(r.hasEeo).toBe(true);
    // Only the field name leads: a question that starts with the word and goes on is the employer's own.
    expect(kind("Will you now or in the future require sponsorship to work in the US?")).not.toBe("eeo");
    expect(parseGreenhouse(job).hasEeo).toBe(false);
  });

  it("writes pay in other currencies without a dollar sign (#633)", () => {
    const r = parseGreenhouse({ ...job, content: "<p>x</p>", pay_input_ranges: [{ min_cents: 8000000, max_cents: 10000000, currency_type: "EUR", title: null }] });
    expect(r.postingHtml).toBe("<p>Pay: 80,000 – 100,000 EUR</p><p>x</p>");
  });

  it("writes a pay range with one end as 'Up to' or '+', and equal ends as one number (#2005)", () => {
    const pay = (min_cents: number | null, max_cents: number | null) =>
      parseGreenhouse({ ...job, content: "<p>x</p>", pay_input_ranges: [{ min_cents, max_cents, currency_type: "USD", title: "Base salary" }] }).postingHtml;
    expect(pay(null, 18000000)).toBe("<p>Base salary: Up to $180,000 USD</p><p>x</p>");
    expect(pay(15000000, null)).toBe("<p>Base salary: $150,000+ USD</p><p>x</p>");
    expect(pay(15000000, 15000000)).toBe("<p>Base salary: $150,000 USD</p><p>x</p>");
  });

  it("lists every question with kind, requiredness and options", () => {
    const r = parseGreenhouse(job);
    expect(r.items.map((i) => [i.kind, i.required])).toEqual([
      ["field", true],
      ["resume", true],
      ["cover_letter", false],
      ["answer", true],
      ["answer", false],
      ["field", true],
    ]);
    expect(r.items.map((i) => i.prompt)).not.toContain("Latitude");
    expect(r.items[3].options).toEqual(["Yes", "No"]);
    expect(r.items[4].prompt).toBe('If "YES", what is the basis of your current employment authorization?');
    expect(r.hasEeo).toBe(false);
  });
});

describe("parseAshby", () => {
  const res = {
    data: {
      jobPosting: {
        applicationForm: {
          sections: [
            {
              title: null,
              fieldEntries: [
                { isRequired: true, field: { type: "String", title: "Name" } },
                { isRequired: true, field: { type: "File", title: "Resume" } },
                { isRequired: false, field: { type: "LongText", title: "Additional information" } },
                { isRequired: true, field: { type: "Boolean", title: "Are you authorized to work in the US?" } },
              ],
            },
            { title: "U.S. Equal Employment Opportunity information", fieldEntries: [{ isRequired: false, field: { type: "ValueSelect", title: "Gender" } }] },
          ],
        },
      },
    },
  };

  it("maps Ashby types and skips the EEO section", () => {
    const r = parseAshby(res);
    expect(r.items.map((i) => [i.kind, i.prompt, i.fieldType])).toEqual([
      ["field", "Name", "text"],
      ["resume", "Resume", "file"],
      ["answer", "Additional information", "textarea"],
      ["answer", "Are you authorized to work in the US?", "select"],
    ]);
    expect(r.items.find((i) => i.kind === "eeo")).toBeUndefined();
    expect(r.items[3].options).toEqual(["Yes", "No"]);
    expect(r.hasEeo).toBe(true);
  });

  it("says so when the posting is gone", () => {
    expect(() => parseAshby({ data: { jobPosting: null } })).toThrow(/closed/);
  });
});

describe("fromPage and withBasics", () => {
  it("always has a resume and a cover letter, without duplicates", () => {
    const page = fromPage({
      hasForm: true,
      hasEeo: false,
      howToApply: "",
      items: [
        { prompt: "Email", required: true, fieldType: "text", options: [] },
        { prompt: "Why this role?", required: true, fieldType: "textarea", options: [] },
        { prompt: "Email", required: true, fieldType: "text", options: [] },
      ],
    });
    const items = withBasics(page.items);
    expect(items.map((i) => i.kind)).toEqual(["resume", "cover_letter", "field", "answer"]);
    expect(items[0].required).toBe(true);
    expect(items[1].required).toBe(false);
  });

  it("adds the letter right after a resume asked for late in the form (#1633)", () => {
    const items = withBasics(fromPage({ hasForm: true, hasEeo: false, howToApply: "", items: [{ prompt: "Email", required: true, fieldType: "text", options: [] }, { prompt: "Resume/Cover Letter", required: true, fieldType: "file", options: [] }] }).items);
    expect(items.map((i) => `${i.kind}:${i.prompt}`)).toEqual(["field:Email", "resume:Resume/Cover Letter", "cover_letter:Cover letter"]);
  });

  it("routes the big three to the browser worker and the rest to a checklist", () => {
    expect(routeFor("greenhouse")).toBe("browser");
    expect(routeFor("workday")).toBe("manual");
  });
});

import { greenhouseEeo } from "./scan";

describe("greenhouseEeo", () => {
  it("turns both Greenhouse EEO formats into voluntary eeo items", () => {
    const items = greenhouseEeo(
      { questions: [{ label: "Gender", type: "multi_value_single_select", answer_options: [{ label: "Female" }, { label: "Male" }, { label: "Decline to self-identify" }] }] },
      [{ type: "eeoc", questions: [{ label: "VeteranStatus", fields: [{ values: [{ label: "I am not a protected veteran" }, { label: "I don't wish to answer" }] }] }] }],
    );
    expect(items.map((i) => [i.kind, i.prompt, i.required, i.options?.length])).toEqual([
      ["eeo", "Gender", false, 3],
      ["eeo", "Veteran Status", false, 2],
    ]);
  });
});

describe("kindFor: phone labels (#1412)", () => {
  it("reads mobile, cell and home phone as the basic phone field", () => {
    for (const l of ["Mobile Phone", "Mobile Phone *", "Cell Phone", "Cellular Phone Number", "Home Phone", "Primary Phone Number", "Phone Number", "Mobile Number"])
      expect(kindFor(l, "text"), l).toBe("field");
  });

  it("keeps a question that starts with a phone word an answer", () => {
    expect(kindFor("Mobile phone of your reference", "text")).toBe("answer");
    expect(kindFor("Home phone: may we call you there?", "text")).toBe("answer");
  });
});

describe("kindFor: address labels (#1826)", () => {
  it("reads paired and numbered address labels as basic fields", () => {
    for (const l of ["Zip/Postal Code", "Zip / Postal Code *", "City, State", "City/State", "Address Line 1", "Address Line 2", "Address 2", "Street Address", "State", "State/Province", "Province", "Country", "Country *"])
      expect(kindFor(l, "text"), l).toBe("field");
    expect(kindFor("Country", "select")).toBe("field");
  });

  it("keeps a question that starts with one of those words an answer", () => {
    for (const l of ["Country of citizenship", "State your salary expectations", "Country code", "City you would like to work in", "Address any gaps in your employment history", "Which state do you live in?", "Address Line 1: is this your mailing address?"])
      expect(kindFor(l, "text"), l).toBe("answer");
  });
});

describe("kindFor: postcode, telephone, town and paired name labels (#1892)", () => {
  it("reads them as basic fields, like their twins", () => {
    for (const l of ["Postal/Zip Code", "Postal / Zip Code *", "Postcode", "Town/City", "City/Town", "Town", "Telephone", "Telephone Number", "Telephone number *", "Surname/Last Name", "Last Name / Family Name", "First Name / Given Name"])
      expect(kindFor(l, "text"), l).toBe("field");
  });

  it("keeps a question that starts with one of those words an answer", () => {
    for (const l of ["Telephone interview availability", "Telephone interview: which times work?", "Town you would like to work in", "Postal address of your referrer", "Country code", "Surname at birth, if different"])
      expect(kindFor(l, "text"), l).toBe("answer");
  });
});

describe("kindFor: legal name, surname and postal code labels (#1489)", () => {
  it("reads them as basic fields", () => {
    for (const l of ["Legal First Name", "Legal Last Name *", "Legal Name", "Legal Full Name", "Given Name", "Family Name", "Surname", "Middle Name", "Zip Code", "Zip", "Postal Code", "Post Code"])
      expect(kindFor(l, "text"), l).toBe("field");
  });

  it("keeps a question that starts with one of those words an answer", () => {
    expect(kindFor("Legal name of your current employer", "text")).toBe("answer");
    expect(kindFor("Surname: have you worked here under another name?", "text")).toBe("answer");
    expect(kindFor("Legal first name", "textarea")).toBe("answer");
  });
});

describe("repeated follow-ups (#2084)", () => {
  const gh = parseGreenhouse({
    questions: [
      { label: "Have you been convicted of a felony?", required: true, fields: [{ type: "multi_value_single_select", values: [{ label: "Yes" }, { label: "No" }] }] },
      { label: "If yes, please explain", required: false, fields: [{ type: "textarea" }] },
      { label: "Are you bound by a non-compete?", required: true, fields: [{ type: "multi_value_single_select", values: [{ label: "Yes" }, { label: "No" }] }] },
      { label: "If yes, please explain", required: true, fields: [{ type: "textarea" }] },
      { label: "Website", required: false, fields: [{ type: "input_text" }] },
      { label: "Website", required: false, fields: [{ type: "input_text" }] },
    ],
  });

  it("keeps every copy of a follow-up and still drops a repeated plain field", () => {
    const items = withBasics(gh.items);
    expect(items.filter((i) => i.prompt === "If yes, please explain").map((i) => i.required)).toEqual([false, true]);
    expect(items.filter((i) => i.prompt === "Website")).toHaveLength(1);
  });

  it("ties each repeated follow-up to the question before it", () => {
    const items = withBasics(gh.items);
    const follows = followsOf(items);
    expect(items.map((i, n) => [i.prompt, follows[n]]).filter(([, f]) => f)).toEqual([
      ["If yes, please explain", "Have you been convicted of a felony?"],
      ["If yes, please explain", "Are you bound by a non-compete?"],
    ]);
  });

  it("leaves a follow-up that appears once alone", () => {
    expect(followsOf([{ kind: "answer", prompt: "Sponsorship?" }, { kind: "answer", prompt: "If yes, please explain" }])).toEqual([null, null]);
  });

  it("counts copies per kind and label", () => {
    expect(copyIndex([{ kind: "answer", prompt: "If yes, please explain" }, { kind: "field", prompt: "Location" }, { kind: "answer", prompt: "If Yes, please explain" }, { kind: "answer", prompt: "Location" }])).toEqual([0, 0, 1, 0]);
  });

  it("knows a follow-up from a question", () => {
    for (const p of ["If yes, please explain", "If so, explain", "If other, please specify", "Please explain", "Please provide details", "Details", "Explanation", "Please explain:", "Please explain below *"]) expect(isFollowUp(p), p).toBe(true);
    for (const p of ["Why do you want to work here?", "Website", "Describe a project you are proud of", "Explain your interest in this role"]) expect(isFollowUp(p), p).toBe(false);
  });
});

describe("kindFor: Full Legal Name and Middle Initial are basic fields (#2469)", () => {
  it.each(["Full Legal Name", "Full Legal Name*", "Full legal name:", "Middle Initial", "Middle Initial (optional)"])("%j is a field", (l) => {
    expect(kindFor(l, "text")).toBe("field");
  });
  it.each(["Full legal name of your current employer", "Is your full legal name different from the name on your ID?"])("%j stays a question", (l) => {
    expect(kindFor(l, "text")).toBe("answer");
  });
});
