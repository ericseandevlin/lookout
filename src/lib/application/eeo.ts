import { answerKeys, sameOptions } from "./saved";

/**
 * Voluntary EEO questions (#122). The person's answers live only in their profile, encrypted, and
 * are used only with their consent. Matching to each form's wording is plain code: these answers
 * never reach an AI model. Where no option matches, Lookout asks once and remembers that wording.
 */

export const EEO_CATEGORIES = ["gender", "transgender", "orientation", "race", "hispanic", "veteran", "disability"] as const;
export type EeoCategory = (typeof EEO_CATEGORIES)[number];

export type EeoProfile = {
  /** One answer per category, from EEO_CHOICES. */
  answers: Partial<Record<EeoCategory, string>>;
  /** Exact form wording -> the option the person picked there (answerKey of the question). */
  exact: Record<string, string>;
};

export const emptyEeo = (): EeoProfile => ({ answers: {}, exact: {} });

export const DECLINE = "Decline to self-identify";

/** What the profile offers per category. Forms word these many ways; matching handles that. */
export const EEO_CHOICES: Record<EeoCategory, { label: string; choices: string[] }> = {
  gender: { label: "Gender", choices: ["Woman", "Man", "Non-binary", DECLINE] },
  transgender: { label: "Transgender", choices: ["No", "Yes", DECLINE] },
  orientation: { label: "Sexual orientation", choices: ["Heterosexual or straight", "Gay", "Lesbian", "Bisexual or pansexual", "Queer", "Asexual", DECLINE] },
  race: {
    label: "Race or ethnicity",
    choices: ["American Indian or Alaska Native", "Asian", "Black or African American", "Hispanic or Latino", "Middle Eastern or North African", "Native Hawaiian or Pacific Islander", "White", "Two or more races", DECLINE],
  },
  hispanic: { label: "Hispanic or Latino", choices: ["No", "Yes", DECLINE] },
  veteran: { label: "Veteran status", choices: ["Not a veteran", "Veteran", DECLINE] },
  disability: { label: "Disability", choices: ["No", "Yes", DECLINE] },
};

const KIN = String.raw`(?:family(?: members?)?|relatives?|partners?|spouses?|husband|wife|parents?|guardians?|child(?:ren)?|sons?|daughters?|siblings?|brothers?|sisters?|household)`;
const OTHER_PERSON = new RegExp(
  String.raw`\b(?:your|any|a) ${KIN}\b|\banyone in your\b|\b${KIN} (?:of|to|for)\b|\bcaregiver\b|\b(?:someone|somebody|anyone|another person) (?:with|who)\b|\b(?:of|to|for) (?:a|an) (?:person|individual) (?:with|who)\b`,
  "i",
);

