import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
vi.mock("playwright-core", () => ({ chromium: { launch: vi.fn() } }));
import { answersBox, checksBox, pickOne, pickOptions, pickRadio, placeName, placeOf } from "@/lib/application/fillPlan";
import { dateAnswer, isPhoneCountry, numberAnswer, numberIn } from "@/lib/application/submit";

/**
 * fill.js can't import from src, so it carries its own copies of the worker's answer rules (#1541). Each copy is pulled
 * out of the file by name and run over the same hard answers as the worker's: a fix made in one copy only fails here.
 */
const SOURCE = readFileSync(path.resolve(__dirname, "../../../extension/firefox/fill.js"), "utf8");

/** The text of `function name(...) {...}` or a one-line `const name = ...;` in fill.js. */
function grab(name: string): string {
  const fn = SOURCE.indexOf(`function ${name}(`);
  if (fn >= 0) {
    const open = SOURCE.indexOf("{", SOURCE.indexOf(")", fn));
    let depth = 0;
    for (let i = open; i < SOURCE.length; i++) {
      if (SOURCE[i] === "{") depth++;
      else if (SOURCE[i] === "}" && --depth === 0) return SOURCE.slice(fn, i + 1);
    }
  }
  const line = SOURCE.match(new RegExp(`^\\s*const ${name} = .*;$`, "m"))?.[0];
  if (!line) throw new Error(`no ${name} in fill.js`);
  return line.trim();
}

type Rules = {
  numberAnswer: (t: string) => string;
  numberIn: (t: string, prompt: string) => string;
  dateAnswer: (t: string) => string;
  pickOne: (a: string, labels: string[]) => number;
  placeOf: (t: string) => string | null;
  placeName: (t: string) => string | null;
  pickOptions: (c: string, o: string[]) => string[];
  pickRadio: (c: string, o: string[]) => string[];
  checksBox: (a: string) => boolean;
  answersBox: (a: string) => boolean;
};
const NAMES = ["norm", "startsWord", "compact", "sameText", "placeOf", "placeName", "pickOptions", "checksBox", "answersBox", "inRange", "degreeOf", "degreeOption", "sameMeaning", "listedIn", "cityKey", "cityOption", "consentOption", "pickOne", "pickRadio", "numberAnswer", "numberIn", "dateAnswer"];
const ext = new Function(`${NAMES.map(grab).join("\n")}\nreturn { numberAnswer, numberIn, dateAnswer, pickOne, pickOptions, pickRadio, checksBox, answersBox, placeOf, placeName };`)() as Rules;

