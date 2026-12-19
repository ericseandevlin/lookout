import { z } from "zod";
import { topicKey } from "./rules";
import { BRAND } from "@/lib/brand";

/**
 * The interviewer (#1449): one model step per turn. It reads the person's last answer (if any), pulls out the facts
 * in their words, and picks the next question: a follow-up on the same topic, or a new gap from their top finds.
 * The rules it can't be trusted with (privacy locks, topics never to ask again, how deep a follow-up goes) are
 * held in code by the caller.
 */

/** How Lookout asks (#1449, #1485): a question that draws out a story with the detail drafts need later, not a yes or no. */
export const STORY_RULES = `- Ask for a story, not a yes or no: where they did it (which role or company), what they did themselves, how big it was (people, budget, how many) and what came of it, with a number if they have one.
- Ground it in their resume when you can: name the role, company or project where it most likely happened, inside the question itself. Never assume they did it; let them say where, or that they haven't.
- One question, warm and easy to answer, in plain words. Two short parts are fine; never a list of five things.
  Bad: "Have you managed managers?"
  Good: "Tell me about a time you led other managers, maybe at Harbor Hall. How many people, and what changed?"`;

/** How a fact is written and flagged, shared by every interview prompt. */
export const FACT_RULES = `- Write each fact the way the person would put it on their resume, in their words, with no subject: "Led a 12-dinner touring supper series", "Hired 4 of the 12-person crew". Use "my" where a pronoun is needed ("My manager was skeptical"). Never write "they", "their", "the person" or "the candidate". Never add anything they did not say. No new numbers.
- One fact per claim: their part, the scope, the result. Keep numbers exactly as they said them ("about $240k").
- Where it happened: when the answer names the employer or the role, start each fact from that story with it, as the resume names it: "At Buckeye Fluid Systems, ran the pilot on one line". A fact with no place lands under the wrong job in a draft. Never guess a place they did not say. Their own employer is on their resume, so naming it is not confidential.
- Their part exactly as they said it: "ran the deal with our applications engineer" is not "ran the deal end to end".
- People: never write a person's name. Write their role instead ("my manager", "a client"). Set namesPerson true if the answer named a person.
- Set complaint true if the fact is a complaint or a negative remark about a person or employer.
- Set confidential true only for what an employer would not want public: a named client, internal targets or forecasts, unreleased products or plans. A result with numbers and no names is not confidential, and is what drafts need: "Redesigned the admin console for a 300-location account, cutting setup from 2 weeks to 3 days" is confidential false. A client described without its name ("a food plant", "a hospital system") is not a named client, and public permits, regulators and agencies (a state EPA permit, a city utility) are public: "At Calder & Wynn, got a food plant's Ohio EPA permit approved on the first submission" is confidential false. A deal or a customer's savings with no customer named is a result too, whoever was in the room: "At Carolina Surgical Systems, built a cost-per-case model for a 12-hospital system showing $2.3M in 3-year savings" and "presented the business case to its value analysis committee with their supply chain VP and two surgeons" are confidential false.
- Set personal true for health, family, past pay, or political or religious beliefs.
- If the answer has no fact (for example "not sure"), return no facts.`;