/** Which category a form question asks about, or null when it isn't an EEO question we know. */
export function classify(prompt: string): EeoCategory | null {
  const p = prompt.toLowerCase();
  // "Gender pronouns" and "What gender pronouns do you use?" ask pronouns, not gender: a free-text box would get "Woman"
  // (#1450). A pronoun aside in parentheses, "Gender (pronouns optional)", still leaves the gender question.
  if (/\bpronouns?\b/.test(p.replace(/\([^)]*\)/g, " "))) return null;
  // "Do you identify as LGBTQ+ (lesbian, gay, bisexual, transgender...)?" asks neither one alone; ask the person (#909).
  if (/\blgbt|\blesbian|\bgay\b|\bbisexual|\bqueer\b/.test(p) && !/sexual orientation|\bsexuality\b|\bsexual identity\b/.test(p)) return null;
  // "Transgender" among a gender question's examples, "Gender identity (e.g. woman, man, transgender)", is not the question (#929).
  const asked = p.replace(/\([^)]*\)/g, " ").replace(/\b(e\.g\.|such as|for example)[^?]*/g, " ");
  // "Transgender or non-binary?" asks more than the transgender answer: a non-binary person who is not transgender is a
  // Yes. Ask the person; their answer is kept by its wording (#2552).
  if (/transgender/.test(asked) && /non[\s-]?binary|\bgender[\s-]?(?:non[\s-]?conforming|queer|diverse|expansive|fluid)\b|\bgenderqueer\b/.test(asked)) return null;
  if (/transgender/.test(asked)) return "transgender";
  // "Which best describes your sexuality?" and "Sexual identity" ask orientation too (#2321).
  if (/sexual orientation|\bsexuality\b|\bsexual identity\b/.test(p)) return "orientation";
  // "Sex assigned at birth", "Birth sex" and "Biological sex" are not gender identity, and "Is your gender identity the
  // same as the sex you were assigned at birth?" is answered Yes or No: the gender answer must never fill them (#1681).
  if (/\bat birth\b|\bbirth sex\b|\bbiological sex\b|\bsex (?:assigned|recorded)\b/.test(p)) return null;
  // "Do you have a disability? Veterans with service-connected disabilities should also answer here." asks about
  // disability; the question is the first sentence, the rest is guidance (#973).
  const first = p.split(/(?<=[.?!])\s+/)[0];
  // "Do you need a reasonable accommodation for a disability?" asks for help, not for disability status; "discharged
  // under other than honorable conditions" and "currently serving on active duty" are not veteran status. The EEO
  // answer must never fill them: ask the person (#1512).
  if (/accommodat/.test(first)) return null;
  // A question about someone else, "Is anyone in your family a veteran?", "Is your partner a veteran?", "Are you a family
  // member of someone with a disability?", is not the person's own status: ask the person (#1746). "Are you a person with
  // a disability?" is still their own.
  if (OTHER_PERSON.test(first)) return null;
  if (/discharg|honorabl|court.?martial/.test(p)) return null;
  // Service in another country's forces, "Did you serve in the military of a country other than the United States?", is
  // not US veteran status, for a veteran or anyone else: ask the person (#1832).
  if (/\b(?:military|armed forces) of (?:a|an|any|another) (?:other |foreign )?(?:country|nation)\b|\bforeign (?:military|armed forces)\b|\bnon-?\s*u\.?\s?s\.? (?:military|armed forces)\b/.test(p)) return null;
  // "currently" only about service: "Do you currently have a disability?" is still the disability question (#1683).
  const serving = /\bcurrently (?:serving|enlisted|a member of|in the (?:military|armed forces|reserves?|national guard|service))\b/;
  if (!/veteran/.test(p) && (serving.test(p) || /\b(active duty|now serving|reservists?|national guard)\b/.test(p))) return null;
  // The first sentence names the question; the whole prompt only when it names none. "What is your gender? We do not
  // discriminate on the basis of veteran status or disability." is the gender question, not the veteran one (#2050).
  const named = topic(first);
  return named === undefined ? (topic(p) ?? null) : named;
}

/** The category a piece of question text names; null for one it names but Lookout must ask; undefined for none. */
function topic(t: string): EeoCategory | null | undefined {
  if (/disabilit/.test(t) && !/veteran|armed forces|military/.test(t)) return "disability";
  // "Are you a military spouse?" is about family, not the person's own service (#909).
  if (/veteran|armed forces|military/.test(t)) return /spouse|dependent|family member/.test(t) ? null : "veteran";
  if (/\brace\b|racial|ethnic/.test(t)) return "race";
  if (/hispanic|latin[oax]/.test(t)) return "hispanic";
  // "Sex" alone asks gender; "sexual orientation" was caught above (#816). So do "What is your sex?" and "Please select
  // your legal sex", but not "convicted of a sex offense" (#1275) or "Sex offender registry" (#1512).
  if (/gender|^\W*sex\b(?! offen)|\byour (\w+ )?sex\b(?! offen)/.test(t)) return "gender";
  return undefined;
}

// "Prefer to not answer", "Opt out", "Undisclosed" and "Not specified" decline too (#754).
const DECLINES =
  /decline|don.?t (wish|want)|do not (wish|want)|prefer not|(not to|to not) (answer|disclose|say|self)|choose not|rather not|wish not|\bno answer\b|\bopt.?out\b|undisclosed|^not (specified|declared|disclosed)\b/i;

// A bare "Mixed" or "Mixed background", as UK and Irish race lists write it, is two or more races too (#2628).
const MULTIRACIAL =
  /two or more|multi[\s-]?racial|multiple (races|ethnic)|\bbi[\s-]?racial\b|more than one (race|ethnicity)|\bmixed[\s-]+(race|ethnicity|heritage)\b|\bmixed or multiple\b|^\s*mixed(?:\s+(?:background|ethnic background|ethnic groups?))?\s*$/i;

