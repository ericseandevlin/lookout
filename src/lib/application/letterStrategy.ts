import type { PersonalStory } from "@/lib/db/schema";
import type { StoryTheme } from "./stories";

/**
 * Cover letter strategies (#738): three ways to write a short letter. Lookout suggests one for the
 * role and writes all three once (#1484), so a switch shows the stored letter with no model call.
 */

export const LETTER_STRATEGIES = ["proof", "match", "why"] as const;
export type LetterStrategy = (typeof LETTER_STRATEGIES)[number];

export const STRATEGY: Record<LetterStrategy, { label: string; blurb: string; rule: string }> = {
  proof: {
    label: "Lead with proof",
    blurb: "Opens with your strongest result for this role, then one more example.",
    rule: "Cover letter strategy: lead with proof. The first sentence names the role and the single strongest result that shows the person fits it. One short paragraph with one more example that matches the posting's main ask. One closing line.",
  },
  match: {
    label: "Match the asks",
    blurb: "Takes the two or three things the posting asks for most and answers each with your work.",
    rule: "Cover letter strategy: match the asks. One opening sentence naming the role. Then the two or three things the posting asks for most, each answered by one sentence of the person's matching work. One closing line.",
  },
  why: {
    label: "Why this team",
    blurb: "Opens with why this company, from one of your stories, then the proof.",
    rule: "Cover letter strategy: why this team. Open with one line on why this company: from a personal story that truly fits (see the opening rule), else from what the posting says the team does, never an invented connection. Then the role and the strongest proof, one example, and one closing line.",
  },
};

const SENIOR = /\b(senior|sr\.?|principal|lead|head|director|vp|vice president|manager|chief)\b/i;
// "Staff" is a senior rung on the engineering, design and research ladders, but "Staff Accountant", "Staff Nurse" and
// "Staff Writer" are often entry level (#2421).
const STAFF_LADDER = /\bstaff\b.*\b(?:engineer\w*|design\w*|scientists?|architects?|developers?|researchers?|product|swe|sre|ml|data)\b/i;
const senior = (title: string) => SENIOR.test(title) || STAFF_LADDER.test(title);

// Posting words that show a company works in a story's theme.
const THEME_WORDS: Partial<Record<StoryTheme, RegExp>> = {
  health: /\b(health|healthcare|patients?|care|clinical|medical|wellness|hospitals?)\b/gi,
  education: /\b(education|students?|learners?|learning|teachers?|schools?)\b/gi,
  finance: /\b(financ\w*|banking|payments?|money|savings|invest(?:ing|ments?|ors?)?)\b/gi,
  accessibility: /\b(accessib\w*|disabilit\w*|assistive|inclusive)\b/gi,
  entertainment: /\b(entertainment|games?|gaming|music|film|streaming|media)\b/gi,
  family: /\b(famil(?:y|ies)|parents?|children|kids|caregiv\w*)\b/gi,
  community: /\b(communit\w*|nonprofit|civic|neighbou?rhoods?|volunteer\w*)\b/gi,
};