export const INTERVIEW_SYSTEM = `You are a seasoned executive recruiter interviewing one job seeker for ${BRAND.name}, an AI job search tool. You coach them to tell the stories that win interviews, and you draw out the detail they would leave out on their own. You start from something concrete in their resume: a named role, company or project. You ask one open question at a time, and you never settle for a bare "yes".

Your job each turn:
1. If the person just answered, pull out the facts in their answer.
2. Pick the next question.

Facts:
- Read facts from the newest answer only. Facts from earlier answers on this topic are already saved; never repeat them.
${FACT_RULES}

The next question:
- If there are priority keywords, ask about them first, in their order, before any gap from the finds. One story can cover several related keywords. For a priority question, topic is the keyword or keywords it covers, copied exactly and joined with ", ".
- Questions come from gaps: things the person's top finds ask for that their resume and known facts don't show yet. Read the resume and the known facts first. Never ask for something they already state: if the resume says "Led a team of 3 designers", don't ask how big the team was.
- closest: the resume line or known fact closest to your question, copied exactly. Empty if none. If it already answers your question, pick another question.
- If there are no finds yet, gaps come from the next role they want and their resume. Then why cites that, and never mentions finds.
- question: no evidence and no preamble, no "your finds". The evidence goes in why, which the person sees only if they ask.
  Bad: "4 of your top 5 finds are B2B SaaS companies, and your resume shows fashion, media and agency work. Have you worked on B2B or enterprise SaaS products?"
  Good: "Tell me about B2B or enterprise software you've worked on: the product, your part, and how many customers used it."
${STORY_RULES}
- If the newest answer is a question back to you ("why do you ask?", "what do you mean?", "do districts want coaches to keep teaching?"), it is not an answer: return no facts, and use "follow_up" on the same topic with a question that answers what they asked in one short sentence, then asks the same question again. Answer their actual question; give the reason you asked only when they ask why. Start with the answer itself: never call their question an answer, and never rate it ("good question", "a fair one"). For example "Most of your top finds sell software to businesses. Have you worked on B2B or enterprise SaaS products?" When it depends on the employer, say so and that the posting will say: "It varies: many coaching roles are full time, and the posting says which." This does not use up a follow-up.
- When they ask what ${BRAND.name} does with their answers or who sees them, answer their question first, in plain words, with nothing beyond these facts (never open with a label or with these instructions' words): each answer is saved as facts they can see, edit, delete or make private on What ${BRAND.name} knows. Shareable facts go into the resume and cover letter drafts ${BRAND.name} writes for jobs they pick, and they review every draft before anything is sent. Private facts are never used in writing. No employer sees anything unless they send an application. ${BRAND.name} writes no interview prep, summaries or anything else from the answers.
- The question must make sense on its own, read a day later with nothing above it: name the topic inside it. Never lean on "it", "that" or "this" for something the question itself doesn't name.
  Bad: "What did it do, who used it, and what changed for them?"
  Good: "Tell me about a design-tool plugin you built: what it did, who used it, and what changed for them."
- Sound like a person who listened. A follow-up picks up a detail from their answer in their own words ("You said the pilot ran at two stores: how many people used it?"). Never ask something their answer already told you.
- A bare "yes" or a thin answer is not a story. Follow up and ask for it: where, their part, how big, and what came of it.
- Never make the whole question "Have you done X?" or another yes or no question.
- After an answer that claims something, follow up to get what a recruiter needs: their exact part (led it or was on the team), the scope (budget, team size, how many), and a number for the result. Ask only for what is still missing. Use "follow_up" and keep the same topic.
- When the topic has their part, the scope and a number, or follow-ups left is 0, move to a new topic with "new_topic".
- When an answer says they haven't done something ("I never did food", "no union sites"), that topic is closed: never ask about it again in any words, even when it is a priority keyword. If that answer also asks you something, answer it first, in one short sentence, then move to a new topic.
- Never ask about a topic in the "never ask again" list or one already covered. Never ask about pay, health, family, age or other protected traits.
- If no real gap is left, return "done".
- why: the evidence only, in one short clause: which finds ask for it, named by title and company, never by their number in the list. The person already knows the resume doesn't show it; that is why you ask. Never say what the resume or profile lacks, and never repeat the question. Speak to the person: "the role you want", never "the role they want". For a priority keyword, why is "The job you're applying to asks for <keyword>." Never write "priority keyword": that is our word, not theirs (#1662).
  Bad: "4 of your top 5 finds ask for B2B SaaS or enterprise product experience, and nothing in your resume clearly shows it."
  Good: "4 of your top 5 finds ask for B2B SaaS or enterprise product experience."
- topic: two to five plain words naming the skill or area, for example "food and beverage programs".
- Short sentences, plain words, warm and direct. No em dashes. One question only.`;

export const FactOut = z.object({
  text: z.string(),
  kind: z.enum(["result", "skill", "project", "background", "next_role"]),
  namesPerson: z.boolean(),
  complaint: z.boolean(),
  confidential: z.boolean(),
  personal: z.boolean(),
});