/** How each profile choice shows up in form options. Order matters: the first option that matches wins. */
const SYNONYMS: Record<string, RegExp> = {
  // "Cisgender woman" and "Cis Man" are the same answer; "Transgender man" never is (#816).
  // A list may say "Women" and "Men" (#2258). Anchored at the start, so "Men" never matches "Women".
  // A list of single letters, "M" and "F", too: the whole option only, so a letter inside other text never counts (#2621).
  Woman: /^(cis(gender)?[\s-]*)?(wom[ae]n|female)\b|^\s*f\.?\s*$/i,
  Man: /^(cis(gender)?[\s-]*)?(m[ae]n|male)\b|^\s*m\.?\s*$/i,
  "Non-binary": /non.?binary|genderqueer/i,
  "Heterosexual or straight": /heterosexual|straight/i,
  Gay: /^gay\b/i,
  Lesbian: /lesbian/i,
  "Bisexual or pansexual": /bisexual|pansexual/i,
  Queer: /^queer\b/i,
  Asexual: /asexual/i,
  // "Native American" and "First Nations" too (#2280). "Native Hawaiian" is not one of them.
  "American Indian or Alaska Native": /american indian|native american|first nations?\b|alaska|indigenous/i,
  // Not "Southwest Asian and North African", the SWANA group (#2294).
  Asian: /(?<!south[\s-]?west )\basian\b/i,
  "Black or African American": /black|african american|of african descent/i,
  "Hispanic or Latino": /hispanic|latin/i,
  // "MENA" and "SWANA" alone too (#2294).
  "Middle Eastern or North African": /middle eastern|north african|\b(?:mena|swana)\b/i,
  "Native Hawaiian or Pacific Islander": /hawaiian|pacific islander/i,
  White: /^white\b|caucasian/i,
  // "Mixed race", "Multi-racial", "Biracial", "More than one race" and the UK's "Mixed or multiple ethnic groups" too (#2268).
  "Two or more races": MULTIRACIAL,
  // "Non-Veteran" and "Nonveteran" too, but not "Non-Protected Veteran" (#1736).
  // "Never served in the military" and "I have never served" too (#2293).
  "Not a veteran": /\bnot\b[^.]*veteran|^no\b|i am not|^\s*non[\s-]*veteran\b|\bnever served\b/i,
  Veteran: /^yes|i am a veteran|identify as one or more|protected veteran/i,
  // "I do not identify as transgender" is No and "I identify as transgender" is Yes (#2292). "I identify as cisgender" is
  // neither: Yes needs the word transgender or trans after it.
  No: /^no\b|do not have|don.?t have|^not (hispanic|latin)|^non[\s-]*(hispanic|latin)|\b(?:do not|don.?t) (?:self-)?identify as\b/i,
  Yes: /^yes\b|i have a|^(hispanic|latin)|^(?:i (?:self-)?identify as (?:an? )?)?trans(?:gender)?\b/i,
};

// Options worded as a sentence, "I identify as a woman" or "I am Asian": the answer is what follows (#1432).
const bare = (o: string) => o.replace(/^\s*i (?:(?:self-)?identify as|am)\s+(?:an?\s+)?/i, "");

// "I am a veteran, but not a protected veteran", "I identify as a veteran, just not a protected veteran", and the short
// labels "Veteran, not protected" and "Non-Protected Veteran" (#1639).
const VETERAN_NOT_PROTECTED = /\b(am|identify as) a veteran\b.*\bnot\b.*\bprotected\b|^\s*veteran\b.*\bnot\b.*\bprotected\b|\bnon-?\s*protected\s+veteran\b/i;

// "Not Hispanic or Latino", "(Non-Hispanic)", "Non Hispanic" (#662, #1736).
const NOT_HISPANIC = /\b(?:not\s+|non[\s-]*)(?:hispanic|latin)/i;

/** The form option for the person's answer, if one clearly matches. */
export function matchOption(choice: string, options: string[]): string | null {
  if (choice === DECLINE) return options.find((o) => DECLINES.test(o)) ?? null;
  const exact = options.find((o) => o.trim().toLowerCase() === choice.toLowerCase());
  if (exact) return exact;
  const re = SYNONYMS[choice];
  // "Not a veteran" must not match "I am a veteran", and the reverse: test the negative form first. "I decline to
  // self-identify as a protected veteran" is not a veteran's answer either (#1142).
  if (choice === "Veteran") {
    // "Veteran" does not say whether the person is a protected veteran. A list that offers "a veteran, just not a
    // protected veteran" asks exactly that: ask once and remember the wording rather than claim protected status (#1244).
    if (options.some((o) => !DECLINES.test(o) && VETERAN_NOT_PROTECTED.test(o))) return null;
    return options.find((o) => !DECLINES.test(o) && !SYNONYMS["Not a veteran"].test(o) && re.test(o)) ?? null;
  }
  // Workday race lists say "White (Not Hispanic or Latino)": a Hispanic person must not get one of those (#662).
  const negated = (o: string) =>
    (choice === "Hispanic or Latino" && NOT_HISPANIC.test(o)) ||
    // "I am a veteran, but not a protected veteran" and "I identify as a veteran, just not a protected veteran" hold
    // "not ... veteran" but are a veteran's answer (#961, #1003).
    (choice === "Not a veteran" && /\b(am|identify as) a veteran\b|^yes\b/i.test(o));
  const hits = re ? options.filter((o) => !DECLINES.test(o) && (re.test(o) || re.test(bare(o))) && !negated(o)) : [];
  // A race answer that fits several options ("Asian" on a list with East, South and Southeast Asian) is not a guess
  // to make: ask once and remember the exact wording (#954).
  if (hits.length > 1 && RACES.has(choice)) return null;
  // "Bisexual or pansexual" joins two identities: a form that lists Bisexual and Pansexual apart asks which, so ask the
  // person once rather than pick the first (#2412).
  if (choice === "Bisexual or pansexual" && hits.some((o) => /bisexual/i.test(o) && !/pansexual/i.test(o)) && hits.some((o) => /pansexual/i.test(o) && !/bisexual/i.test(o))) return null;
  return hits[0] ?? null;
}