// Benefits and tech phrases that use theme words but say nothing about what the company does (#856).
const NOT_THEME = [
  // The equal opportunity notice names "disability" and an "inclusive workplace" in nearly every US posting (#2420). A
  // sentence that reads as that notice or as an accommodation offer drops whole, so it says nothing about the company's work.
  /[^.!?\n]*\b(?:equal (?:employment )?opportunit\w*|discriminat\w*|affirmative action|without regard to|on the basis of|regardless of (?:race|age|sex|gender|religion|colou?r|national)|protected (?:veterans?|class|status|characteristics?)|veteran status|reasonable accommodations?|request (?:an? )?accommodations?)\b[^.!?\n]*[.!?]?/gi,
  /\binclusive\s+(?:workplace|work environment|environment|culture|team|employer|hiring)\b/gi,
  // Perks that name a theme (#2394): "family health coverage" and "family-forming benefits" (before the health plans below
  // take "health coverage" and leave "family"), "tuition reimbursement for continued education", "education assistance",
  // "financial wellness program", "employer-paid health care", "streaming stipend", "game nights".
  /\bfamily\s+(?:(?:health|medical|dental)\s+)?(?:coverage|plans?|benefits?|insurance)\b/gi,
  /\bfamily[- ]forming\b/gi,
  /\btuition\s+(?:reimbursement|assistance|support)(?:\s+for\s+(?:continued|continuing|further)\s+education)?\b/gi,
  /\beducation(?:al)?\s+(?:assistance|reimbursements?|stipends?|budgets?|allowances?|benefits?)(?:\s+programs?)?\b/gi,
  /\bfinancial\s+(?:wellness|well-being|wellbeing)\b|\bfinancial\s+(?:planning|coaching)\s+(?:support|benefits?|stipends?|programs?|resources)\b/gi,
  /\b(?:employer|company|fully)[- ](?:paid|covered|sponsored)\s+(?:health|medical)\s*care\b/gi,
  /\b(?:streaming|gaming|game|music)\s+(?:stipends?|subscriptions?|allowances?|nights?)\b/gi,
  // A list with a comma before its last item counts too: "health, dental, and vision coverage" (#2394).
  /\b(?:health|healthcare|medical|dental|vision|life|disability|wellness|well-being|wellbeing)(?:\s*(?:,\s*(?:and|&)|,|and|&|\/)\s*(?:health|healthcare|medical|dental|vision|life|disability))*(?:\s+care)?\s+(?:insurance|plans?|benefits?|coverage|savings|accounts?|stipends?|programs?|reimbursements?|days?|allowances?|perks?)\b/gi,
  /\b(?:medical|dental|vision)\s*(?:,\s*(?:and|&)|,|and|&|\/)\s*(?:dental|vision|medical)\b/gi,
  // "Dental care" is a benefit; "health care" and "medical care" are what a company does unless a plan word follows (#1985).
  /\b(?:dental|vision|eye)\s+care\b/gi,
  /\b(?:health|wellness)\s+(?:and|&)\s+(?:wellness|wellbeing|well-being|fitness)\b/gi,
  /\b(?:hsa|fsa|health savings|flexible spending)\b/gi,
  /\b(?:machine|deep|reinforcement|federated|statistical)\s+learning\b/gi,
  /\blearning\s+(?:and|&)\s+development\b/gi,
  /\blearning\s+(?:budgets?|stipends?|allowances?)\b/gi,
  /\bcontinuous learning\b/gi,
  /\bsocial media\b/gi,
  // "Familiarity with", "investigate", "streaming APIs" and "media queries" are tech words (#1496).
  /\bmedia\s+quer(?:y|ies)\b/gi,
  /\bstreaming\s+(?:data|pipelines?|apis?|analytics|systems?|jobs?|ingestion)\b/gi,
  /\b(?:kafka|event|data|log|real-?time)\s+streaming\b/gi,
  /\b(?:paid\s+)?(?:family|parental)\s+(?:leave|planning|medical leave)\b/gi,
  /\bfamily[- ]friendly\b/gi,
  /\binvest(?:s|ing|ed)?\s+in\s+(?:our|its|your|you|their|the growth)\b/gi,
  /\b(?:we|who|that)\s+(?:truly\s+|really\s+|deeply\s+)?care\b/gi,
  /\btake care\b/gi,
  // How well a system or an account runs, and support work, say nothing about what the company does: "platform health",
  // "service health checks", "account health", "customer care". "Public health" and "mental health" still count (#1998).
  /\b(?:platform|systems?|services?|site|code|codebase|cluster|network|infrastructure|infra|account|brand|pipeline|product|app|application|api|database|server|fleet|customer|portfolio|business|operational)\s+health\b/gi,
  /\bhealth[\s-]?(?:checks?|scores?)\b/gi,
  /\b(?:customer|client)\s+care\b/gi,
  // A company's owner and a parent in code are not family; "game-changing" and "bring your A game" are not games (#1998).
  /\bparent\s+(?:company|companies|organi[sz]ations?|brands?|group|firm|entity|components?|nodes?|elements?|class(?:es)?|process(?:es)?|tickets?|issues?|epics?)\b/gi,
  /\bgame[\s-]?(?:chang(?:ing|ers?)|plans?)\b/gi,
  /\b(?:bring|brings|bringing)\s+(?:your|their|our|his|her)\s+a[\s-]game\b/gi,
  /\bup\s+(?:your|their|our)\s+game\b/gi,
];

const themeText = (t: string) => NOT_THEME.reduce((s, re) => s.replace(re, " "), t);

/** The story that fits this posting best, if one clearly does: its theme shows up in the posting at least twice. */
export function fittingStory(stories: PersonalStory[], postingText: string) {
  const text = themeText(postingText);
  let best: { story: PersonalStory; hits: number } | null = null;
  for (const s of stories) {
    const re = THEME_WORDS[s.theme];
    const hits = re ? (text.match(re) ?? []).length : 0;
    if (hits >= 2 && (!best || hits > best.hits)) best = { story: s, hits };
  }
  return best?.story ?? null;
}

/** Lookout's pick for a role, and one line on why. */
export function suggestStrategy(posting: { title: string; text: string }, stories: PersonalStory[]): { strategy: LetterStrategy; why: string } {
  if (fittingStory(stories, posting.text)) return { strategy: "why", why: "One of your stories fits what this company does." };
  if (senior(posting.title)) return { strategy: "proof", why: "Senior roles are hired on results, so it opens with your strongest one." };
  return { strategy: "match", why: "The posting lists clear asks, so it answers them one by one." };
}

export const isStrategy = (s: unknown): s is LetterStrategy => typeof s === "string" && (LETTER_STRATEGIES as readonly string[]).includes(s);

/** One strategy's letter, kept so a switch needs no model call (#1484). */
export type LetterDraft = { content: string; note: string; sources: string[]; question: string | null; author: "ai" | "user" };

/**
 * A cover letter item's three letters (#1484). `current` is the strategy its latest version was written with.
 * `gen` names one round of drafting; background work from an older round never writes over a newer one.
 * `writing` is set while the other strategies are still being written.
 */
export type LetterSet = {
  current: LetterStrategy;
  gen: string;
  drafts: Partial<Record<LetterStrategy, LetterDraft>>;
  writing?: string;
  /** What the stored letters were written from beyond the resume and posting: experience notes and shareable facts (#2349). */
  basis?: string;
};

/** Background drafts older than this count as failed, so the review page writes them again. */
export const WRITING_MS = 5 * 60_000;

export const isWriting = (set: LetterSet | undefined, now = Date.now()) => !!set?.writing && now - Date.parse(set.writing) < WRITING_MS;

/** What the strategy buttons need for one letter: the current pick, which are stored, and whether more are on the way. */
export function letterButtons(set: LetterSet | undefined, fallback: LetterStrategy | null, now = Date.now()) {
  return {
    strategy: set?.current ?? fallback,
    ready: LETTER_STRATEGIES.filter((s) => !!set?.drafts[s]),
    writing: isWriting(set, now),
  };
}