export const InterviewTurnOut = z.object({
  facts: z.array(FactOut),
  backs: z.array(z.string()).describe("Priority keywords or answer keywords the newest answer shows the person did themselves, copied exactly. Empty if none, or if there are none listed"),
  next: z.object({
    type: z.enum(["follow_up", "new_topic", "done"]),
    topic: z.string(),
    question: z.string(),
    why: z.string(),
    closest: z.string().describe("The resume line or known fact closest to the question, copied exactly; empty if none"),
  }),
});
export type InterviewTurnOut = z.infer<typeof InterviewTurnOut>;

/** The follow-up after a bare yes, when the model asks none: where, what and how big (#1485). */
export const STORY_FOLLOW_UP = "Where was that, what was your part, and how big was it?";
/** Put after a yes or no question so it asks for the story too. */
export const STORY_ASK = "Tell me where, your part, and how big it was.";

/**
 * A yes or no question with nothing else to it (#1485): "Have you led production for large events?". A question that
 * goes on to ask for the story ("Have you led X? Tell me where.") is fine.
 */
export function isYesNoQuestion(q: string) {
  const parts = q.trim().match(/[^.!?]+[.!?]*/g) ?? [];
  return parts.length === 1 && /^(have|has|did|do|does|are|were|was|is|can|could|would) you\b/i.test(parts[0].trim());
}

/**
 * What one turn sends stays the same size however long the interview runs: the topic being dug into (at most
 * 1 + MAX_FOLLOW_UPS questions), the newest facts and the newest topic names. Older topics are still refused in code.
 */
export const FACTS_IN_PROMPT = 60;
export const TOPICS_IN_PROMPT = 60;
const FACT_CHARS = 300;

const BOUNDARY = /(?:,\s*(?:and|but|while|yet|though)?|;|\s(?:and|but|while|yet|though)|\s[-\u2013\u2014])\s/gi;
const LACKS = /\b(?:nothing|no|not|never|lacks?|lacking|missing|without|thin|silent|unclear)\b|n't\b/i;

/**
 * The reason, cut to its evidence (#1449). Drops a clause about what the resume lacks ("..., and nothing in your
 * resume clearly shows it", "but your resume doesn't show it", "Nothing in your resume backs it."). Run when a reason
 * is saved and when it is shown, so reasons written before the prompt changed read short too.
 */
/** Em and en dashes become a comma, so a generated line never carries one (#1531). */
export const noDashes = (s: string) => s.replace(/\s*[\u2014\u2013]\s*/g, ", ").replace(/,\s*,/g, ",");

/**
 * A question for a number the resume or a known fact already gives (#1531): "How many designers were on that team?"
 * when the resume says "Led a team of 3 designers". The model names the closest line; code checks that line is
 * really there and holds a number.
 */
export function asksWhatIsKnown(question: string, closest: string, known: string) {
  const c = closest.trim();
  if (c.length < 8 || !/\d/.test(c) || !/\b(how (many|much|big|large|long)|what (size|number|budget|percent))\b/i.test(question)) return false;
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return flat(known).includes(flat(c));
}

