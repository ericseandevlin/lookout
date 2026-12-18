/**
 * Salary asks (#139): anchor in the top quarter of the posted range, never below the person's floor,
 * never above the posted max (that screens people out before any negotiation). Plain math, so the
 * note can show it.
 */

import { compLabel } from "@/lib/digestComp";
import { parseMoney } from "@/lib/kinds";
import { BRAND } from "@/lib/brand";

const round5k = (n: number) => Math.round(n / 5000) * 5000;
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

const sentences = (t: string) => t.split(/(?<=[.?!])\s+|\n+/);
// "Includes a bonus" counts only in a sentence about the pay itself and not negated: "this range does not include bonus"
// is a base range, and "our total rewards include a bonus program" is a benefits list (#650).
// "Inclusive of bonus" says it too (#2546).
const INCLUDES_BONUS = /\b(includ|inclusive|reflect)\w*\b[^.?!]{0,40}?\b(bonus|commission|incentive)/i;
const ABOUT_PAY = /\b(range|salary|pay|compensation|amount|figure)\b/i;
// "In addition to", "on top of" and "separate" put the bonus outside the range only when they are about the bonus:
// "includes base and bonus, in addition to equity" is still total cash (#937). "Base salary only, not bonus" and "bonus and
// equity are separate" leave it out too (#1487).
const NEGATED =
  /(\bnot|n't)\s+(includ|inclusive|reflect)|\bexclud|\bexclusive of\b[^.?!]{0,30}?\b(bonus|commission|incentive)|\b(in addition to|on top of|separate(ly)? from)\b[^.?!]{0,60}?\b(bonus|commission|incentive)|\b(only|solely)\b[^.?!]{0,20}?\b(not|excluding|without)\b[^.?!]{0,30}?\b(bonus|commission|incentive)|\b(bonus|commission|incentive)\w*(?:,?\s+(?:and|or|&)\s+\w+|,\s*\w+)*\s+(is|are)\s+(\w+\s+)?separate/i;
// Other ways a posting says its range is total cash (#690): "base pay plus bonus", "on-target earnings",
// "Total compensation range: $200,000 - $250,000". A bonus added after an amount sits on top of it, so the range is base:
// "Base salary range: $150K - $180K + bonus" or "$150k-$180k base + bonus + equity" (#1425).
const BASE_PLUS = /(?<!\d[km]?\s{0,2})\bbase\b[^.?!$\d]{0,30}?(\+|\bplus\b|\band\b)[^.?!]{0,20}?\b(bonus|commission|incentive)/i;
const THE_RANGE = /\b(range|figure|amount)s?\b/i;
// "Our total compensation package: medical, dental, 401(k)" heads a benefits list, not the range: a benefits word before
// the colon counts only when an amount follows it ("Total compensation package: $200k-$250k") (#1556).
const TOTAL_PAY_HEAD = /\btotal (target )?(cash|compensation|comp|pay)\b([^.?!]{0,10}?)(range|:|\$)(\s*\$?\s*\d)?/i;
const BENEFITS_HEAD = /\b(package|rewards?|benefits?|perks)\b/i;
const ON_TARGET = {
  test: (s: string) => {
    if (/\bon[- ]target earnings\b/i.test(s)) return true;
    const m = s.match(TOTAL_PAY_HEAD);
    return !!m && !(m[4] !== "$" && BENEFITS_HEAD.test(m[3]) && !m[5]);
  },
};
// "Total cash" and "OTE" count only where they name the range: in a sentence with the range or an amount, or as a short
// heading over it. "Beyond base pay, a bonus means total cash compensation may be higher" is about base (#795).
const TOTAL_CASH = /\btotal cash\b|\bOTE\b/i;
const NOT_TOTAL = /(\bnot|n't)\b[^.?!]{0,20}?(total cash|\bOTE\b)/i;
const NAMES_TOTAL = (s: string) =>
  TOTAL_CASH.test(s) && !NOT_TOTAL.test(s) && (THE_RANGE.test(s) || /[$\d]/.test(s) || s.trim().split(/\s+/).length <= 4);
// What includes the bonus must be the pay or the range. "Our total rewards package includes base salary, bonus and
// equity" lists benefits; it says nothing about what the range covers (#815).
const PACKAGE = /\b(rewards?|benefits?|package|perks|offerings?)\b/i;
// "Total compensation also includes a bonus" is about the whole offer, not the posted range, unless it gives the amount
// itself: "Total compensation of $200k-$250k includes a bonus" (#927). "Total target (cash) compensation" too (#1438).
const WHOLE_OFFER = /\btotal (target )?(cash )?(compensation|comp|pay)\b/i;
// Pay on top of the range: "also eligible for additional compensation, including a bonus", "Other compensation may
// include a bonus" (#1074). "Total compensation of $200k-$250k also includes a bonus" is left to WHOLE_OFFER.
const EXTRA_PAY = /\b(eligib\w*|additional|other|also)\b/i;
const PAY_INCLUDES_BONUS = (s: string) => {
  const m = s.match(INCLUDES_BONUS);
  if (!m || m.index === undefined) return false;
  const subject = s.slice(0, m.index);
  if (THE_RANGE.test(subject)) return ABOUT_PAY.test(s);
  if (WHOLE_OFFER.test(subject)) return /\$\s?\d/.test(s) && ABOUT_PAY.test(s) && !PACKAGE.test(subject);
  if (EXTRA_PAY.test(subject)) return false;
  return ABOUT_PAY.test(s) && !PACKAGE.test(subject);
};
// The same said the other way round: "Bonus is included in this range", "Commission is reflected in the posted pay" (#1566).
// "Is not included" never matches: the verb must follow "is" or "are" right away.
const BONUS_INCLUDED =
  /\b(bonus|commission|incentive)\w*(?:\s+(?:pay|payments?|target|eligibility))?\s+(is|are)\s+(also\s+)?(included|reflected)\s+in\s+(the|this|that|our)\s+(?:(?:posted|above|listed|stated)\s+)?(?:(?:compensation|pay|salary)\s+)?(range|figure|amount|salary|pay)\b/i;
const SAYS_TOTAL = (s: string) =>
  !NEGATED.test(s) && (PAY_INCLUDES_BONUS(s) || BONUS_INCLUDED.test(s) || (BASE_PLUS.test(s) && THE_RANGE.test(s)) || ON_TARGET.test(s) || NAMES_TOTAL(s));

// A sentence about the pay that puts the bonus outside it says the range is base: "The salary range is $150,000 to
// $180,000 and does not include bonus or equity" (#650, #1411).
const SAYS_BASE = (s: string) => NEGATED.test(s) && ABOUT_PAY.test(s) && /\b(bonus|commission|incentive)/i.test(s);

// A bonus added right after an amount sits on top of it, word "base" or not: "Salary range: $150,000 - $180,000 + bonus" (#1528).
// A currency code, a period word or a comma can sit between: "$150,000 - $180,000 per year, plus bonus" (#1602).
// A percent ("+ 15% bonus"), up to two describing words ("plus an annual performance bonus") and an hourly
// period ("$90/hr + bonus") may also sit around the plus (#2362).
const AMOUNT_PLUS_BONUS = /\d[km]?(\s*(usd|cad|gbp|eur))?(\s*(per (year|annum|hour)|annually|hourly|an? (year|hour)|\/\s?(y(ea)?r|h(ou)?r)\b))?\s{0,2},?\s{0,2}(\+|\bplus\b)\s*(an?\s+)?(\d{1,3}(\.\d+)?\s?%\s+)?((annual|target|performance|quarterly|sales|yearly|discretionary)\s+){0,2}(bonus|commission|incentive)/i;

/** What the posted range covers: total cash (bonus included), base, or the posting doesn't say. "$150k-$180k base" names it base (#1425). */
// An explicit "base salary range" beats a total heading with no amount in another sentence: "Total compensation: our
// package covers..." then "The base salary range for this position is $150,000 - $180,000" is a base range (#1556).
const BASE_RANGE = /\bbase (salary|pay|compensation) range\b/i;
const HAS_AMOUNT = /\$\s?\d|\d[km]\b/i;
const totalWins = (posting: string) => {
  const all = sentences(posting);
  const totals = all.filter(SAYS_TOTAL);
  if (!totals.length) return false;
  const baseElsewhere = all.some((s) => BASE_RANGE.test(s) && !totals.includes(s));
  return !baseElsewhere || totals.some((s) => HAS_AMOUNT.test(s) || BASE_RANGE.test(s));
};

export const rangeBasis = (posting: string): "total" | "base" | null =>
  totalWins(posting)
    ? "total"
    : /\bbase (salary|pay|compensation)\b|\d[km]?\s{0,2}base\b/i.test(posting) || AMOUNT_PLUS_BONUS.test(posting) || sentences(posting).some(SAYS_BASE)
      ? "base"
      : null;

/**
 * The question asks for base pay, not base plus bonus or commission (#650), "base salary and bonus" too (#1060), and
 * "(base, bonus)" or "base/bonus" (#1704). Incentive and variable pay are the same add-on, and "including" joins them
 * like "and": "base + variable", "base plus incentive", "base salary including bonus" (#1713). "Before bonus" stays base.
 * A bonus word that the next few words leave out is still a base ask: "Desired base pay, bonus not included",
 * "Expected base salary, commission separate" (#2060). The look stops at a comma, so "base and bonus, excluding equity"
 * stays total pay.
 */
export const asksBase = (prompt: string) =>
  /\bbase\b/i.test(prompt) &&
  !/\bbase\s*((salary|pay|compensation)\s*)?([,(]\s*)?(\+|\bplus\b|\band\b|&|\bincluding\b|\bincl\b\.?|\binclusive of\b|,|\/)\s*(target |the )?(bonus|commission|incentive|variable)\b(?![^.?!,;()]{0,25}?\b(excluded|not included|separate(ly)?|excluding|aside)\b)/i.test(prompt);

/** The question asks for the lowest number the person would take. */
export const asksMinimum = (prompt: string) => /\bminimum\b|\bat least\b|\blowest\b/i.test(prompt);

// "What are you hoping to make in this role?", "How much would you like to earn?" (#813). "Make" isn't pay when it makes
// something: "What impact do you hope to make?", "looking to make a hire".
const HOPE_TO_EARN = /\b(hop\w*|want\w*|like|looking|aim\w*|need) to (earn\b|make\b(?!\s+(an?|the|this|that|it|sure|time|decisions?)\b))/i;
const MAKES_SOMETHING = /\b(impact|difference|change|contribution|progress|mark|decisions?|friends|connections?)\b/i;
// "How much do you expect to be paid?", "What would you need to be paid to accept?" (#1192). Only after "how much" or
// "what", so "Do you expect to be paid for the take-home task?" stays a yes/no question.
const TO_BE_PAID = /\b(how much|what)\b[^.?!]{0,40}?\b(expect\w*|need|want|like|hop\w*|looking) to (be|get) paid\b/i;
// "What pay are you looking for?", "What hourly rate would you accept?" (#1192). Plain "pay" and "rate" are too common
// to count alone, so only as the thing "what" asks for, followed by what they seek or expect.
const WHAT_PAY_SOUGHT = /\bwhat (\w+ ){0,2}(pay|rate)\b[^.?!]{0,30}?\b(looking for|seek\w*|expect\w*|want\w*|hop\w*|need|accept)\b/i;
// Rate wording ("Desired hourly rate", "Expected rate per hour", "Desired day rate") is an ask too (#953, #1194), and so
// is a period word before "pay" ("Desired hourly pay") (#1376), and so are "pay range", "base pay" and "target pay" (#1437).
// OTE and on-target earnings are pay words too, and weekly, monthly and annual rates count like hourly ones (#1722).
// So are "remuneration" (UK, Ireland, Australia) and "CTC", cost to company (India) (#1753). "Day-rate" with a hyphen too (#2571).
const SALARY_ASK = {
  test: (s: string) =>
    /salary|compensation|\bcomp\b(?!\s*time\b)|wages?\b|pay (expectation|requirement)|expected (base|annual|pay)|desired (base|pay)|\b(desired|expected) (hourly|daily|weekly|monthly|annual|yearly) (base|pay)\b|expect to (earn|make)\b|\b(hourly|pay|bill|day|daily|weekly|monthly|annual|yearly)[\s-]rate\b|\bote\b|\bon[\s-]?target earnings\b|\bremunerat\w*|\bctc\b|\brate (expectation|requirement)|\b(desired|expected) rate\b|\bpay range\b|\b(base|annual|target|ideal|preferred) pay\b|\b(target|ideal|preferred) base\b/i.test(s) ||
    TO_BE_PAID.test(s) ||
    WHAT_PAY_SOUGHT.test(s) ||
    (HOPE_TO_EARN.test(s) && !MAKES_SOMETHING.test(s)),
};
// "What are your current salary expectations?" asks what you want, not what you made (#1297).
const PAST_PAY =
  /\b(current|previous|prior|last|most recent|present)\b[^.?!]{0,20}\b(salary|compensation|comp|pay|base|wages?|ote|on[\s-]?target earnings|remuneration|ctc)\b(?!(\s+(salary|compensation|pay))?\s+(expectations?|requirements?)\b)|\b(salary|compensation|comp|pay|wage|remuneration|ctc) history\b|\b(salary|compensation|comp|pay|wages?|remuneration|ctc)\b[^.?!]{0,25}\b(current|previous|prior|last) (job|role|position|employer)\b/i;
// "Are you comfortable with the posted salary range?" wants yes or no, not a number (#687).
// "Would you share your salary expectations?" is still an ask.
const YES_NO = /^\W*(are|is|does|do|would|will|can)\b/i;
const ABOUT_THEIR_RANGE = /\b(range|posted|listed|stated|above|acceptable|comfortable|work for you|align|meets?)\b/i;
// "What" asks for the number only right before the pay word: "What salary...", not "What questions do you have about
// compensation?" (#1069). "Target", "targeting", "seeking" and "looking for" likewise only near the pay word (#1437).
const PAY_WORD = "(salary|compensation|comp|remuneration|ctc|pay|rate|wages?)";
const WHAT_PAY = new RegExp(`\\bwhat (\\w+ ){0,2}${PAY_WORD}\\b`, "i");
const SEEK_PAY = new RegExp(
  `\\btarget (\\w+ )?${PAY_WORD}\\b|\\b(looking for|seek\\w*|targeting)\\W+(\\w+\\W+){0,4}?${PAY_WORD}\\b|\\b${PAY_WORD}\\W+(\\w+\\W+){0,4}?(looking for|seek\\w*|targeting)\\b`,
  "i",
);
const NAMES_A_NUMBER = /\b(expectations?|requirements?|desired|expected|how much)\b/i;
// A yes/no check stays one even when it says "expectations" ("Does the range meet your expectations?"), unless it asks
// them to give the number: "Would you share your salary expectations?" (#718).
const GIVE_A_NUMBER = /\b(share|provide|tell|give|list|state|enter|specify|what|how much)\b/i;
const rangeCheck = (s: string) => YES_NO.test(s) && ABOUT_THEIR_RANGE.test(s) && !GIVE_A_NUMBER.test(s);
// A sentence that only mentions pay isn't an ask: "Describe a time you negotiated compensation for your team",
// "Do you have experience designing compensation tools?" (#712). An ask names the number, says "your salary",
// says what they seek or expect, or is a short label like "Desired salary".
const OWN_NUMBER = /\byour (\w+ ){0,3}(salary|compensation|comp|remuneration|ctc|pay|wages?)\b|\b(expect\w*|anticipat\w*)\b/i;
// A sentence about pay work, not the person's own pay: "What compensation tools have you built?", "What is your
// experience with compensation benchmarking?" (#718). Only a plain ask for their number overrides it.
const ABOUT_WORK = /\b(experience|tools?|systems?|software|platforms?|programs?|benchmark\w*|strateg\w*|philosophy|built|build|designed|implement\w*|managed|administer\w*|processes|analys[ie]s|reviews|claims?)\b/i;
const PLAIN_ASK = /\b(expectations?|requirements?|desired|expected|how much|expect\w*|anticipat\w*|minimum|lowest)\b/i;
const asksForNumber = (s: string) =>
  PLAIN_ASK.test(s) ||
  TO_BE_PAID.test(s) ||
  WHAT_PAY_SOUGHT.test(s) ||
  SEEK_PAY.test(s) ||
  (HOPE_TO_EARN.test(s) && !MAKES_SOMETHING.test(s)) ||
  // A short label ("Desired salary"), not a list in brackets after the question ("(team, compensation, growth)", #1069).
  (!ABOUT_WORK.test(s) && (NAMES_A_NUMBER.test(s) || WHAT_PAY.test(s) || OWN_NUMBER.test(s) || (!/^\s*\(/.test(s) && s.trim().split(/\s+/).length <= 4)));

// A pay ask in the form's own language (#2684): each of these names the pay wanted, never past pay, so it is an ask alone.
// German, French, Spanish, Portuguese, Italian, Dutch, Swedish, Danish, Norwegian and Polish.
const FOREIGN_ASK = new RegExp(
  "(?<!\\p{L})(?:" +
    [
      "gehalts(?:vorstellung(?:en)?|w[üu]nsch(?:e)?|erwartung(?:en)?|forderung(?:en)?)|wunschgehalt",
      "pr[ée]tentions? salariales?|attentes? salariales?|salaire (?:souhait[ée]|attendu|d[ée]sir[ée])|r[ée]mun[ée]ration (?:souhait[ée]e|attendue|d[ée]sir[ée]e)",
      "pretensi[oó]n(?:es)? salarial(?:es)?|expectativas? salarial(?:es)?|aspiraci[oó]n(?:es)? salarial(?:es)?|salario (?:deseado|esperado|pretendido)",
      "pretens[ãa]o salarial|pretens[õo]es salariais|expectativas? salariais|sal[áa]rio (?:pretendido|desejado)",
      "aspettative? (?:economiche|salariali|retributive)|ral (?:desiderata|attesa)|retribuzione (?:desiderata|attesa)",
      "salaris(?:indicatie|verwachting(?:en)?|wens(?:en)?)|gewenst (?:bruto )?salaris",
      "l[öo]nean?spr[åa]k|l[öo]nekrav|l[øo]nn?s?forventning(?:er)?|l[øo]nn?s?krav",
      "oczekiwania (?:finansowe|p[łl]acowe|wynagrodzenia)",
    ].join("|") +
    ")(?!\\p{L})",
  "iu",
);

/**
 * A salary ask, not a question about the person's own past or current pay. Judged sentence by sentence,
 * so a legal note after the ask ("We do not ask about salary history.") doesn't hide it (#640). A yes/no check on
 * their posted range isn't an ask (#687), and neither is a sentence that only mentions pay (#712). "Gehaltsvorstellung",
 * "Prétentions salariales" and the like are asks in the form's own language (#2684).
 */
export const isSalaryQuestion = (prompt: string) =>
  sentences(prompt).some((s) => FOREIGN_ASK.test(s) || (SALARY_ASK.test(s) && asksForNumber(s) && !asksPastPay(s) && !rangeCheck(s)));

// A second question in the same label: "Why do you want to work here, and what are your salary expectations?" (#2112).
// The same in the FOREIGN_ASK languages (#2689): "Warum möchten Sie bei uns arbeiten und was ist Ihre Gehaltsvorstellung?".
// "Why" and "describe" words count anywhere. "How" words count only at the start of a clause, since "wie", "come",
// "como" and "comment" also mean "as" or "like", and "wie hoch", "hoe veel" or "hur mycket" ask for the number.
const OTHER_ASK = new RegExp(
  "\\b(?:why|how (?!much)|tell us|describe|explain|walk us)\\b" +
    "|(?<!\\p{L})(?:warum|weshalb|wieso|beschreiben|beschreibe|erz[äa]hlen sie|erkl[äa]ren sie|pourquoi|d[ée]crivez|expliquez|parlez-nous" +
    "|por ?qu[ée]|porqu[eê]|describa|descr[íi]banos|expl[íi]quenos|descreva|perch[ée]|descriva|descrivi|waarom|beschrijf" +
    "|varf[öo]r|hvorfor|beskriv|dlaczego|opisz|prosz[ęe] opisa[ćc])(?!\\p{L})" +
    "|^[\\s¿¡\"'(]*(?:wie (?!hoch|viel)|comment|c[óo]mo|come|hoe (?!hoog|veel)|hur (?!mycket|h[öo]g)|hvordan|jak(?!\\p{L}))",
  "iu",
);
// A clause after "and" in English or a FOREIGN_ASK language that starts with a question word.
const NEXT_QUESTION =
  "what|why|how|where|when|which|who|tell|describe|share|explain|please" +
  "|was|wie|warum|welche[rsn]?|wo|que|quel(?:le)?s?|pourquoi|comment|qu[ée]|cu[áa]l(?:es)?|cu[áa]nto|c[óo]mo|por ?qu[ée]" +
  "|qual|quais|quanto|porqu[eê]|quale|quali|perch[ée]|come|wat|welke?|waarom|hoe|vad|vilk(?:en|et|a)|varf[öo]r|hur" +
  "|hva|hvad|hvilke?[nt]?|hvorfor|hvordan|jakie|jaka|jaki|dlaczego|jak|ile" +
  // "and state ..." imperatives, like "share" and "tell" above.
  "|nennen|teilen|geben|indiquez|pr[ée]cisez|indique|ind[íi]quenos|indica|indichi|vermeld|geef|ange|angiv|oppgi|podaj";
const CLAUSE_BREAK = new RegExp(`,?\\s+(?:and|also|und|sowie|et|y|e|ed|en|och|og|i|oraz)\\s+(?=[¿¡]?(?:(?:${NEXT_QUESTION})(?!\\p{L})|qu'))`, "iu");
const clauses = (t: string) => sentences(t).flatMap((s) => s.split(CLAUSE_BREAK));

/** A salary ask and nothing else, so its answer is the number alone (#2112). */
export const asksOnlyPay = (prompt: string) => isSalaryQuestion(prompt) && !clauses(prompt).some((c) => OTHER_ASK.test(c) && !isSalaryQuestion(c));

/** The sentence asks about past pay, not "we do not need your current salary" or "current salary not required" (#652). */
function asksPastPay(s: string) {
  const m = s.match(PAST_PAY);
  if (!m || m.index === undefined) return false;
  const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length);
  return !/(\bnot|n't|\bnever|\bno need to)\b[^.?!]{0,30}$/i.test(before) && !/^\s*(is |are )?(not (required|needed|necessary)|optional)\b/i.test(after);
}

/**
 * amount is null when Lookout shouldn't put a number in: the floor is above their range, or their range
 * is total cash and the question asks base. question is set when the person has to decide.
 */
// A sentence that talks about pay, so its period can be the ask's: "Please give an hourly figure." (#1136).
const PAY_TALK = /\b(pay|paid|rate|salary|compensation|wages?|earn\w*|figure|amount|number)\b/i;

/**
 * The pay period the question asks in: "hourly wage expectations", "desired monthly salary". Null is a year (#949).
 * The ask's own sentence decides first, then other sentences about pay, so "Rates are reviewed once a year" after an
 * hourly ask, or "We will get back to you in a week" after a salary ask, doesn't set the period (#1136).
 */
export function askPer(prompt: string): Per | null {
  const all = sentences(foreignPeriods(prompt));
  const asks = all.filter((s) => SALARY_ASK.test(s) || FOREIGN_ASK.test(s));
  if (!asks.length) return orYear(periodIn(prompt));
  const own = periodIn(asks.join(" "));
  if (own) return orYear(own);
  return orYear(periodIn(all.filter((s) => !asks.includes(s) && (PAY_TALK.test(s) || answerHint(s))).join(" ")));
}

// A short instruction about the answer with no pay word: "Please answer monthly.", "Monthly, before tax.",
// "Hourly is fine." Only the -ly words count, so "We will get back to you in a week" still doesn't (#1245).
// "Per month" and "/hour" count too when the sentence says how to answer: "Please answer in USD per month." (#1601).
const ADVERB = /\b(hourly|daily|weekly|monthly|annually|yearly)\b/i;
const PER_UNIT = /\bper (hour|hr|day|week|wk|month|mo|year|annum)\b|\/\s?(hour|hr|day|week|wk|month|mo|year|yr)\b/i;
const HOW_TO_ANSWER = /\b(answer|enter|give|provide|before tax|after tax|gross|net|is fine)\b/i;
const answerHint = (s: string) =>
  (ADVERB.test(s) && (HOW_TO_ANSWER.test(s) || s.trim().split(/\s+/).length <= 4)) || (PER_UNIT.test(s) && HOW_TO_ANSWER.test(s));

const orYear = (p: ReturnType<typeof periodIn>) => (p === "year" ? null : p);

// Month and year words in the languages FOREIGN_ASK reads (#2688), turned into "per month" and "per year" before the
// prompt is split, so "brutto/mies." and "pr. måned" don't break into two sentences. "13. Monatsgehalt" is a bonus,
// not the period, and "mensilità" is left out for the same reason.
const L = (s: string) => new RegExp("(?<!\\p{L})(?:" + s + ")(?!\\p{L})", "giu");
const FOREIGN_YEAR = L(
  [
    "(?:pro|im|je|per)\\s+jahr|j[äa]hrlich\\w*|jahres(?:gehalt|lohn|brutto|einkommen|verg[üu]tung)",
    "par\\s+an(?:n[ée]e)?|annuel(?:le)?s?|annuellement",
    "(?:por|al)\\s+a[ñn]o|anual(?:es|is)?|anualmente",
    "(?:por|ao)\\s+ano",
    "(?:per|all'|l')\\s?anno|annu[oaie]|annuale|annuali",
    "per\\s+jaar|jaarlijks|jaar(?:salaris|loon)",
    "(?:per|pr\\.?)\\s+[åa]r|(?:om|i)\\s+[åa]ret|[åa]rlig(?:en|t|e)?|[åa]rsl[öøo]nn?",
    "na\\s+rok|rocznie|roczn[eya]",
  ].join("|"),
);
const FOREIGN_MONTH = L(
  [
    "(?:pro|im|je|per)\\s+monat|monatlich\\w*|(?<!\\d\\.?\\s?)monats(?:gehalt|lohn|brutto|einkommen)",
    "par\\s+mois|mensuel(?:le)?s?|mensuellement",
    "(?:por|al)\\s+mes|mensual(?:es)?|mensualmente",
    "(?:por|ao)\\s+m[êe]s|mensal(?:is)?|mensalmente",
    "(?:per|al)\\s+mese|mensile|mensili|mensilmente",
    "per\\s+maand|maandelijks|maand(?:salaris|loon)",
    "(?:per|pr\\.?|i|om)\\s+m[åa]n[ae]d(?:en)?|m[åa]nadsl[öo]n|m[åa]nedlig|m[åa]nedsl[øo]nn?",
    "na\\s+miesi[ąa]c|miesi[ęe]cznie|miesi[ęe]czn[eya]",
  ].join("|"),
);
// Slash forms after a gross or net word or an amount: "brutto/Jahr", "brut/mois", "€/mes", "zł/mies.".
const SLASH_YEAR = /(?<!(?<!\p{L})a)\/\s?(?:jahr|an|année|año|ano|anno|jaar|år|rok)(?!\p{L})/giu;
const SLASH_MONTH = /\/\s?(?:monat|mois|mes|mês|mese|maand|månad|måned|mån|mnd|mies\.?|miesiąc)(?!\p{L})\.?/giu;
const foreignPeriods = (t: string) =>
  t
    .replace(FOREIGN_YEAR, " per year ")
    .replace(SLASH_YEAR, " per year ")
    .replace(FOREIGN_MONTH, " per month ")
    .replace(SLASH_MONTH, " per month ");

type Per = "hour" | "day" | "week" | "fortnight" | "month";

function periodIn(prompt: string): "year" | Per | null {
  // Short forms from the UK, Europe and India (#1909): "p.m." and "pcm" are per month, "p.h." per hour, "p/d" and "p.d."
  // per day, "p.w." and "p/w" per week, "p.a." per year. A clock time, "3 p.m." or "10:30 p.m.", is not a period.
  prompt = prompt
    .replace(/(?<![a-z])p\s?[./]\s?a\b\.?/gi, " per year ")
    .replace(/(?<!(?<!\d)\d{1,2}(?:[:.]\d\d)?\s*)(?<![a-z])p\s?[./]\s?m\b\.?|\bpcm\b|\/\s?mths?\b/gi, " per month ")
    .replace(/(?<![a-z])p\.\s?h\b\.?/gi, " per hour ")
    .replace(/(?<![a-z])p\s?[./]\s?d\b\.?/gi, " per day ")
    .replace(/(?<![a-z])p\s?[./]\s?w\b\.?/gi, " per week ");
  // "This role is salaried, not hourly" and "(non-hourly)" rule a period out, not in (#974). So do "not paid hourly", "not
  // an hourly role" and "rather than hourly" (#2058).
  prompt = prompt.replace(/\b(?:not|non|rather than|instead of)[\s-]+(?:(?:paid|compensated|on|an?)\s+){0,2}(hourly|daily|weekly|monthly|(per|an|a|each) (hour|hr|day|week|wk|month|mo|mth))\b/gi, " ");
  // Working hours ("40 hours per week", "37.5 hrs/week") and a contract's length ("expected to last a year") are not
  // the pay period (#1002), nor is "2,080 hours per year" (#1156).
  prompt = prompt.replace(/\b(hours?|hrs?|days?)\s*(per|a|each|\/)\s*(week|wk|month|day|year|yr)\b/gi, " ");
  // A pay schedule is not the ask's period: "Desired salary? We pay fortnightly.", "paid every fortnight" (#2582).
  prompt = prompt.replace(/\b(?:paid|pay|pays|payroll(?:\s+(?:is|runs))?)\s+(?:(?:every|each|once a)\s+fortnight|fortnightly|on a fortnightly basis)\b/gi, " ");
  // Paid twice a month is semi-monthly, left yearly like below: "Desired salary? We pay twice a month." (#2564).
  prompt = prompt.replace(/\btwice[\s-]+(?:(?:a|per|each|every)\s+month|monthly)\b/gi, " ");
  // "May extend to a year" and "could run a year" are a contract's length too (#1248).
  prompt = prompt.replace(/\b(last(s|ing)?|for|within|after|over|least|to|run(s|ning)?|extend(s|ed|ing)?|renew(s|ed|able)?)\s+(about\s+|up to\s+|roughly\s+)?(a|one)\s+(year|month|week)\b/gi, " ");
  // "Annual" on another thing is not the pay period: "monthly salary (excluding annual bonus)", "annual 13th month",
  // "2,000 hours annually" (#1565). "Annual salary (paid monthly)" is still yearly.
  prompt = prompt.replace(/\bannual(ly)?\s+(bonus(es)?|raises?|reviews?|leave|13th|holidays?|vacation|pto|incentives?|increases?|performance|hours?)\b|\b(hours?|hrs?)\s+(annually|yearly)\b/gi, " ");
  // "a year-end bonus" and "a year-long contract" are not a yearly ask (#1060).
  // "/yr" after a space or "(" has no word boundary before the slash (#1121).
  if (/(\b(annual(ly)?|yearly|per (year|annum)|a year)|\/\s?y(ea)?r)\b(?!-)/i.test(prompt)) return "year";
  // "p/h" and "$/h" are an hourly rate too (#1376).
  if (/\bhourly\b|\b(per|an|each) (hour|hr)\b|\/\s?h(ou)?r\b|\/\s?h\b/i.test(prompt)) return "hour";
  // A day rate (#1194). "Day-to-day" is not a period; "8 hours a day" and "5 days a week" were taken out above.
  // "Day-rate" written with a hyphen too (#2571).
  if (/\bdaily\b|\b(per|a|each) day\b(?!-)|\/\s?day\b|\bday[\s-]rate\b/i.test(prompt)) return "day";
  // A fortnight is two weeks, 26 a year, as Australia and New Zealand pay (#2582). Not "a fortnight's notice" or "starts in
  // a fortnight": "a fortnight" counts only right after an amount ("$3,000 a fortnight"). Bi-weekly stays yearly, below.
  if (/\bfortnightly\b|\b(?:per|each|every) fortnight\b|\/\s?fortnight\b|(?<=\d\s?k?\s)a fortnight\b/i.test(prompt)) return "fortnight";
  if (/\bweekly\b|\b(per|a|each) w(ee)?k\b|\/\s?w(ee)?k\b/i.test(prompt) && !/\bbi-?weekly\b/i.test(prompt)) return "week";
  // Semi-monthly is paid twice a month: left yearly, like bi-weekly (#1002).
  // Short forms as with "per hr": "per mo", "per wk" (#1395).
  // "Per calendar month" is what "pcm" stands for (#2571).
  if (/\bmonthly\b|\b(per|a|each) (calendar )?(month|mo|mth)\b|\/\s?mo(nth)?\b/i.test(prompt) && !/\bsemi-?monthly\b/i.test(prompt)) return "month";
  return null;
}

/**
 * The ask wants its number in thousands: "Desired salary (in thousands)", "Salary expectations in $K", "Base (000s)"
 * (#1188). "401(k)" is a retirement plan, not a unit, and "in K-12" is a school grade range (#1557).
 */
export const asksThousands = (prompt: string) => THOUSANDS.test(prompt);

// "(in 1000s)", "(thousands USD)", "(USD, thousands)", "(£'000)" and "in thousand USD" too (#1488). A bare "000" in
// brackets, "($000)", "(£000)", "(USD 000)" or "(000)", too (#1712). "In $000s", "in £000s", "in EUR k" and German forms
// "TEUR" and "T€" (#2399).
const CUR = String.raw`(?:usd|us\$|\$|£|€|eur|gbp|cad)`;
// A k glued to the currency, as European forms write it: "in kEUR", "(kCHF)", "k€ brut annuel", "(k$)" (#2404). Not after a
// letter, digit or symbol, so "50k$" and "kcal" stay as they are.
const K_CODES = "usd|eur|gbp|chf|cad|aud|nzd|sgd|sek|nok|dkk|pln|czk|huf";
const K_CUR = String.raw`(?<![\w$€£])k\s?(?:${K_CODES})\b|(?<![\w$€£])k[€$£]`;
const UNIT = String.raw`(?:000s|000's|'000s?|1,?000s|000|k|thousands?)`;
// A year after the unit, inside the brackets: "($K, annual)", "($K/yr)", "(K/year)" (#2603).
const PER_YEAR = String.raw`(?:\s*(?:,|\/|\bper\b)\s*(?:annual(?:ly)?|yearly|year|yr|annum|a year))?`;
const THOUSANDS = new RegExp(
  String.raw`\bin (?:${CUR}\s?)?(?:thousands?|k(?![-–]?\d)|1,?000s|000s|'000s?)(?![\w'])|\bteur\b|\bt€|(?<![\d\w])\(\s*(?:in\s+)?(?:${CUR}\s*,?\s*)?${UNIT}(?:\s*,?\s*${CUR})?${PER_YEAR}\s*\)|\bin 000s\b|${K_CUR}`,
  "i",
);

// The currency a question asks in (#1796). "C$", "A$" and the like are not US dollars, so a bare "$" counts only alone.
const ASK_CURRENCY: [RegExp, string][] = [
  // Named with their country first, ahead of the bare pounds, rupees and dirhams below (#2313): "Egyptian pounds" is EGP,
  // not GBP, and "Korean won", "rupiah", "riyals" and "shillings" are a currency, not "none" and so a US dollar figure.
  [/\b(?:south )?korean won\b/i, "KRW"],
  [/\b(?:indonesian )?rupiahs?\b/i, "IDR"],
  [/\bsaudi(?: arabian)? riy?als?\b/i, "SAR"],
  [/\bqatari? riy?als?\b/i, "QAR"],
  [/\bomani riy?als?\b/i, "OMR"],
  [/\bkenyan shillings?\b/i, "KES"],
  [/\bugandan shillings?\b/i, "UGX"],
  [/\btanzanian shillings?\b/i, "TZS"],
  [/\bvietnamese dong\b/i, "VND"],
  [/\bhryvnias?\b/i, "UAH"],
  [/\bromanian (?:lei|leu)\b/i, "RON"],
  [/\bbulgarian leva?\b/i, "BGN"],
  [/\b(?:ghanaian )?cedis?\b/i, "GHS"],
  [/\bperuvian sol(?:es)?\b/i, "PEN"],
  [/\begyptian pounds?\b/i, "EGP"],
  [/\blebanese pounds?\b/i, "LBP"],
  [/\bpakistani rupees?\b/i, "PKR"],
  [/\bsri lankan rupees?\b/i, "LKR"],
  [/\bnepal(?:ese|i) rupees?\b/i, "NPR"],
  [/\bmoroccan dirhams?\b/i, "MAD"],
  [/\b(?:usd|us\$|u\.?s\.? dollars?)(?![a-z])|(?<![a-z])\$/i, "USD"],
  [/£|\bgbp\b|\bpounds?(?: sterling)?\b|\bsterling\b/i, "GBP"],
  [/€|\beur\b|\beuros?\b/i, "EUR"],
  [/\bchf\b|\bswiss francs?\b/i, "CHF"],
  [/\bcad\b|\bca?\$|\bcanadian dollars?\b/i, "CAD"],
  [/\baud\b|\bau?\$|\baustralian dollars?\b/i, "AUD"],
  [/\bnzd\b|\bnz\$/i, "NZD"],
  [/\bsgd\b|\bs\$/i, "SGD"],
  [/\bhkd\b|\bhk\$/i, "HKD"],
  // Lakhs, LPA, crores and "Rs." are rupees too, as parseMoney reads them (#2159).
  [/₹|\binr\b|\brupees?\b|\brs\b\.?|\blakhs?\b|\blacs?\b|\blpa\b|\bcrores?\b/i, "INR"],
  [/¥|\bjpy\b|\byen\b/i, "JPY"],
  [/\b(sek|nok|dkk|pln|czk|huf|mxn|brl|zar|cny|ils|aed)\b/i, ""],
  // More currencies by code, symbol or name (#1907). Codes and names that are also words ("try", "PHP developer", "Ron",
  // "won", "real", "rand") count only right after "in" or inside brackets, and the codes only in capitals.
  [/\b(krw|twd|myr|thb|idr|vnd|sar|qar|kwd|egp|ngn|kes|ghs|cop|clp|ars|uah|bgn|isk|pkr|lkr|rmb)\b/i, ""],
  [/(?<=\b[Ii]n\s+|\(\s*)(TRY|PHP|RON|PEN)\b/, ""],
  [/zł|\bzloty\b/i, "PLN"],
  [/₪|\bshekels?\b/i, "ILS"],
  [/₩|(?:\bin|\()\s*won\b/i, "KRW"],
  [/₺|\blira\b/i, "TRY"],
  [/₦|\bnaira\b/i, "NGN"],
  [/₱|\bphilippine pesos?\b/i, "PHP"],
  [/\bR\$|\breais\b|(?:\bin|\()\s*(?:brazilian )?real\b/i, "BRL"],
  [/\byuan\b|\brenminbi\b/i, "CNY"],
  // Malaysia writes ringgit "RM": in capitals, right after "in" or inside brackets, so the word "rm" stays out (#2570).
  [/\bringgit\b|(?<=\b[Ii]n\s+|\(\s*)RM\b/, "MYR"],
  [/\bbaht\b/i, "THB"],
  [/(?:\bin|\()\s*(?:south african )?rand\b/i, "ZAR"],
  [/\bdirhams?\b/i, "AED"],
  // Dollars, pesos and kronor named with their country are that country's (#2269): "Singapore dollars" is SGD, not "no
  // currency" and so a US dollar figure. "NIS" (new Israeli shekel) only in capitals, as it is written.
  [/\bsingapore(?:an)? dollars?\b/i, "SGD"],
  [/\bhong kong dollars?\b/i, "HKD"],
  [/\bnew zealand dollars?\b/i, "NZD"],
  [/\b(?:new )?taiwan(?:ese)? dollars?\b/i, "TWD"],
  [/\bNIS\b/, "ILS"],
  [/\bmexican pesos?\b/i, "MXN"],
  [/\bcolombian pesos?\b/i, "COP"],
  [/\bchilean pesos?\b/i, "CLP"],
  [/\bargentin(?:e|ian) pesos?\b/i, "ARS"],
  [/\bswedish (?:kronor|krona)\b/i, "SEK"],
  [/\bnorwegian (?:kroner|krone)\b/i, "NOK"],
  [/\bdanish (?:kroner|krone)\b/i, "DKK"],
  [/\bforints?\b/i, "HUF"],
  [/\bczech (?:korun[ay]|crowns?)\b/i, "CZK"],
  // Kronor, kroner and "kr" are Swedish, Norwegian, Danish or Icelandic, and pesos are several countries': named as written.
  [/\b(?:kronor|kronur|kroner|krona|krone|kr)\b|\bpesos?\b/i, ""],
];

// A "$" written beside another dollar or peso code, "$CAD", "CAD $", "($ AUD)", is that currency, not US dollars (#2044).
const DOLLAR_CODES = "cad|aud|nzd|sgd|hkd|twd|mxn|cop|clp|ars|brl|jmd|ttd";
const DOLLAR_CODE = new RegExp(String.raw`\$\s?(?=(?:${DOLLAR_CODES})\b)|(?<=\b(?:${DOLLAR_CODES})\s?)\$`, "gi");

// A "$" written after the country's name, "Canadian $", "Singapore $", and Taiwan's "NT$", is that country's dollar (#2570).
const COUNTRY_DOLLAR: [RegExp, string][] = [
  [/\bcanadian\s?\$/gi, "CAD"],
  [/\baustralian\s?\$/gi, "AUD"],
  [/\bnew zealand\s?\$/gi, "NZD"],
  [/\bsingapore(?:an)?\s?\$/gi, "SGD"],
  [/\bhong kong\s?\$/gi, "HKD"],
  [/\b(?:new )?taiwan(?:ese)?\s?\$/gi, "TWD"],
  [/\bNT\$/g, "TWD"],
  [/\bmexican\s?\$/gi, "MXN"],
];

/**
 * The currency a salary question names, as a code, or null when it names none. One that also names US dollars ("USD or
 * EUR") is USD, since the floor and target are in dollars and can go in as asked.
 */
export function askCurrency(prompt: string): string | null {
  // "kEUR", "kCHF" and "k$" are euros, Swiss francs and dollars in thousands (#2404).
  for (const [re, code] of COUNTRY_DOLLAR) prompt = prompt.replace(re, ` ${code} `);
  prompt = prompt.replace(DOLLAR_CODE, " ").replace(new RegExp(String.raw`(?<![\w$€£])k(?=(?:${K_CODES})\b|[€$£])`, "gi"), " ");
  const found = ASK_CURRENCY.filter(([re]) => re.test(prompt)).map(([re, code]) => code || prompt.match(re)![0].toUpperCase());
  if (!found.length) return null;
  return found.includes("USD") ? "USD" : found[0];
}

// 260 working days a year, the same rule discovery uses to read a day rate on a posting (#1187).
const PER: Record<Per, { n: number; how: string }> = {
  hour: { n: 2080, how: "2,080 working hours" },
  day: { n: 260, how: "260 working days" },
  week: { n: 52, how: "52 weeks" },
  fortnight: { n: 26, how: "26 fortnights" },
  month: { n: 12, how: "12 months" },
};

/**
 * The ask in the period the question uses. Every number above is a year's pay, so an hourly or monthly question gets
 * the yearly ask divided down, not "$165,000" in an hourly-rate field (#949).
 */
export function suggestSalary(i: Parameters<typeof yearlyAsk>[0] & { per?: Per | null; thousands?: boolean }): { amount: string | null; note: string; question?: string } | null {
  const r = yearlyAsk(i);
  if (!r || !r.amount) return r;
  if (!i.per && !i.thousands) return r;
  const yearly = Number(r.amount.replace(/\D/g, ""));
  const floor = parseMoney(i.floor);
  const top = i.max ?? null;
  // A yearly ask "in thousands" gets 165, not $165,000 (#1188), kept to the floor and max like a rate (#2356).
  if (!i.per) {
    const { n: k, why } = fitDivided(yearly, 1000, floor, top);
    return { ...r, amount: String(k), ...(r.question ? { question: r.question.replace(r.amount, `${k} (thousands)`) } : {}), note: `${r.note}\n• This question asks in thousands, so ${r.amount} is entered as ${k}${why}.` };
  }
  const p = PER[i.per];
  const { n: rate, why } = fitDivided(yearly, p.n, floor, top);
  const amount = usd(rate);
  return { ...r, amount, ...(r.question ? { question: r.question.replace(r.amount, `${amount} per ${i.per}`) } : {}), note: `${r.note}\n• This question asks per ${i.per}, so the ask is ${r.amount} a year divided by ${p.how}: ${amount} per ${i.per}${why}.` };
}

/**
 * A yearly ask divided by `by` and rounded. Rounding can step back outside what the yearly ask kept to: $150,000 / 2,080
 * is $72.12, and $72 an hour is $149,760 a year, under a $150,000 floor (#2077); $172,500 in thousands rounds to 173, over
 * a $172,500 max (#2356). Round down at their max, then up at the floor, so the floor wins a tie.
 */
function fitDivided(yearly: number, by: number, floor: number | null, top: number | null): { n: number; why: string } {
  let n = Math.round(yearly / by);
  let why = "";
  if (top && yearly <= top && n * by > top) {
    n = Math.floor(top / by);
    why = `, rounded down to stay within their max (${usd(top)})`;
  }
  if (floor && yearly >= floor && n * by < floor) {
    n = Math.ceil(floor / by);
    why = `, rounded up to stay at or above your floor (${usd(floor)})`;
  }
  return { n, why };
}

function yearlyAsk(i: { floor?: unknown; target?: unknown; min?: number | null; max?: number | null; basis?: "total" | "base" | null; asksBase?: boolean; asksMinimum?: boolean; currency?: string | null; asksIn?: string | null }): { amount: string | null; note: string; question?: string } | null {
  // The floor and target are US dollars: a question in another currency can't take them, and Lookout doesn't convert
  // (#1796). A posted range in another currency says so below, with the range.
  const postedOther = !!i.currency && i.currency.toUpperCase() !== "USD";
  if (i.asksIn && i.asksIn !== "USD" && !postedOther && (parseMoney(i.floor) || parseMoney(i.target) || i.min || i.max)) {
    const note = `This question asks in ${i.asksIn}. Your floor and target are in US dollars, and ${BRAND.name} doesn't convert currencies, so it left this blank.`;
    return { amount: null, note, question: `${note} What do you want to ask for, in ${i.asksIn}?` };
  }
  // The same reading discovery uses for the floor, so "150" is $150,000 in both places (#761).
  const floor = parseMoney(i.floor);
  const target = parseMoney(i.target);
  const lo = i.min ?? i.max ?? null;
  const hi = i.max ?? i.min ?? null;
  if (!lo || !hi) {
    const pick = target ?? floor;
    return pick ? { amount: usd(pick), note: `The posting gives no range, so this is your ${target ? "target" : "floor"}.` } : null;
  }
  // A range in another currency can't be held against a USD floor or target, and Lookout doesn't convert (#914).
  // The person decides, with their range shown in its own currency.
  if (i.currency && i.currency.toUpperCase() !== "USD") {
    const theirs = `${compLabel(lo, hi, i.currency.toUpperCase())}${i.basis === "total" ? " total cash including bonus" : ""}`;
    const note = `Their range (${theirs}) is not in US dollars, so ${BRAND.name} left this blank. It doesn't convert currencies or compare your floor with it.`;
    return { amount: null, note, question: `${note} What do you want to ask for, in ${i.currency.toUpperCase()}?` };
  }
  // A starting pay with no top ("$150,000+") has no max to cap the ask at; a lone top ("up to $180,000") is the cap (#2026).
  const startOnly = i.min != null && i.max == null;
  const shown = startOnly ? `${usd(lo)}+` : i.min == null ? `up to ${usd(hi)}` : `${usd(lo)} – ${usd(hi)}`;
  const range = `${shown}${i.basis === "total" ? " total cash including bonus" : ""}`;
  if (floor && floor > hi && !startOnly) {
    const note = `Your floor (${usd(floor)}) is above their posted max (${range}), so ${BRAND.name} left this blank. This role may not meet your minimum.`;
    return { amount: null, note, question: `${note} Decide whether to apply and what to ask.` };
  }
  if (i.basis === "total" && i.asksBase) {
    const note = `Their range (${range}) is total cash, but this question asks for base. Base is lower than total cash and the posting doesn't give the split, so ${BRAND.name} left this blank instead of answering with a total-cash number.`;
    return { amount: null, note, question: `${note} What base salary do you want to ask for?` };
  }
  const unsure = !i.basis && i.asksBase;
  if (startOnly) {
    // Their number is where the pay starts, not the ask: the person's target, else their floor, never below it.
    const mine = target ?? floor;
    const amount = Math.max(lo, mine ?? lo);
    const lines = [
      `How ${BRAND.name} picked ${usd(amount)} (their pay starts at ${range}, with no top posted)`,
      mine && mine > lo
        ? `• Your ${target ? "target" : "floor"} (${usd(mine)}). Their pay goes above ${usd(lo)}, so you ask for your number.`
        : `• Their starting pay. ${mine ? `Your ${target ? "target" : "floor"} (${usd(mine)}) is below it, and` : "You gave no target, and"} asking less than they start at leaves money on the table.`,
      unsure && `• The posting doesn't say whether this pay is base or total cash. Check before you send it as base.`,
    ].filter(Boolean);
    return {
      amount: usd(amount),
      note: lines.join("\n"),
      ...(unsure ? { question: `The posting doesn't say whether its pay is base or total cash. Check before you send ${usd(amount)} as base.` } : {}),
    };
  }
  // Rounding to $5k can step outside a narrow range ($101k-$102k rounds to $100k), so pull it back in (#507).
  const topQuarter = Math.min(hi, Math.max(lo, round5k(lo + 0.75 * (hi - lo))));
  // The rule, and only the rule: the top quarter, or the person's target when it sits inside the range;
  // never below their floor, never above the posted max.
  const inRange = target && target >= lo && target <= hi ? target : null;
  const amount = Math.min(hi, Math.max(inRange ?? topQuarter, floor ?? 0));
  // The strategy in three rules, each with the reason a recruiter would give (#139).
  const lines = [
    `How ${BRAND.name} picked ${usd(amount)} (their range: ${range})`,
    `• Top quarter of their range (${usd(topQuarter)}). You start high, and they still have room to come down to a number you'd take.`,
    `• Your target, if it's inside their range${inRange ? ` (${usd(inRange)})` : ""}. It's your number, and they can afford it.`,
    `• Never below your floor${floor ? ` (${usd(floor)})` : ""} or above their max (${usd(hi)}). Your walk-away number isn't your ask, and asking over budget gets you screened out.`,
    i.asksMinimum && floor && floor < lo && `• Minimum question: still answered inside their range. Naming less than they budgeted leaves money on the table.`,
    !i.basis && i.asksBase && `• The posting doesn't say whether this range is base or total cash. Check before you send it as base.`,
  ].filter(Boolean);
  return {
    amount: usd(amount),
    note: lines.join("\n"),
    ...(!i.basis && i.asksBase ? { question: `The posting doesn't say whether its range is base or total cash. Check before you send ${usd(amount)} as base.` } : {}),
  };
}
