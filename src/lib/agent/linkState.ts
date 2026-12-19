/** Pure classification of a posting check, kept apart from the DB code so it's testable. */
import { BRAND } from "@/lib/brand";
import { listPage } from "./rules";

export type LinkState = "open" | "gone" | "unknown";

/** The line Lookout adds to a find's notes when it closes the posting. */
export const closedNote = (reason: string, day: string) => `Closed: the posting was gone (${reason}) as of ${day}. ${BRAND.name} archived it.`;
// Notes saved before a rename say "Lookout archived it", so the match takes the old name and the current one (#30).
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const CLOSED_NOTE = new RegExp(String.raw`^Closed: the posting was gone \(.*\) as of \d{4}-\d{2}-\d{2}\. (?:Lookout|${escapeRe(BRAND.name)}) archived it\.$`, "gm");

/** The same closed line for Postgres (newline-sensitive "n" flag), to drop closed-only notes inside a query (#1050). */
export const CLOSED_NOTE_SQL = CLOSED_NOTE.source;

/** The line Lookout adds to a closed find it keeps closed when the job comes back at a new link (#922). */
export const repostedNote = (day: string, url: string) => `Reposted on ${day}: ${url}`;
const REPOSTED_NOTE = /^Reposted on \d{4}-\d{2}-\d{2}: \S+$/gm;

/** Every line Lookout writes into notes, closed and reposted, for Postgres like CLOSED_NOTE_SQL (#1362). */
export const LOOKOUT_NOTES_SQL = `${CLOSED_NOTE.source}|${REPOSTED_NOTE.source}`;

/** A find's notes without Lookout's own closed and reposted lines: what the person wrote (#792, #1362). */
export const ownNotes = (notes: string) => notes.replace(CLOSED_NOTE, "").replace(REPOSTED_NOTE, "").trim();

// Not "from agencies" or "by email" (#1083), and not a limit on who may apply: "not currently accepting candidates who require
// visa sponsorship", "in Colorado", or "at this time for candidates who need a visa" (#2130). The job is still open.
const WHO = String.raw`(?!,? (?:from|via|by|through)\b|,?\s+(?:who|that|in|outside|located|residing|living|based|requiring|needing)\b|,?\s+for\s+(?:[\w’'-]+\s+){0,3}?(?:candidates|applicants|people|persons|residents|anyone|those|individuals|workers|contractors|students|graduates|citizens)\b)`;
const limited = (re: RegExp) => new RegExp(re.source + WHO, re.flags);