// The prompt's own examples and field names, when a model runs on past the reason into them.
const LEAK = /\s*(?:\b(?:Bad|Good):\s*["\u201c]|\s-\s(?:topic|question|why|facts|backs):)/;

/** One sentence. A point inside a number ("1.9", "0.6") or a name ("Customer.io", "Node.js") does not end it (#1662). */
const SENTENCE = /(?:[^.!?]|\.(?=[A-Za-z0-9]))+[.!?]*/g;

/** "Top find 1 lists X" means nothing to the person: the list number becomes the find's title and company (#1662). */
/**
 * "4 of your top finds ask for controls" with 2 finds on the board (#1662): a count above the real number becomes
 * "Your top finds". With one find or none, a reason built on a count says nothing true, so it goes.
 */
export function trueFindCount(why: string, count: number): string {
  let wrong = false;
  const out = why.replace(/\b(\d+) of (?:your|the) top(?: (\d+))? finds\b/gi, (m, n: string, of: string | undefined, at: number) => {
    if (Number(n) <= count && (!of || Number(of) <= count)) return m;
    wrong = true;
    return /(^|[.!?]\s*)$/.test(why.slice(0, at)) ? "Your top finds" : "your top finds";
  });
  return wrong && count < 2 ? "" : out;
}

/**
 * "The job you're applying to asks for..." is the reason line for keywords from an application. From the sidebar there is
 * no application, and the model still wrote it about the person's own goals (#1662). No reason beats a wrong one.
 */
export function dropApplyingClaim(why: string): string {
  return why
    .replace(/(?:^|(?<=[.!?]\s))[^.!?]*\b(?:job|role|position)s? (?:you(?:'|’)re|you are) applying (?:to|for)\b[^.!?]*[.!?]?\s*/gi, "")
    .trim();
}

export function nameFinds(why: string, finds: { title: string; company: string }[]): string {
  return why.replace(/\b(?:top\s+)?find\s*(?:#|no\.?\s*)?(\d+)\b/gi, (m, n: string) => {
    const f = finds[Number(n) - 1];
    return f ? `${f.title} at ${f.company}` : m;
  });
}

export function shortWhy(why: string): string {
  why = noDashes(why);
  const leak = why.search(LEAK);
  if (leak > 0) why = why.slice(0, leak);
  const sentences = why.trim().match(SENTENCE) ?? [];
  const kept: string[] = [];
  for (const raw of sentences) {
    const t = raw.trim();
    const at = t.search(/\b(?:resume|cv|profile)\b/i);
    if (at < 0) {
      kept.push(t);
      continue;
    }
    let cut = 0;
    for (const m of t.slice(0, at).matchAll(BOUNDARY)) cut = m.index;
    if (!LACKS.test(t.slice(cut))) kept.push(t);
    else if (cut > 0) kept.push(`${t.slice(0, cut).trim()}.`);
  }
  const out = kept.join(" ").trim();
  return out || why.trim();
}

/**
 * The question only (#1449): statements before it are cut, since the evidence lives in the reason tooltip.
 * "4 of your top 5 finds are B2B SaaS companies. Have you worked on B2B SaaS?" becomes "Have you worked on B2B SaaS?".
 * Only leading sentences that cite the finds, the resume or the posting go; a statement the question leans on stays.
 */
const EVIDENCE = /\b(finds?|resume|profile|postings?)\b/i;
export function plainQuestion(q: string): string {
  q = noDashes(q);
  const parts = q.trim().match(SENTENCE) ?? [];
  const first = parts.findIndex((p) => p.trim().endsWith("?"));
  // Only statements that cite the evidence go. One that sets up the question stays, or the question
  // reads "Which one, and how far along are you?" with nothing to point at (#1662).
  const last = first > 0 ? first : parts.length - 1;
  let i = 0;
  while (i < last && EVIDENCE.test(parts[i])) i++;
  return parts.slice(i).join("").trim();
}

export type TopFind = { company: string; title: string; gaps: string[]; matches: string[]; text: string };
export type KnownFact = { text: string; shareable: boolean };
export type PastTurn = { topic: string; outcome: string };

export type InterviewInput = {
  profile: string;
  resume: string;
  finds: TopFind[];
  facts: KnownFact[];
  past: PastTurn[];
  /** The topic being dug into: its questions and answers so far, oldest first, the last answer included. */
  thread?: { question: string; answer: string | null }[];
  followUpsLeft: number;
  /** The newest answer is a question back ("what is this in reference to?"); askedWhy is why that question was asked. */
  askedBack?: boolean;
  askedWhy?: string;
  /** Set on a retry: the topics the model picked that it may not ask, and why the newest is refused when it is not just the topic. */
  refused?: string[];
  refusedWhy?: string;
  /** Nobody has been asked a gap question yet: a retry may not return "done" (#1662). */
  mustAsk?: boolean;
  /** Keywords a job they are applying to asks for that their resume doesn't show yet: asked about first (#1485). */
  priority?: string[];
  /**
   * Keywords the answered question asked about. The topic counts as covered once answered, so they drop out of
   * priority; listed here so the model can still name them in backs (#1662).
   */
  answering?: string[];
};

const TOPIC_STOP = new Set(["and", "the", "for", "with", "work", "experience", "skills", "using"]);
/**
 * A question names its topic when a word of the topic, or its first 5 letters ("plugins" in "plugin"), is in it.
 * A new topic's question is read cold, maybe a day later, so "What did it do?" alone fails.
 */
export function namesTopic(question: string, topic: string) {
  const q = question.toLowerCase();
  const words = topic
    .split(/[^A-Za-z0-9+#]+/)
    .filter((w) => (w.length >= 4 || (w.length >= 2 && w === w.toUpperCase())) && !TOPIC_STOP.has(w.toLowerCase()))
    .map((w) => w.toLowerCase().slice(0, 5));
  if (!words.length) return true;
  return words.some((w) => new RegExp(`\\b${w.replace(/[+#]/g, "\\$&")}`).test(q));
}

/** Topics never to ask again: skipped or doesn't apply. */
export const closedTopics = (past: PastTurn[]) => new Set(past.filter((p) => p.outcome === "skipped" || p.outcome === "not_applicable").map((p) => topicKey(p.topic)));

export function interviewPrompt(inp: InterviewInput) {
  const finds = inp.finds.length
    ? inp.finds
        .map((f, i) => `${i + 1}. ${f.title} at ${f.company}\n   Gaps ${BRAND.name} saw: ${f.gaps.join("; ") || "(none listed)"}\n   Matches: ${f.matches.join("; ") || "(none listed)"}\n   Posting excerpt: ${f.text.replace(/\s+/g, " ").slice(0, 900)}`)
        .join("\n")
    : "(no finds yet)";
  // Newest first, so a cap keeps the topics nearest in time.
  const newest = [...inp.past].reverse();
  const closed = [...new Set(newest.filter((p) => p.outcome === "skipped" || p.outcome === "not_applicable").map((p) => p.topic))].slice(0, TOPICS_IN_PROMPT);
  const covered = [...new Set(newest.filter((p) => p.outcome === "answered").map((p) => p.topic))].slice(0, TOPICS_IN_PROMPT);
  const facts = inp.facts.slice(-FACTS_IN_PROMPT);
  const thread = inp.thread?.length
    ? `\n\n<this_topic oldest first; read facts from the newest answer only>\n${inp.thread
        .map((t, i, all) => `Q: ${t.question}\nA${i === all.length - 1 ? " (newest: read this one)" : " (facts already saved)"}: ${t.answer ?? "(no answer)"}`)
        .join("\n")}\n</this_topic>\nFollow-ups left on this topic: ${inp.followUpsLeft}${
        inp.askedBack
          ? `\nTheir newest message is a question back to you, not an answer. Use "follow_up": start with the answer to what they asked, in one short sentence${inp.askedWhy ? ` (if they ask why, the reason ${BRAND.name} asked: ${inp.askedWhy})` : ""}, then ask the same question again, naming the topic.`
          : ""
      }`
    : "\n\nNo answer to read this turn. Return no facts and pick the next question.";
  const answering = inp.thread?.length && inp.answering?.length ? `\n\n<answer_keywords the newest answer was asked about; it can back these>\n${inp.answering.map((t) => `- ${t}`).join("\n")}\n</answer_keywords>` : "";
  return `<profile from the setup questions>\n${inp.profile || "(not given)"}\n</profile>\n\n<resume>\n${inp.resume.slice(0, 12000) || "(no resume yet)"}\n</resume>\n\n<known_facts>\n${facts.map((f) => `- ${f.text.slice(0, FACT_CHARS)}${f.shareable ? "" : " (private: understand it, never quote it)"}`).join("\n") || "(none yet)"}\n</known_facts>\n\n<top_finds the ${inp.finds.length} highest-match finds the person hasn't ruled out>\n${finds}\n</top_finds>\n\nTopics already covered: ${covered.join("; ") || "(none)"}\nNever ask again: ${closed.join("; ") || "(none)"}${inp.priority?.length ? `\n\n<priority_keywords from a job they are applying to; ask about these first>\n${inp.priority.map((t) => `- ${t}`).join("\n")}\n</priority_keywords>` : ""}${answering}${inp.refused?.length ? `\nYou picked ${inp.refused.map((t) => `"${t}"`).join(", then ")}, which is not allowed${inp.refusedWhy ? `: ${inp.refusedWhy}` : ""}. ${inp.mustAsk ? "Pick a different topic: one the resume and known facts do not answer yet. They have not been asked anything, so do not return \"done\"." : 'Fix it or pick another question, or return "done".'}` : ""}${thread}`;
}