const RACES = new Set(["American Indian or Alaska Native", "Asian", "Black or African American", "Hispanic or Latino", "Middle Eastern or North African", "Native Hawaiian or Pacific Islander", "White", "Two or more races"]);

// Race names other than Hispanic or Latino. A race-worded question whose options name none of them asks only Hispanic ethnicity (#805).
const RACE_NAME = new RegExp(String.raw`american indian|native american|first nations?\b|alaska|indigenous|\basian\b|black|african|middle eastern|\bmena\b|\bswana\b|hawaiian|pacific islander|\bwhite\b|caucasian|${MULTIRACIAL.source}`, "i");

/** classify, plus the options: "Ethnicity" with "Hispanic or Latino" and "Not Hispanic or Latino" is the Hispanic question. */
function categoryOf(prompt: string, options: string[]): EeoCategory | null {
  const cat = classify(prompt);
  if (cat !== "race") return cat;
  const named = options.filter((o) => !DECLINES.test(o));
  const hispanic = /hispanic|latin[oax]/i.test(prompt) || named.some((o) => /hispanic|latin/i.test(o));
  return hispanic && named.length && !named.some((o) => RACE_NAME.test(o)) ? "hispanic" : cat;
}

// A question about one kind of veteran: "Are you a disabled veteran?", "a recently separated veteran?", "an Armed Forces
// service medal veteran?". The profile says only whether the person is a veteran, so a veteran is asked once; a
// non-veteran's answer still fills it (#1832). Only a question in that form: "Disabled veteran status" and the protected
// veteran question are unchanged.
const VETERAN_KIND =
  /^\W*(?:are you|do you (?:identify|consider yourself)(?: as)?|would you describe yourself as)\s+(?:an?\s+)?(?:special\s+)?(?:disabled|recently[\s-]+separated|active[\s-]+duty\s+wartime|campaign[\s-]+badge|armed\s+forces\s+service\s+medal)\b/i;

// A gender option that also says the person is not transgender: "Cisgender woman", "Cis Man" (#2376).
const CISGENDER = /^\s*cis(gender)?\b/i;

/** The answer to fill for one EEO question: the exact wording first, then the category answer. */
export function resolve(profile: EeoProfile, prompt: string, options: string[] | null, multi = false): string | null {
  const opts = options ?? [];
  // The key from before #2085 too, when the wording ended in "Select all that apply."
  const saved = answerKeys(prompt).map((k) => profile.exact[k]).find(Boolean);
  if (saved && (!opts.length || opts.includes(saved))) return saved;
  // A remembered select-all answer ("Asian" and "White", one per line) is theirs too, not only a single option (#2076).
  const several = saved && multi ? sameOptions(saved, opts) : null;
  if (several) return several;
  const cat = categoryOf(prompt, opts);
  const choice = cat ? profile.answers[cat] : undefined;
  if (!choice) return null;
  if (cat === "veteran" && choice !== "Not a veteran" && VETERAN_KIND.test(prompt)) return null;
  if (!opts.length) return choice;
  // A combined race list says "White (Not Hispanic or Latino)": someone whose profile says Hispanic must never get one
  // of those. With nothing else that fits, ask them once instead of picking for them (#1024).
  const hispanic = cat === "race" && choice !== DECLINE && profile.answers.hispanic === "Yes";
  const hit = matchOption(choice, hispanic ? opts.filter((o) => !NOT_HISPANIC.test(o)) : opts);
  // "Cisgender woman" says the person is not transgender. Only the profile's own "No" says that; with "Yes", a decline or
  // no answer, ask once instead (#2376).
  if (cat === "gender" && hit && CISGENDER.test(hit) && profile.answers.transgender !== "No") return null;
  return hit;
}