describe("fill.js answer rules match the worker's (#1541)", () => {
  it("reads the same number", () => {
    for (const t of ["$165,000", "$165k", "165K", "$120-150k", "120 - 150k", "100 to 120k", "$1.5M", "1.2m", "$95.50", "12", "5+ years", "Over a decade", "", "$1,200,000", "150k-180k", "about 2,000 hours", "$120 K", "$120 K - $150 K", "165 thousand", "1.2 million", "5 m", "5 months", "2 Months", "120 TO 150K", "€90.000", "90.000,00 €", "1.250.000", "$2.300K", "150 000 €", "CHF 150'000", "1\u00a0250\u00a0000", "150 000,00 €", "12 3456", "CHF 150’000", "1’250’000", "€ 90.000,-", "90.000,-- EUR", "150 000,- €", "it’s 5 years", "Between 150 and 170k", "150 and 170k", "5 years and 3 months", "1,2 Mio", "1.2 mil", "$1.2MM", "25 lakh", "30L", "25-30 lakh", "1.5 crore", "5 l", "5 mm", "3 miles", "Mid 170s", "Low 200s", "$180s", "high $90s", "late 20s", "1990s", "$120-150,000", "$120 - $150,000", "150 to 180,000", "5 - 10 years", "2 to 3", "5 to 10,000", "Eight years", "twenty-five", "Twenty five years", "five to ten years", "one hundred fifty thousand", "None", "Fifty k", "Two and a half years", "2½ years", "8 1/2 years", "1-1/2 years", "1/2 year", "1/2/2027", "half a year", "a decade", "A dozen years", "half a dozen", "two decades", "half a million", "Dozens of projects", "decades of experience", "3.857", "GPA 3.750", "3.900 / 4.000", "€5.000", "5.000,00", "90.000", "5.000 euros"])
      expect(ext.numberAnswer(t), t).toBe(numberAnswer(t));
  });

  it("reads the same number in the unit the question asks (#2311)", () => {
    const prompts = ["How many years of experience do you have with Figma?", "Months of experience", "Notice period (weeks)", "Notice period (days)", "Expected salary per month", "How many hours per week can you work?", ""];
    for (const t of ["18 months", "6 mos", "2 years", "3 weeks", "1 year", "$12,500 a month", "40 hours a week", "150k per year", "5 years and 3 months", "Eight months", "A year and a half", "About a year", "Less than a year", "8 years, 6 months", "one year and six months", "8 yrs 6 mos", "half a year", "$5,000 a month", "a month and a half", "Since 2016", "Since March 2019", "Started in 2016", "10 years (since 2016)", "2016", "From 2016 to 2020", "from 2016 until 2019", "Started in 2016, left in 2019", "From March 2016 to September 2019", "From 2016-2020", "From 2020 to 2016", "Since 2016, with a 2 year break", "Less than 1 year", "less than one year", "Under 1 month", "5 years, less than 1 year in management", "Immediately", "ASAP", "None", "No notice", "Not immediately"])
      for (const p of prompts) expect(ext.numberIn(t, p), `${t} | ${p}`).toBe(numberIn(t, p));
  });

  it("reads the same date", () => {
    for (const t of [
      "January 2027",
      "Jan. 2027",
      "01/2027",
      "2027-01",
      "market 2026",
      "12/01/2026",
      "12-01-2026",
      "2026-12-01",
      "2026/12/1",
      "12/15/26",
      "December 1, 2026",
      "1-Dec-2026",
      "1st of December 2026",
      "2026.12.01",
      "01.12.2026",
      "31.02.2026",
      "Dec. 1st, 2026",
      "Sept 3 2026",
      "1 Dec 2026",
      "3rd March, 2027",
      "2026-02-30",
      "02/29/2028",
      "02/29/2027",
      "13/01/2026",
      "15/01/2027",
      "31-12-2026",
      "15/13/2027",
      "Dec-2026",
      "December-2026",
      "2026-12-01T09:00:00Z",
      "Two weeks after an offer",
      "Two weeks from today",
      "A month from now",
      "Not immediately; I need 4 weeks notice",
      "Dec 1",
      "1 December",
      "the 1st of December",
      "Jan 5",
      "Feb 30",
      "I may start in 2 weeks",
      "May 2 weeks after an offer",
      "ASAP",
      "As soon as possible",
      "Immediately",
      "Available now",
      "Tomorrow",
      "2 weeks",
      "two-week notice",
      "2-3 weeks",
      "a couple of weeks",
      "1 month notice",
      "Three months after signing",
      "Next month",
      "5 years in marketing",
      "6 months of experience",
      "Open to discuss",
      "Feb 29",
      "Next Monday",
      "This Thursday",
      "End of the week",
      "End of the month",
      "Mid-January",
      "End of January 2027",
      "Early December",
      "Available in March",
      "A fortnight",
      "12/15",
      "15/1",
      "24/7",
      "Maybe later",
      // #2088
      "Q1 2027",
      "End of Q1",
      "Next quarter",
      "Early 2027",
      "Next year",
      "Summer",
      "Next winter",
      "Winter 2027",
      "After the holidays",
      "After Christmas",
      "In the new year",
      "End of next month",
      "Since 2019",
      // #2433
      "Second week of January",
      "the 4th week of January",
      "Last week of February 2027",
      "First week of March 2027",
      "",
    ])
      expect(ext.dateAnswer(t), t).toBe(dateAnswer(t));
  });

  // One test per list: the whole cross product in one test ran past the 5 s limit under coverage in CI (#2695).
  describe("picks the same dropdown option", () => {
    const lists = [
      ["Yes", "No", "None of the above"],
      ["Full-time", "Part-time", "Contract"],
      ["On-site", "Hybrid", "Remote"],
      ["Yes – I am authorized", "No – I am not authorized"],
      ["I don’t wish to answer", "Woman", "Man"],
      ["Yes*", "No*"],
      ["", "Select…", "Bachelor's", "Master's"],
      ["LinkedIn", "Company website", "Referral from an employee"],
      ["Less than 1 year", "1-2 years", "3-5 years", "6-10 years", "10+ years"],
      ["0-1", "1-2", "1.5", "12+"],
      ["United States", "United Kingdom", "Ukraine", "Australia", "India"],
      ["USA", "UK", "Canada"],
      ["New Jersey", "New York", "Nevada", "Indiana", "District of Columbia"],
      ["NY", "NJ", "IN", "DC"],
      ["0-2 years", "3-5 years", "6-9 years", "10 or more years"],
      ["Less than 1 year", "1 to 5 years", "6 to 10 years", "More than 10 years"],
      ["Immediately", "1-2 weeks", "1 month", "Up to 3 months"],
      ["Under $100,000", "$100,000 - $149,999", "$150,000 - $199,999", "$200,000 or more"],
      ["$100k-$125k", "$125k-$150k", "$150k-$175k", "$175k+"],
      ["$40-$50 per hour", "$51-$70 per hour", "$71+ per hour"],
      ["1 year or less", "2-4 years", "5+ years"],
      ["$100,000 or less", "$100,001 - $150,000", "$150,001 and above"],
      ["£50,000 - £74,999", "£75,000 - £99,999", "£100,000+"],
      ["€50.000 - €69.999", "€70.000 - €89.999", "€90.000+"],
      ["C$100k-C$125k", "CA$125,000+", "$100,000 - $149,999"],
      ["<1 year", "1-2 years", "3+ years"],
      ["1-4 years", "5-9 years", "10 years or more"],
      ["Junior (0-3 years)", "Mid (4-7 years)", "Senior (8+ years)"],
      ["0-25%", "26-50%", "51-75%", "76-100%"],
      ["0%", "Up to 25%", "Up to 50%", "More than 50%"],
      ["Up to 1 year", "Up to 3 years", "Over 3 years"],
      ["Less than 1 year", "1-3 years", "3-5 years", "5-10 years", "10+ years"],
      ["Less than one year", "One to three years", "Three to five years", "Five or more years"],
      ["Zero to two years", "Three to nine years", "Ten or more years"],
      ["0-1 years", "1-3 years", "3-5 years", "5+ years"],
      ["Less than 6 months", "6-18 months", "2+ years"],
      ["Less than a year", "1-3 years", "3-5 years", "5+ years"],
      ["Under a year", "A year or two", "2+ years"],
      ["Less than an hour", "1-2 hours"],
      ["High school", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate"],
      ["Bachelors", "Masters", "No degree", "Degree"],
      ["High School or equivalent", "Associate Degree", "Bachelor's Degree", "Post-secondary certificate"],
      ["High School Diploma / GED", "Associate's", "Bachelor's"],
      ["Bachelor's", "Master's", "Doctorate (PhD)"],
      ["BS/BA", "MS/MA", "PhD"],
      ["B.Sc.", "M.Sc.", "Ph.D."],
      ["Bachelor of Arts", "Bachelor of Science", "Master", "PhD"],
      ["Some college", "Bachelor's", "Master's student", "Doctorate"],
      ["MA", "MS", "NY"],
      ["1 week", "2 weeks", "1 month"],
      ["7 days", "14 days", "30 days"],
      ["Immediately", "2 weeks", "1 month", "2 months"],
      ["30 days", "60 days", "90 days"],
      ["Immediately", "1-2 weeks", "3-4 weeks"],
      ["Immediately", "Within 2 weeks", "Within a month"],
      ["Immediately", "Within two weeks", "Within one month"],
      ["ASAP", "Within 2 weeks", "Within a month"],
      ["Available immediately", "In 2 weeks", "In 1 month"],
      ["Immediate", "2 weeks", "1 month"],
      ["As soon as possible", "Now", "2 weeks"],
      ["Fully Remote", "Hybrid", "In office"],
      ["100% remote", "Hybrid", "On-site"],
      ["Work from home", "Hybrid", "Office"],
      ["In-person", "Hybrid", "Remote"],
      ["Remote only", "Remote (US)", "On-site"],
      ["Job board (LinkedIn, Indeed, etc.)", "Referral", "Company website"],
      ["Online job board (e.g. Indeed, Glassdoor)", "Social media (LinkedIn/Twitter)", "Other (please specify)"],
      ["Job board (LinkedIn, Indeed)", "Social media (LinkedIn, Twitter)"],
      ["Yes", "No", "I don't wish to answer"],
      ["He/him", "She/her", "Decline to self-identify"],
      ["Yes", "Decline to answer", "Prefer not to say"],
      ["Y", "N"],
      ["True", "False"],
      ["I agree", "I do not agree"],
      ["Agree", "Disagree"],
      ["I accept", "I don’t accept"],
      ["Accept", "Decline"],
      ["I consent.", "I do not consent."],
      ["I agree to receive texts about other jobs", "Not now"],
      ["I consent to Deliveroo retaining my CV", "I do not consent"],
      ["I acknowledge", "I do not acknowledge"],
      ["I understand the role is on-site", "I do not understand"],
      ["I agree to the terms", "I agree to receive texts", "I do not agree"],
      ["I have read and agree", "I do not agree"],
      ["I have read and understood the privacy policy", "No"],
      ["I have read and agree", "I agree to receive texts", "No"],
      ["Oui", "Non"],
      ["Ja", "Nein"],
      ["Sí", "No"],
      ["Sim", "Não"],
      ["Ja", "Nee"],
      ["Nie", "Tak"],
      ["Yearly", "Never", "N/A"],
      ["London, England, United Kingdom", "London, Ontario, Canada", "London, Kentucky, United States"],
      ["No, I will not require sponsorship", "No, but I will in the future", "Yes"],
    ];
    const answers = ["USA", "US", "U.S.", "us", "United States of America", "UK", "United Kingdom", "NY", "New York", "IN", "in", "Washington, D.C.", "No", "None", "Yes", "Full time", "Onsite", "Yes - I am authorized", "Yes—I am authorized", "I don't wish to answer", "yes", "Bachelors", "Masters", "Referral", "LinkedIn profile", "Something else", "12 years", "12", "15", "1 - 2 years", "3–5 years", "7", "7 years", "0.5", "10", "11 years of experience", "2 weeks", "2 months", "7+ years", "$150,000", "150000", "$160k", "$160,000 per year", "USD 95,000", "$60/hour", "$60", "1", "$80,000", "3", "£80,000", "80000 GBP", "€75.000", "75.000,00 €", "EUR 75,000", "C$110,000", "130000 CAD", "US$120,000", "1.5", "Less than 1 year", "<1 year", "More than 10 years", "10+ years", "3 to 5 years", "6 to 10 years", "1 year or less", "50%", "50 %", "50 percent", "25%", "0%", "60%", "15+ years", "12-15 years", "At least 12 years", "1-2 years", "about 4 years", "~4 years", "Approx. 7 years", "4 years approx.", "7 years or so", "About $150,000", "nearly 5 years", "Two years", "twenty-five", "One", "No one", "6 months", "18 months", "24 months", "26 weeks", "180 days", "Less than a year", "A year", "$150,000 a year", "an hour", "Bachelor's degree", "Master's Degree", "Degree", "PhD", "Ph.D.", "Doctorate", "MBA", "PhD candidate", "Master's", "No degree", "Associate's degree", "Associate of Arts", "AA", "High school diploma", "GED", "Secondary school", "Some high school", "Post-secondary", "14 days", "10 days", "30 days", "60 days", "45 days", "1 month", "1 week", "3 weeks", "London", "London, Ontario", "No, I will not", "ON", "Ontario", "Québec", "Immediately", "ASAP", "A.S.A.P.", "As soon as possible", "Right away", "Now", "Remote", "On-site", "In office", "Hybrid", "LinkedIn", "Indeed", "Glassdoor", "Twitter", "Other", "etc.", "Prefer not to say", "I’d rather not say", "Decline", "Prefer not to relocate", ""];
    it.each(lists.map((labels) => [labels.join("|"), labels] as const))("in %s", (_, labels) => {
      for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
    });
  });

  it("picks the same dropdown option for a source in other words (#2683)", () => {
    const lists = [["Employee referral", "Careers page", "Job board", "Other"], ["Referral", "Company website", "LinkedIn"], ["Employee referral", "Friend referral", "Company careers page"], ["Agency referral", "Our website", "Other"]];
    const answers = ["Referral", "Employee referral", "Referred by an employee", "Friend referral", "Company website", "Careers page", "Our website", "Company's website", "Website", "LinkedIn", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option for a US citizen in other words (#2720)", () => {
    const lists = [["U.S. Citizen", "Green card holder", "Visa holder"], ["Citizen of the United States", "Permanent resident"], ["U.S. Citizen", "U.S. Citizen or Permanent Resident", "Other"], ["Non-US citizen", "Other"], ["U.S. Citizen", "Citizen of the United States"]];
    const answers = ["I am a U.S. citizen", "US Citizen", "United States citizen", "American citizen", "I'm a US citizen", "US citizenship", "Canadian citizen", "Citizen", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option for not applicable in other words (#2721)", () => {
    const lists = [["N/A", "Yes", "No"], ["Yes", "No", "Not applicable"], ["NA", "EMEA", "APAC"], ["Not applicable", "Does not apply", "Yes"], ["N / A", "Yes"]];
    const answers = ["Not applicable", "N/A", "n/a", "Does not apply", "Doesn't apply", "Not Applicable.", "NA", "No", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same option for intern, temp and perm short or long (#2745)", () => {
    const lists = [["Intern", "Full-time"], ["Full-time", "Internship"], ["Temp", "Permanent"], ["Permanent", "Temporary"], ["Temp", "Perm"], ["Permanent resident", "Citizen"], ["Temp-to-perm", "Full-time"], ["Temp", "Temp work", "Full-time"]];
    const answers = ["Internship", "Intern", "Temporary", "Temp", "Permanent", "Perm", "Permanent position", "Full-time", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option for contract work in other words (#2722)", () => {
    const lists = [["Full-time", "Part-time", "Contractor / Freelance"], ["Full-time", "Contract"], ["Full-time", "Contract or freelance"], ["Employee", "Contract - Freelance"], ["Full-time", "Contract-to-hire"], ["Contract", "Freelance", "Full-time"], ["W-2", "Contractor"]];
    const answers = ["Contract", "Contractor", "Freelance", "Freelancer", "Independent contractor", "Contract role", "1099", "Contract-to-hire", "Full-time", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("keeps a contract answer off contract-to-hire the same way (#2726)", () => {
    const lists = [["Full-time", "Part-time", "Contractor / Freelance", "Contract-to-hire"], ["Full-time", "Contract-to-hire", "Temp-to-perm"], ["Contract-to-hire", "Freelance", "Full-time"], ["Contract to perm", "Contractor"], ["Contract", "Contract-to-hire"], ["Full-time", "Temporary to Permanent"]];
    const answers = ["Contract", "Contractor", "Freelance", "Contract role", "1099", "Contract-to-hire", "Contract to hire", "Temp-to-perm", "Full-time", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same level on a numbered scale (#2731)", () => {
    const lists = [["1 - Beginner", "2 - Intermediate", "3 - Advanced", "4 - Expert"], ["1. Beginner", "2. Intermediate", "3. Advanced"], ["1: Basic", "2: Conversational", "3: Fluent"], ["1) Novice", "2) Proficient", "3) Expert"], ["Beginner", "2 - Intermediate", "4 - Expert"], ["1 – Beginner", "2 – Intermediate"]];
    const answers = ["Expert", "advanced", "Advanced", "Fluent", "Intermediate", "Beginner", "4", "2", "Master", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same level on a numbered scale past a placeholder (#2735)", () => {
    const levels = ["1 - Beginner", "2 - Intermediate", "3 - Advanced", "4 - Expert"];
    const lists = [["Select...", ...levels], ["", ...levels], ["Please select", ...levels], ["-- Select --", ...levels], ["Choose one", ...levels], ["Select...", "1. Beginner", "2. Intermediate", "3. Advanced"], ["Select...", "1: Basic", "2: Conversational", "3: Fluent"], ["Select...", "1) Novice", "2) Proficient", "3) Expert"], ["Select...", "4 - Expert"], ["Select...", "Beginner", "2 - Intermediate", "4 - Expert"]];
    const answers = ["Expert", "advanced", "Advanced", "Fluent", "Intermediate", "Beginner", "4", "Master", "Select...", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same option with or without accents (#2737)", () => {
    const lists = [["Rio de Janeiro, Brazil", "São Paulo, Brazil"], ["Toronto, ON", "Montréal, QC"], ["Zürich", "Geneva"], ["Côte d’Ivoire", "Ghana"], ["Aruba", "Curaçao"], ["Montreal", "Toronto"], ["Sí", "No"], ["Malmö", "São Paulo", "Oslo"]];
    const answers = ["Sao Paulo", "São Paulo", "Montreal", "Montréal", "Zurich", "Cote d'Ivoire", "Curacao", "Si", "Sí", "No", "Malmo", "Oslo", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same option for a title word written short or long (#2744)", () => {
    const lists = [["Manager", "Director", "Vice President", "C-level"], ["Director", "VP"], ["Director", "Senior Director", "VP"], ["Junior", "Mid", "Sr.", "Lead"], ["SVP", "EVP"], ["VP of Design", "Director"], ["Jr", "Senior"]];
    const answers = ["VP", "Vice President", "Sr. Director", "Senior", "Senior Vice President", "Executive Vice President", "Junior", "VP Design", "Director", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same option with '&' or 'and' (#2739)", () => {
    const lists = [["Research & Development", "Sales & Marketing"], ["Sales and Marketing", "Research and Development"], ["Design and Research", "Engineering"], ["Arts&Design", "Media&Entertainment"], ["Research", "Development"]];
    const answers = ["Research and Development", "Research & Development", "Design & Research", "Media and Entertainment", "Sales and Marketing", "Research & Design", "Research", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same country option led by a flag or dial code (#2741)", () => {
    const lists = [["🇨🇦 Canada (+1)", "🇺🇸 United States (+1)"], ["🇬🇧 United Kingdom", "🇮🇪 Ireland"], ["+44 United Kingdom", "+1 United States"], ["(+1) United States", "(+44) United Kingdom"], ["+1 United States Minor Outlying Islands", "+44 United Kingdom"], ["3-5 years", "6+ years"]];
    const answers = ["United States", "USA", "UK", "Ireland", "Canada", "5 years", "+1", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same option for a city written another way (#2733)", () => {
    const lists = [["New York City", "San Francisco"], ["NYC", "SF", "LA"], ["NYC", "SF Bay Area"], ["New York, NY", "Chicago, IL"], ["Saint Louis", "Kansas City"], ["Greater Boston Area", "Remote"], ["New York City", "NYC"], ["Portland, OR", "Portland, ME"], ["Los Angeles", "Louisiana"], ["Yes, immediately", "No"], ["Austin (Hybrid)", "Dallas (Hybrid)"]];
    const answers = ["New York, NY", "New York", "NYC", "San Francisco, CA", "SF", "New York City", "St. Louis, MO", "Boston, MA", "Portland", "LA", "Bay Area", "Newark, NJ", "Yes, but not now", "Austin, TX", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option for a named degree (#2682)", () => {
    const lists = [["Bachelor's Degree", "Master's Degree", "Doctorate"], ["BS/BA", "MS/MA", "PhD"], ["Bachelor's", "MBA", "Master's", "PhD"], ["Bachelor's", "MFA", "PhD"], ["MA", "MS", "NY"]];
    const answers = ["MBA", "MFA", "M.F.A.", "BFA", "B.Eng.", "MEng", "MPH", "EdD", "JD", "MD", "MBA candidate", "BFA and MFA", "Master's degree", "March", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option for a US time zone (#2640)", () => {
    const lists = [["Pacific Time (PT)", "Mountain Time (MT)", "Central Time (CT)", "Eastern Time (ET)"], ["PST", "CST", "EST", "AKST", "HST"], ["(GMT-05:00) Eastern Time (US & Canada)", "(GMT-08:00) Pacific Time (US & Canada)"], ["Eastern (UTC-5)", "Pacific (UTC-8)", "US/Central"], ["EST", "EDT", "PST"], ["Connecticut", "New York"]];
    const answers = ["ET", "EST", "Eastern", "Eastern Time", "Eastern Time (ET)", "America/New_York", "Pacific", "PT", "Central Standard Time", "Hawaii", "Alaska", "US/Mountain", "MT", "CT", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option for a city whose name another continues (#2639)", () => {
    const lists = [["New York, NY", "New York Mills, MN"], ["Paris Hilton Hotels", "Paris, France"], ["Austin Peay", "Austin (TX)", "Austin - Texas"], ["Portland, OR", "Portland, ME", "Portland Heights"], ["London, England, United Kingdom", "London, Ontario, Canada"]];
    const answers = ["New York", "Paris", "Austin", "Portland", "New York Mills", "York", "London", "London, Ontario", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("picks the same dropdown option beside a slash (#2638)", () => {
    const lists = [["US Citizen", "Green Card Holder / Permanent Resident", "H1B"], ["U.S. Citizen/Permanent Resident", "Visa holder"], ["Citizen / Permanent Resident", "Asylee / Permanent Resident"], ["1/2 time", "Full time"]];
    const answers = ["Permanent resident", "Permanent Resident.", "Green card holder", "Citizen", "Asylee", "U.S. Citizen", "Visa", "1/2", "2", "No", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickOne(a, labels), `${a} in ${labels.join("|")}`).toBe(pickOne(a, labels));
  });

  it("reads the same place names (#2032)", () => {
    for (const t of ["USA", "U.S.A.", "Usa", "us", "The Netherlands", "Korea, Republic of", "NY", "ny", "Me", "ME", "Washington, D.C.", "District of Columbia", "Paris", "", "GB", "ON", "on", "QC", "Québec", "NL", "PEI", "Newfoundland and Labrador"]) {
      expect(ext.placeOf(t), t).toBe(placeOf(t));
      expect(ext.placeName(t), t).toBe(placeName(t));
    }
  });

  it("picks the same radio in a named group, other words included (#2727)", () => {
    const lists = [
      ["Available immediately", "In 2 weeks", "In 1 month"],
      ["Fully remote", "Hybrid", "In office"],
      ["Eastern Time", "Central Time", "Pacific Time"],
      ["Yes", "No", "I don't wish to answer"],
      ["Male", "Female", "Decline to self-identify"],
      ["Employee referral", "Careers page", "Job board", "Other"],
      ["U.S. Citizen", "Green card holder", "Visa holder"],
      ["Yes", "No", "Not applicable"],
      ["Full-time", "Part-time", "Contractor / Freelance"],
      ["No", "None of the above"],
    ];
    const answers = ["ASAP", "Immediately", "Remote", "On-site", "ET", "Prefer not to say", "Referral", "Company website", "US citizen", "N/A", "Freelance", "No", "None", "Nothing here\nYes", "Nothing\nASAP\nRemote", ""];
    for (const labels of lists) for (const a of answers) expect(ext.pickRadio(a, labels), `${a} in ${labels.join("|")}`).toEqual(pickRadio(a, labels));
    expect(ext.pickRadio("Free text\nSecond line", [])).toEqual(pickRadio("Free text\nSecond line", []));
  });

  it("ticks the same boxes on a select-all question", () => {
    const options = ["Figma", "Sketch", "Adobe Creative Suite", "Full-time", "No", "None of the above", "On-site (Boston)"];
    for (const c of ["Figma\nAdobe", "None", "No", "Full time\nSketch", "figma\nFIGMA", "Nothing here", "", "Adobe Creative Suite (Photoshop, Illustrator)", "Fulltime", "On site"])
      expect(ext.pickOptions(c, options), c).toEqual(pickOptions(c, options));
    expect(ext.pickOptions("Free text\nSecond line", [])).toEqual(pickOptions("Free text\nSecond line", []));
  });

  it("reads a checkbox answer the same way", () => {
    for (const a of [
      "Yes",
      "yes, I agree",
      "I agree*",
      "Agreed",
      "I acknowledge",
      "I have read and agree",
      "I’ve read and understood",
      "Read and agreed",
      "I hereby certify",
      "I authorise",
      "Understood",
      "No",
      "false",
      "I do not agree",
      "",
      "https://linkedin.com/in/pat",
      "  YES  ",
    ]) {
      expect(ext.checksBox(a), a).toBe(checksBox(a));
      expect(ext.answersBox(a), a).toBe(answersBox(a));
    }
  });

  // A DOM rule too: the phone's own Country picker, read the same way by both, whatever mark its label carries (#2697).
  it("finds the same phone country picker", () => {
    const labels = ["Country", "Country *", "Country*", "Country ✱", "Country (required)", "Country (Optional)", "country", "Country of residence", "Country (of residence)", "Phone country"];
    const phones = [`<label for="p">Phone</label><input id="p">`, `<input id="p" type="tel">`, `<label for="p">Mobile phone *</label><input id="p">`, `<label for="p">Email</label><input id="p">`];
    for (const label of labels)
      for (const phone of phones)
        for (const html of [
          `<label for="c">${label}</label><input id="c" role="combobox">${phone}`,
          `${phone}<label for="c">${label}</label><select id="c"></select>`,
          // A required phone on Greenhouse: react-select's hidden required input sits between the picker and the number (#2699).
          `<label for="c">${label}</label><input id="c" role="combobox"><input required tabindex="-1" aria-hidden="true" class="requiredInput">${phone}`,
        ]) {
          const w = new JSDOM(`<!doctype html><body><form>${html}</form></body>`, { runScripts: "outside-only" }).window;
          const extPicker = w.eval(`(() => { ${["norm", "bare", "ownText", "labelOf", "isPhoneCountry"].map(grab).join("\n")}\nreturn isPhoneCountry; })()`) as (e: Element) => boolean;
          const el = w.document.getElementById("c")!;
          expect(extPicker(el), html).toBe(isPhoneCountry(el));
        }
  });
});