// Phrases job boards use for a posting that's no longer live. Checked against the start of the page text only.
const CLOSED = [
  // Not "no longer open to candidates requiring sponsorship" (#903), "no longer accepting candidates from agencies" (#933),
  // or "no longer accepting applications via email; apply on this page" (#1027).
  /no longer (accepting (applications|applicants|candidates)\b(?! (from|via|by (e-?mail|mail|post|phone|fax)|through (e-?mail|mail|linkedin|indeed|recruiters?|agencies))\b))/i,
  // "Live" too: "This job is no longer live" (#1451).
  // Not "no longer available to candidates outside the US" or "for applicants who need a visa": who may apply changed, the
  // job did not end (#1589). "No longer available to apply" still closes.
  // "Available", "active" and "posted" need the job as the subject, or start a sentence: "Visa sponsorship is no longer
  // available for this role" is about the visa, not the job (#933).
  // Not "Visa sponsorship for this position is no longer available": there the job is the object of "for" (#980). "For
  // this job posting" too: the guard skips one leading job noun (#1569).
  // Not "the opportunity to work fully remote is no longer available": the noun leads into something else (#1007).
  // Not "This role is no longer available as fully remote" or "no longer available in Austin": the job changed, it did not
  // end (#1494).
  // UK "This advert is no longer available" too (#2461). Seek's "This job is no longer advertised" too (#2550).
  /(?<!\b(?:for|of|to|on|with|in|about) (?:this |the |a |our )?(?:(?:job|role|position) )?)\b(job|position|posting|role|opening|requisition|listing|vacancy|opportunity|page|advert|advertisement)\b(?!\s+to\b)[^.!?\n]{0,30}?\bno longer (available|active|posted|advertised|live|open(?! to\b))\b(?!\s+(?:as|in|at)\b|\s+(?:fully\s+)?(?:remote|hybrid|on-?site)\b|\s+for\s+(?:fully\s+)?(?:remote|hybrid|on-?site)\b|\s+(?:to|for)\s+(?:[\w’'-]+\s+){0,3}?(?:candidates|applicants|people|persons|residents|anyone|those|individuals|workers|contractors|students|graduates|citizens|employees)\b)/i,
  // "Open" likewise: "Our San Francisco office is no longer open" is about the office (#1298).
  // A colon starts one only after a status label: "Visa sponsorship: No longer available" is about the visa (#1007).
  /(?:^|[.!?\n]\s*|\b(?:text|status|job status|posting status|job|posting|position|role):\s*)(?:sorry[,!]?\s*)?no longer (available|active|posted|advertised|live|open(?! to\b))\b(?!\s+(?:to|for)\s+(?:[\w’'-]+\s+){0,3}?(?:candidates|applicants|people|persons|residents|anyone|those|individuals|workers|contractors|students|graduates|citizens|employees)\b)/im,
  // Not "open until the position has been filled" or "once the position has been filled, this posting will be removed" (#903).
  // Built In's "Sorry, this job was removed at 3:14 a.m. ...": "was" with filled, closed or removed only, so "this role was
  // available to remote candidates" stays open (#1271). "Has been archived" and "was archived" too (#1279).
  // Deleted, withdrawn, unpublished, cancelled and taken down too, but not "taken down to three days a week" (#1451).
  // "No longer available" and "has been filled", but not "has been available since October 1" or "no longer filled by a
  // contractor": those describe a live job (#1935). "This job post has been filled" and "This job advert was removed" too (#1995).
  /(?<!\b(?:(?:until|till|til)(?: such time as)?|once|when|after|if|before|unless|for|of|to|on|with|in|about) (?:the |this |a |our )?(?:(?:job|role|position) )?)(?<!\b(?:each|every|any|all|no|which|whether) (?:(?:job|role|position) )?)(job|position|posting|role|requisition|opening|vacancy|opportunity|listing)( ad| advert| post)? ((is )?no longer (available|closed|removed|archived|deleted|withdrawn|unpublished|cancell?ed|taken down)(?!\s+(?:as|in|at)\b|\s+(?:fully\s+)?(?:remote|hybrid|on-?site)\b|\s+for\s+(?:fully\s+)?(?:remote|hybrid|on-?site)\b|\s+(?:to|for)\s+(?:[\w’'-]+\s+){0,3}?(?:candidates|applicants|people|persons|residents|anyone|those|individuals|workers|contractors|students|graduates|citizens|employees)\b)|(is )?has (?:already |now )?been (filled|closed|removed|archived|deleted|withdrawn|unpublished|cancell?ed|taken down)|was (filled|closed|removed|archived|deleted|withdrawn|unpublished|cancell?ed|taken down)\b)(?! to\b)/i,
  // Ending there too, as below (#1516). "Role not found", "Vacancy not found" and the other job nouns too (#2281).
  // Not as a question: "Job not found? Use our search." is a prompt in a live page's header (#2378).
  /\b(job|posting|position|page|role|vacancy|opening|listing|requisition) (was )?not found(?=\s*(?:[.!,;:|)\n-]|$))/i,
  /(?<!\b(?:until|till|til|once|when|after|if|before|unless) )this (job|position|posting|role)( ad)? (is |has )?(now )?(expired|closed|been filled)\b(?! to\b|[- ]?date\b|-)/i,
  // More wordings careers sites use (#747).
  // Not a live page's "Job Posting Expired Date: 12/31" label (#1083).
  // "This job post has expired", "This advert has expired" (#1279). "This job posting is expired", "This job opening has expired" (#1361).
  // The phrase must end there, or go on to a date: "customers whose job posting expired renew it" and "the listing has
  // expired items" are duties (#1516).
  // "This job advertisement has expired" too (#2157).
  /\b(job|posting|position|listing|vacancy|opportunity|role|advert|advertisement|opening|requisition)( ad| advert| advertisement| post| posting| opening)? (is |has )?(now )?expired\b(?![- ]?date\b)(?=\s*(?:[.!?,;:|)\n-]|$)|\s+(?:on|as of|since|and|or)\b)/i,
  // "The job you are trying to apply for is no longer available", "attempting to view" too (#1251). "Apply to" too (#1441).
  // Past tense too: "The position you tried to view has been removed", "The job posting you requested has been taken down" (#2309).
  // Any job noun: "The requisition you are looking for has been closed" (#2373).
  // "This advert has been withdrawn", "This advertisement was removed by the employer", as UK boards say (#2474). Only with
  // "this" and ending the sentence, so a marketing duty like "after our TV advert was removed from air" stays open.
  /\bthis (?:job )?(?:advert|advertisement) (?:has (?:now |already )?been|was) (?:withdrawn|removed|closed|filled|deleted|archived|unpublished|cancell?ed|taken down)(?:\s+by (?:the |this )?(?:employer|company|recruiter|advertiser|hiring (?:team|company)))?\s*(?:[.!?\n]|$)/i,
  // "Has already been filled" and "has now been removed" too (#2461).
  /(job|position|posting|role|page|requisition|opening|vacancy|listing|opportunity)( post| posting| ad| advert| listing)? you((['’]re| are| were) (looking for|(trying|attempting) to (apply (for|to)|access|view|reach|open))| (tried|attempted) to (apply (for|to)|access|view|reach|open)| requested) ((has|is|was|might have|may have) (?:already |now )?(been )?(filled|removed|closed|deleted|expired|taken down)|is no longer (available|active|open))\b/i,
  // "Oops! This job isn't available anymore", "This role is not open any longer", but not "sponsorship for this role isn't
  // available anymore": the job must be the subject, as above (#1864).
  // "The job you're looking for isn't available anymore" too (#2150), and "any more" in two words (#2608).
  /(?<!\b(?:for|of|to|on|with|in|about) (?:this |the |a |our )?)\b(job|position|posting|role|opening|listing|vacancy)( listing| posting| post| ad)?( you(['’]re| are| were) looking for)? (is not|isn['’]t) (available|open|active|live) (any ?more|any longer)\b/i,
  // A duty about such a screen is not one: "the screen that says the page you're looking for doesn't exist", "customers who
  // can't find the page they need", "users who couldn't find the page, across web" (#1553).
  /(?<!\b(?:says|said|saying|reads|shows|showing|tells (?:them|users|people|you)|like|when|if|where|that|which) (?:that )?(?:the |this )?)page you(['’]re| are| were) looking for (?:(?:has|may have|might have) (?:been )?moved or )?(doesn['’]t|does not|no longer) exists?|(?<!\bwho )(can(['’]|no)t|couldn['’]t|could not) find (that|this|the) page(?=\s*(?:[.!?\n]|$)|\s+you(?:['’]re| are| were)? (?:looking for|requested|wanted))/i,
  // A soft 404 that answers 200: "The page you requested could not be found", "This page cannot be found." (#1441).
  // "This/the X cannot be found" only as the end of the sentence, so "the job cannot be found on other boards" stays open.
  // "The page you requested does not exist." too, ending the sentence (#1754).
  // "The job you requested was not found.", "Sorry, the job you are looking for was not found." too, ending the sentence (#2558).
  // "The requested job could not be found." too (#2581).
  /\b(job|position|posting|role|page|opening|listing|vacancy|requisition)( post| posting| ad| listing)? you(?:(?:['’]re| are| were) looking for|(?:['’]ve| have)? requested) (?:was|has been|is) not found\s*(?:[.!?\n]|$)/i,
  /\b(page|job|position|posting) you(['’]ve| have)? requested (does not|doesn['’]t|no longer) exists?\s*(?:[.!?\n]|$)|\b(page|job|position|posting) you(['’]ve| have)? requested (could not|cannot|can['’]t) be found|\b(this|the)( requested)? (page|job|position|posting) (could not|cannot|can['’]t) be found\s*(?:[.!?\n]|$)/i,
  // Careers sites usually render a curly apostrophe (#734). "The page you were looking for" too (#1692).
  /(the )?(job|position|page) you(['’]re| are| were) looking for (is no longer|could not be|can(['’]|no)t be) (available|found)/i,
  // Not "Applications for this role are closed to agencies" (#1103). Any noun for the job: "this vacancy" too (#1158).
  // "Submissions for this role are closed" the same way (#2581).
  /(?:applications|submissions) (for this (job|role|position|posting|vacancy|opportunity|listing|opening) )?(are|is|have) (now )?closed\b(?! to\b)/i,
  // "Applications are no longer being accepted", but not from agencies or by email, as above (#1158). "Applications for
  // this position are no longer being accepted" too (#1732).
  // "Applications are no longer accepted" without "being" too (#2157).
  // Not "Paper applications are no longer accepted" or "... accepted in person": only that way to apply closed (#2597).
  /(?<!\b(?:paper|e-?mail(?:ed)?|mailed|faxed|posted|hard[- ]?copy|printed|walk-?in|in-?person)\s+)applications (for this (job|role|position|posting|vacancy|opportunity|listing|opening) )?(are|is) no longer (?:being )?(accepted|considered)\b(?! (from|via|in[- ]person|by (e-?mail|mail|post|phone|fax|hand)|through (e-?mail|mail|linkedin|indeed|recruiters?|agencies))\b)/i,
  // "This job posting has closed", "This vacancy has now closed", "Job Closed", but not "closed to contractors" (#760),
  // a live page's "Position Closed Date: 11/30" label or "closed-loop" (#832).
  // "This job post is closed" and "This job advert has now closed" too (#1279). "This job opening is closed" and
  // "This requisition is closed" (#1361). USAJOBS' "This job announcement has closed" (#2550).
  // Not a duty about other jobs: "every requisition is closed out", "each role is closed in Greenhouse", "the opportunity is
  // closed won" (#1493).
  /(?<!\b(?:each|every|any|all|no|which|whether) (?:(?:job|role|position) )?)\b(job|posting|position|role|vacancy|opportunity|listing|advert|advertisement|opening|requisition)( posting| post| ad| advert| advertisement| opening| announcement)? (is |has )?(now )?closed\b(?! to\b|[- ]?date\b|-|\s+(?:out|won|lost)\b)/i,
  // "This job is closed to new applicants", "This position is now closed to further applications": closed to everyone new,
  // not to one group as in "closed to contractors" above, and not from agencies or by email (#1754).
  /\b(job|posting|position|role|vacancy|opportunity|listing|advert|opening|requisition)( posting| post| ad| advert| opening)? (is |has )?(now )?(been )?closed to (all )?(new|further|additional|any more|more) (applicants|applications|candidates|submissions)\b(?!,? (from|via|by|through)\b)/i,
  // Not "not accepting applications at this time from third-party recruiters" (#1083).
  limited(/not accepting applications (for this (job|role|position)|at this time)/i),
  // Only as the page's own message, ending the line, sentence or title: "Own our 404 page not found experience" and "Page
  // not found errors are something you'll debug" are duties (#1516).
  /(?:\bpage not found|\b404\b.{0,40}(not found|doesn.t exist))(?=\s*(?:[.!?,;:|)\n-]|$))/i,
  // Stock closed-job pages (#1427): "This job no longer exists", "The job you are looking for does not exist", "Sorry, this
  // job is not available". Only as the end of the sentence, so "a role that doesn't exist yet" or "this role is not
  // available for visa sponsorship" stay open.
  /\b(job|position|posting|role|opening|listing|vacancy|requisition)( listing| posting| post| ad)?\b[^.!?\n]{0,40}?\b(no longer exists?|does(?:n['’]t| not) exist)( anymore| any longer)?\s*(?:[.!?\n]|$)/i,
  // Not "sponsorship for this role is not available": the job must be the subject, as above (#2608).
  /(?<!\b(?:for|of|to|on|with|in|about) )\b(this|the) (job|position|posting|role|opening|listing|vacancy)( you(['’]re| are) looking for)? is (currently )?not available( any ?more)?\s*(?:[.!?\n]|$)/i,
  // "This job is not open for applications." Only as the end of the sentence, so "not open for applications until March"
  // and "not open to applicants who need sponsorship" stay open (#2608).
  /(?<!\b(?:for|of|to|on|with|in|about) )\b(this|the) (job|position|posting|role|opening|listing|vacancy|requisition)( listing| posting| post| ad)? is (currently |now )?not (currently )?open (for|to) (new |further )?(applications|applicants|candidates|submissions)\s*(?:[.!?\n]|$)/i,
  // Recruitee, Personio and many European boards call a posting a job offer: "This job offer has expired", "This offer is
  // no longer available" (#2608). Only "this" or "the" offer as the end of the sentence, so "what we offer" and "the offer
  // is no longer available after 5 days" stay open.
  /\b(this|the) (job |employment )?offer (?:has (?:now |already )?(?:expired|ended|been (?:filled|closed|removed|withdrawn|deleted|archived|taken down))|is (?:now )?(?:no longer (?:available|active|open|online|valid)|(?:closed|expired|unavailable|inactive)))\s*(?:[.!?\n]|$)/i,
  // "This job is unavailable", "This position is currently unavailable." Only as the end of the sentence, so "this role is
  // unavailable for visa sponsorship" stays open (#1800). "Temporarily unavailable" proves nothing, below.
  // "This job is inactive", "This job has been deactivated by the employer", "This job is no longer listed" too, ending the
  // sentence the same way, so "this role is inactive until Q2" stays open (#2150). "On our careers site" may end it (#2398).
  // A headline with no "this" or "the", "Job posting has been deactivated", at the start of a line or sentence (#2581).
  /(?:\b(this|the) |(?:^|[\n.!?:])\s*)(job|position|posting|role|opening|listing|vacancy)( listing| posting| post| ad)? (?:is (currently |now )?(?:unavailable|inactive)|(?:is|was|has been) (?:now )?(?:deactivated|unlisted|taken offline)|is no longer (?:listed|published))(?:\s+by (?:the |this )?(?:employer|company|recruiter|hiring (?:team|company)))?(?:\s+(?:on|at) (?:our|this|the) (?:careers? (?:site|page)|web ?site|site|job board|board))?\s*(?:[.!?\n]|$)/i,
  // "This job may have been removed or filled", "this position may have been filled or removed", ending the sentence, so
  // "this job may have been posted on other sites" stays open (#2398).
  /\b(this|the) (job|position|posting|role|opening|listing|vacancy)( listing| posting| post| ad)? (?:may|might) have been (?:removed|filled|closed|deleted|taken down|expired)(?:,? (?:or|and) (?:removed|filled|closed|deleted|taken down|expired))?\s*(?:[.!?\n]|$)/i,
  // "This job is no longer published" and "This job has been taken offline", in the pattern above (#2252).
  // "We couldn't find the job you were looking for", "Sorry, we can't find that job", ending the sentence; "we" must say it,
  // so "candidates who can't find the job" in a duty stays open (#2252).
  /\bwe (?:can(?:['’]|no)?t|couldn['’]t|could not|(?:are|were) unable to) find (?:that|this|the) (?:job|position|posting|role|opening|listing|vacancy)(?: you(?:['’]re| are| were)? (?:looking for|requested|wanted))?\s*(?:[.!?\n]|$)/i,
  // "We've filled this position", ending the sentence, so "we've filled this role twice before" stays open (#2150).
  /\bwe(?:['’]ve| have) (?:now |already )?filled (?:this|the) (?:job|position|role|opening|vacancy)\s*(?:[.!?\n]|$)/i,
  // "The employer has closed this job", "The recruiter has removed this posting" (#2475). Only with "this" and ending the
  // sentence, so a duty like "make sure the recruiter has closed the requisition in Workday" stays open.
  /\b(?:employer|recruiter|company|advertiser|hiring (?:company|team|manager)) has (?:now |already )?(?:closed|filled|removed|withdrawn|deleted|archived|taken down) this (?:job|position|posting|role|opening|listing|vacancy|requisition|advert|advertisement)(?: (?:listing|posting|post|ad|advert))?\s*(?:[.!?\n]|$)/i,
  // "This job is not accepting new applications", but not from agencies or by email, as above (#1800).
  limited(/\b(job|position|posting|role|opening|listing|vacancy|requisition)( listing| posting| post| ad)? is (currently |now )?not accepting (any )?(new |further |more )?(applications|applicants|candidates|submissions)\b/i),
  // A banner alone on its line: "Position filled", "Job filled", "Not accepting applications" (#1800), "Job Not Available" (#2373),
  // "Job unavailable" (#2398).
  /(?:^|\n)\s*(?:(?:this )?(?:job|position|role|posting|vacancy) (?:has been )?filled|not (?:currently )?accepting (?:new )?applications|(?:job|position|role|posting|vacancy|listing) (?:not available|unavailable))\s*[.!]?\s*(?:\n|$)/i,
  // A status label alone on its line, as school, government and small ATS boards mark a closed job: "Job Status: Closed",
  // "Status: Filled", "Posting Status: Expired", and a "Position cancelled" banner (#2493). The label starts the line, so
  // "Application status: Closed" or "Visa status: expired" stays open, and "Status: Open" is open.
  /(?:^|\n)[ \t]*(?:(?:(?:job|posting|position|requisition|vacancy|opening|listing)[ \t]+)?status[ \t]*:?\s*(?:closed|filled|expired|cancell?ed|withdrawn)|(?:this )?(?:job|position|role|posting|vacancy|requisition) (?:has been )?(?:cancell?ed|withdrawn))[ \t]*[.!]?[ \t]*(?:\n|$)/i,
  // "This position is not currently accepting applications", but not from agencies or by email, as above.
  limited(/\b(is|are) not currently accepting (applications|applicants|candidates)\b/i),
  // "Applications closed" on its own line, "Closed for applications" too (#1887), and "The application deadline has passed".
  /(?:^|\n)\s*(?:applications? (?:are )?closed|closed (?:to|for) (?:new )?applications)\s*[.!]?\s*(?:\n|$)/i,
  /\b(application|applications|submission) deadline (has|have) (now )?passed\b/i,
  // "Applications closed on 5 December 2026", "Applications closed on Dec 5", "Applications closed as of 2026-12-05": past
  // tense with a date after it (#2476). "Applications close on 31 December" is still ahead and stays open.
  /\bapplications? closed (?:on|as of) (?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,? )?(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\d{4}-\d{2}-\d{2}\b|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b)/i,
  // "The deadline to apply for this job has passed", "The deadline for this position has passed", "The application
  // deadline for this role has now passed" (#1714). The job or applying must follow "deadline".
  // "The closing date for this vacancy has passed", as UK and public-sector boards say (#2157). It needs "has passed", so a
  // live page's "Closing date: December 31, 2026" stays open.
  /\bclosing date(?: for (?:applications|applying|submissions|(?:this|the) (?:job|role|position|posting|vacancy|opening|opportunity)))?\s+has (?:now |already )?passed\b/i,
  /\bdeadline (?:to apply|for (?:applications|applying|submissions|(?:this|the) (?:job|role|position|posting|vacancy|opening|opportunity)))\b[^.!?\n]{0,40}?\bhas (?:now |already )?passed\b/i,
  // "We're no longer hiring for this role", "We are no longer recruiting for this position" (#1458). The job must follow,
  // so "no longer hiring for our old office" or "we're no longer recruiting through agencies" stays open.
  /\bno longer (hiring|recruiting) for (this|the) (job|role|position|posting|opening|vacancy|requisition|opportunity)\b/i,
  // "Hiring for this role has paused", "Recruiting for this position has ended", "Recruitment for this vacancy has now
  // closed", "Hiring is on hold for this role" (#1864). The job must be named, so "hiring is paused for our Berlin office" or
  // "we paused hiring last year" stays open.
  /\b(hiring|recruiting|recruitment|the search) for (this|the) (job|role|position|posting|opening|vacancy|requisition|opportunity) (is |has )?(now |currently )?(been )?(paused|(?:put |placed )?on hold|suspended|ended|concluded|closed|complete|completed)\b(?! to\b)/i,
  // "Hiring is closed for this role", "Recruiting is now closed for this position" too (#2743).
  /\b(hiring|recruiting|recruitment) (?:(is|has been) (now |currently )?(paused|(?:put |placed )?on hold|suspended|closed)|has (now )?(ended|closed|concluded)) for (this|the) (job|role|position|posting|opening|vacancy|requisition|opportunity)\b/i,
  // "This position is no longer being recruited", "This role is no longer being advertised", ending the sentence, so "this
  // role is no longer being recruited through agencies" stays open (#2743).
  /\b(this|the) (job|position|posting|role|opening|vacancy|requisition)( listing| posting| post| ad)? (?:is|are) no longer being (?:recruited(?: for)?|advertised)\s*(?:[.!?\n]|$)/i,
  // "Expired job" or "Expired posting" alone on its line, as a banner (#2743). Singular only, so an "Expired jobs" tab stays open.
  /(?:^|\n)\s*expired (?:job|posting|listing|vacancy|position|job (?:posting|listing|ad))\s*[.!]?\s*(?:\n|$)/i,
  // "This role is on hold", only as the end of the sentence (#1864). "Put" or "placed" on hold too (#2566).
  /\b(this|the) (job|position|posting|role|opening|vacancy|requisition)( posting| post| ad)? (?:is (currently |now )?|has (?:now )?been (?:put |placed ))on hold\s*(?:[.!?\n]|$)/i,
  // "This job is archived", "This job is paused", "This role has been paused", the same way. Only with "this", so a duty like
  // "make sure the job is archived" stays open, and "this role is paused until Q2" stays open too (#2559).
  /\bthis (job|position|posting|role|opening|listing|vacancy|requisition)( listing| posting| post| ad)? (?:is (currently |now )?(?:paused|archived)|has (?:now )?been paused)\s*(?:[.!?\n]|$)/i,
  // "This posting has ended", "This job listing has now ended", "This position is filled", "This role is now filled",
  // only as the end of the sentence and with the job as the subject, so "the position is filled on a rolling basis" and
  // "our contract for the role has ended" stay open (#1995). "Until the position is filled" is a condition, as above.
  /(?<!\b(?:for|of|to|on|with|in|about) )\b(this|the) (job|position|posting|role|opening|listing|vacancy|requisition)( listing| posting| post| ad| advert)? (?:has (now |already )?ended|is (now |already )?(?:filled|ended))\s*(?:[.!?\n]|$)/i,
  // "The application window has closed", "The application period for this job is over", "The window to apply has
  // closed" (#1887). "The application window closes Friday" is a deadline still ahead and stays open.
  /\b(?:application|applications|submission|hiring) (?:window|period)(?: for (?:this|the) (?:job|role|position|posting|vacancy|opening|opportunity))? (?:has |is )?(?:now |already )?(?:closed|ended|over|expired)\b(?! to\b)|\bwindow to apply(?: for (?:this|the) (?:job|role|position|posting|vacancy|opening|opportunity))? (?:has |is )?(?:now |already )?(?:closed|ended|over)\b(?! to\b)/i,
  // "This job is closed to applications", "This role is closed for applications", only as the end of the sentence, so
  // "closed to applicants outside the EU" stays open (#1887).
  /\b(job|posting|position|role|vacancy|opportunity|listing|advert|opening|requisition)( posting| post| ad| advert| opening)? (is |has )?(now )?(been )?closed (?:to|for) (?:applications|applicants|candidates|submissions)\s*(?:[.!?\n]|$)/i,
  // "Applications are no longer open", ending the sentence, so "no longer open to agencies" stays open (#1887).
  /(?<!\b(?:paper|e-?mail(?:ed)?|mailed|faxed|posted|hard[- ]?copy|printed|walk-?in|in-?person)\s+)\bapplications (for this (job|role|position|posting|vacancy|opportunity|listing|opening) )?(are|is) no longer (open|available)\s*(?:[.!?\n]|$)/i,
  // "We have stopped accepting applications for this job", but not from agencies or by email, as above (#1458).
  limited(/\b(have|has|we['’]ve) (now )?stopped accepting (applications|applicants|candidates)\b/i),
  // The same notice in German, French, Spanish, Italian, Dutch and Portuguese, as StepStone, jobs.ch, InfoJobs and the like
  // show it (#2587). The job must be the subject, with "this" or "the" before it, so "Visa-Sponsoring ist nicht mehr
  // verfügbar" and "Die Stelle ist ab sofort zu besetzen" (to be filled now) stay open.
  // Not when a "for", "in" or "to" follows: "no está disponible para trabajo remoto" or "n'est plus ouvert au télétravail"
  // limits who may apply or how, as in English (#1589, #1494). "Pourvu en interne" (filled internally) is still closed (#2598).
  /(?<![\p{L}])(?:diese|die|das)\s+(?:stelle|stellenanzeige|stellenausschreibung|stellenangebot|anzeige|ausschreibung|position|vakanz|jobanzeige)\s+(?:ist|wurde)\s+(?:leider\s+)?(?:nicht mehr (?:verfügbar|aktiv|online|ausgeschrieben|vorhanden)|(?:bereits |schon )?(?:besetzt|vergeben|abgelaufen|geschlossen|deaktiviert|entfernt|gelöscht|archiviert))(?![\p{L}])(?!\s+(?:para|pour|per|für|voor|au|aux|em|en|in|a|als|como|comme|come)\s+(?!intern[ae]?\b|internamente\b))/iu,
  /(?<![\p{L}])(?:cette|l['’]|le|la|ce)\s*(?:offre(?: d['’]emploi)?|annonce|poste)\s+(?:n['’]est plus (?:disponible|active|en ligne|d['’]actualité|ouverte?|valable)|a expiré|a été (?:pourvue?|supprimée?|retirée?|clôturée?|fermée?|désactivée?)|est (?:expirée?|clôturée?|pourvue?|fermée?|désactivée?))(?![\p{L}])(?!\s+(?:para|pour|per|für|voor|au|aux|em|en|in|a|als|como|comme|come)\s+(?!intern[ae]?\b|internamente\b))/iu,
  /(?<![\p{L}])(?:esta|este|la|el)\s+(?:vacante|oferta(?: de (?:trabajo|empleo))?|puesto|anuncio|empleo)\s+(?:ya no está (?:disponible|activ[oa]|vigente|publicad[oa])|no está disponible|ha (?:caducado|expirado|finalizado)|(?:está|ha sido) (?:cerrad[oa]|cubiert[oa]|finalizad[oa]|eliminad[oa]|retirad[oa]|caducad[oa]|expirad[oa]))(?![\p{L}])(?!\s+(?:para|pour|per|für|voor|au|aux|em|en|in|a|als|como|comme|come)\s+(?!intern[ae]?\b|internamente\b))/iu,
  /(?<![\p{L}])(?:questa|quest['’]|l['’]|la)\s*(?:offerta(?: di lavoro)?|posizione|annuncio|inserzione)\s+(?:non è più (?:disponibile|attiv[ao]|valid[ao]|aperta)|è (?:scadut[ao]|chius[ao])|è stat[ao] (?:chius[ao]|rimoss[ao]|coperta|ricoperta))(?![\p{L}])(?!\s+(?:para|pour|per|für|voor|au|aux|em|en|in|a|als|como|comme|come)\s+(?!intern[ae]?\b|internamente\b))/iu,
  /(?<![\p{L}])(?:deze|de)\s+(?:vacature|functie|advertentie|baan)\s+is\s+(?:niet meer (?:beschikbaar|actief|online|open)|(?:al |inmiddels )?(?:verlopen|gesloten|vervuld|ingevuld|verwijderd))(?![\p{L}])(?!\s+(?:para|pour|per|für|voor|au|aux|em|en|in|a|als|como|comme|come)\s+(?!intern[ae]?\b|internamente\b))/iu,
  /(?<![\p{L}])(?:esta|essa|a)\s+(?:vaga|oferta(?: de emprego)?|posição|oportunidade)\s+(?:(?:já )?não está mais disponível|não está (?:mais )?(?:disponível|ativa)|(?:já )?foi (?:encerrada|preenchida|removida|fechada)|está (?:encerrada|expirada|fechada))(?![\p{L}])(?!\s+(?:para|pour|per|für|voor|au|aux|em|en|in|a|als|como|comme|come)\s+(?!intern[ae]?\b|internamente\b))/iu,
  // A bare headline on its own line or after a label: "Vaga encerrada", "Oferta caducada", "Stelle besetzt", "Offre expirée".
  /(?:^|[\n:])\s*(?:vaga (?:encerrada|expirada|fechada)|oferta (?:caducada|expirada|cerrada|encerrada)|stelle (?:besetzt|vergeben)|offre (?:expirée|clôturée|pourvue)|vacature (?:verlopen|gesloten))[.!]?\s*(?:\n|$)/iu,
];
// Pages that prove nothing either way.
// Only a maintenance page's own wording: "the creation and maintenance of our design system" is a live posting (#933).
const NOT_A_VERDICT = [
  /(down|offline|closed|unavailable) (for|due to) (scheduled |planned )?maintenance|(under|undergoing) (scheduled )?maintenance|(scheduled|planned) maintenance|maintenance (mode|window|in progress|underway)/i, /temporarily unavailable/i, /access denied|forbidden|captcha|verify you are human|enable javascript/i];

// "Till" and "'til" read the same as "until" (#1101).
// "Until such time as this position has been filled", "as soon as the role is filled": a condition about the future (#980).
// "Once the role is filled, the posting is closed" leads in a clause early, so these count anywhere in the sentence.
const CONDITION = /\b(until|till|til|as soon as|once(?! again\b)|when|whenever|if|unless)\b/i;
// "After" and "before" are mostly prepositions ("After careful consideration, this position has been filled"), so they
// count only in the clause right before the phrase (#1006).
const NEAR_CONDITION = /\b(after|before)\b/i;

// A closed phrase someone reports is a duty about such a screen: "the page that tells seekers this job has expired", "the
// page where a job posting has expired" (#1591). Checked in the clause right before the phrase.
const REPORTED = /\b(tells?|telling|told|says|saying|shows|showing|displays|displaying|warns?|warning|notif(?:y|ies|ying)|explains?|lets? (?:\w+ ){1,2}know|where)\b/i;
// A condition right after the phrase makes it a rule about other postings: "a listing is no longer live once the role is
// filled" (#1591).
const THEN_CONDITION = /^\s*(?:once|when|whenever|after|until|till|if|as soon as)\b/i;

// A closed phrase given as an example is copy to write, not the page's own message: "write error messages like 'This job
// is no longer available'" or "rewrite \"Page not found\"" (#1620): an opening quote not yet closed before the phrase, or
// "like" or "such as" right before it, but not "looks like this job is no longer available". A closing quote ("Senior Designer" is ...) follows a word, so it doesn't count.
const QUOTED = /(?:^|[\s(\[:])["“‘'][^"“”‘’'\n]{0,40}$|(?<!\b(?:looks?|looked|seems?|seemed|sounds?) )\b(?:like|such as)\s+(?:(?:the|this|a|your|our)\s+)?$/i;

/**
 * The text after a closed phrase leads with a condition on it. Across a line break only a lowercase word carries the
 * sentence on: a banner with no full stop ("This position has been filled") above "If you are interested in other
 * roles, ..." is a new sentence, not a condition (#1765).
 */
const thenCondition = (after: string) => THEN_CONDITION.test(after) && !/^[ \t]*\n\s*[A-Z]/.test(after);

const lastOf = (s: string, marks: string[]) => Math.max(...marks.map((c) => s.lastIndexOf(c)));

// A repost's note about the earlier posting: "Previous posting expired, this is a new one", "the original listing was
// removed by mistake", "our last opening closed fast". The phrase is about another posting, not this page (#2154).
const OTHER_POSTING = /\b(?:previous|prior|earlier|original|former|old|older|last|other)\s+(?:[a-z-]+\s+)?$/i;

// The same sentence goes on to say the job is open again: "The position was filled last year, and has now reopened", "This
// role was closed in 2023 and is now open again" (#2251). Not "and will not be reopened".
const REOPENED = /^(?:(?!\b(?:not|never)\b|n['’]t\b)[^.!?\n;])*?\b(?:re-?opened|open again|back open|(?:is|are) now open|now open(?:ed)? (?:again|for applications))\b/i;

/**
 * A closed phrase counts unless it is led into with a condition (#980), reported, followed by a condition (#1591),
 * quoted as an example (#1620), about an earlier posting (#2154), or followed by the job reopening (#2251).
 */
function saysClosed(r: RegExp, text: string) {
  for (const m of text.matchAll(new RegExp(r.source, r.flags.includes("g") ? r.flags : `${r.flags}g`))) {
    // A match can start on the separator before the phrase ("\nNo longer available"): look back from the phrase itself,
    // not from the line above (#1006).
    const before = text.slice(0, m.index + (/^[.!?:;\n\s]*/.exec(m[0])?.[0].length ?? 0));
    const sentence = before.slice(lastOf(before, [".", "!", "?", "\n", ";"]) + 1);
    const clause = sentence.slice(lastOf(sentence, [",", ":"]) + 1);
    if (REPORTED.test(clause) || QUOTED.test(before) || OTHER_POSTING.test(clause) || thenCondition(text.slice(m.index + m[0].length)) || REOPENED.test(text.slice(m.index + m[0].length))) continue;
    if (!CONDITION.test(sentence) && !NEAR_CONDITION.test(clause)) return true;
  }
  return false;
}

/** The job board sent the link on with its "this job is closed" mark, on any address along the way (#1099, #1925, #1927). */
export function boardSaysClosed(finalUrl: string, via: string[] = []): boolean {
  return [...via, finalUrl].some((u) => /[?&](?:(?:error|not_found)=true|error=(?:404|410))(?![\w.-])/.test(u));
}

/** via: the addresses the fetch was redirected to on its way to finalUrl (#1925). */
export function classifyPage(status: number, text: string, finalUrl = "", via: string[] = []): { state: LinkState; reason: string } {
  if (status === 404 || status === 410) return { state: "gone", reason: `page answered ${status}` };
  // Greenhouse sends a closed job to the company's board with ?error=true, Workable with ?not_found=true (#1099). The board
  // may then send it on to the company's careers page (Airbnb, Stripe, Figma), so any address on the way counts (#1925).
  // Jobvite sends one to the company's job list with ?error=404 (#1927).
  if (boardSaysClosed(finalUrl, via)) return { state: "gone", reason: "the job board says it's closed" };
  if (status !== 200) return { state: "unknown", reason: `page answered ${status}` };
  const head = text.slice(0, 2500);
  // Closed wording wins: real "job not available" pages often mention maintenance or sign-in somewhere too.
  if (CLOSED.some((r) => saysClosed(r, head))) return { state: "gone", reason: "page says it's closed" };
  if (NOT_A_VERDICT.some((r) => r.test(head))) return { state: "unknown", reason: "site unavailable or blocked" };
  return { state: "open", reason: "posting is up" };
}

/**
 * The job link was sent up to its own board's list of jobs, as Breezy does with a job that's gone: same host, a path
 * that holds the job's path, and a page listPage reads as a list (#1928). Narrow so no live job closes on it: a locale or
 * /apply redirect is not a parent path, and a login or careers site on another host proves nothing.
 */
export function sentToBoardHome(jobUrl: string, finalUrl: string): boolean {
  let job: URL, landed: URL;
  try {
    job = new URL(jobUrl);
    landed = new URL(finalUrl);
  } catch {
    return false;
  }
  const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
  if (host(job) !== host(landed)) return false;
  const path = (u: URL) => u.pathname.replace(/\/+$/, "").toLowerCase();
  const [from, to] = [path(job), path(landed)];
  if (from === to || !from.startsWith(`${to}/`)) return false;
  return listPage(finalUrl) && !listPage(jobUrl);
}
