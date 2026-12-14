# Changelog

Every production release of Lookout, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Each version is also a git tag and a [GitHub Release](https://github.com/ericseandevlin/lookout/releases). Numbers in parentheses are GitHub issues.

## [Unreleased]

Work merged to `main` (staging) and waiting for the weekly release.

## [0.7.2] - 2026-12-13

About 84 fixes since 0.7.1, most of them to auto-apply form filling and to reading pay. No database changes.

### Added
- Public pages can be found by search engines: robots.txt, a sitemap and a robots tag per page (#2193).
- Lookout reads postings from Gem, Workable and Oracle Recruiting Cloud job boards, and Greenhouse company links with `?gh_jid=` (#2235, #2209, #2219, #2237).
- Security policy and code of conduct, with reports through the private form (#1469).
- A shared list of AI-made mistakes, checked in CI, in PR review and in the visual pass (#2019).

### Changed
- Auto-apply form filling reads many more answer styles: years in words or ranges, "18 months", "Since 2016", pay-band dropdowns in pounds, euros and other currencies, and more EEO wordings (#2266, #2270, #2311, #2314, #2315, #2319, #2322, #2323, #2331, #2332, #2335, #2268, #2280, #2292, #2293, #2294, #2321).
- Pay reading handles labeled ranges, ranges with no currency on US pages, "per annum" ranges, one amount per location and pay in the job's structured data (#2211, #2213, #2215, #2223, #2244, #2245, #2246, #2288).
- Profile chips and starters fit any field, not only business jobs (#2328).
- A week of walkthrough fixes to the interview and profile: clearer wording, Try again on failures, and facts that stay private when marked private (#1662, #2328).
- The AI waits and asks again when a model is rate limited or busy, before saying it is busy (#2307).

### Fixed
- Auto-apply strips more kinds of hidden text from forms before reading them (#2201, #2217, #2226, #2227, #2228).
- Link checks catch more "this job is gone" pages, and a reopened job no longer reads as gone (#2242, #2251, #2252, #2281, #2309).
- Duplicate jobs match across metro names, "Hybrid - City" lines and Indian state codes (#2298, #2299, #2302).
- Resume drafts keep "present" for a current role and leave same-year roles alone (#2263, #2274).
- A page that asks you to make sure you submitted no longer counts as sent (#2250).

## [0.7.1] - 2026-12-06

Refine: about 270 changes since 0.7.0, almost all fixes. No database changes.

### Added
- Application review: the posting opens in a side panel and the section bar stays in place (#512).
- Interview: answers a question back, names the topic and keeps the thread; "can we stop for today?" stops (#1662).

### Changed
- Auto-apply (beta) is open to every account, not only admins. It stays off until each person turns it on, and the person still presses Submit (#1953).
- Auto-apply review: the page drives to Submit with far less text, one keyword card, no Recruiter Analysis, and a chat to revise (#1664, #1665).
- Homepage: plain, direct copy (#1345).
- RFP search reads NYC City Record, LA RAMP and Delaware Bids for matching geo answers, and drops solicitations outside the named states (#272).

### Fixed
- Link check: many more closed, filled and expired postings read as closed, and fewer live jobs are closed by mistake.
- Finds email: finds the person passed on, applied to or marked Nope are not new; pinned finds due soon still go out when a search fails.
- Pay: ranges, currencies, periods and thousands separators from many countries are read correctly; pay in an unreadable currency is never saved as dollars.
- Fill and the extension: more dates, phone country codes, consent boxes, job boards and apply pages are handled.
- Search: retries on Brave when SearXNG fails (#987); list pages are not taken for jobs; dedupe keys handle more title, city and company spellings.
- Drafting: Cancel stops before the next paid call; applications that start together share one master resume build.
- Posting text: hidden-text traps are caught in more ways.
- Walkthrough fixes from the daily new-person runs (#1662).

## [0.7.0] - 2026-11-22

The interview, a simpler Auto-apply, and about 170 changes since 0.6.2. Database changes: migrations 0033 to 0038. Set `FEATURE_INTERVIEW=on` to turn the interview on.

### Added
- Interview, behind `FEATURE_INTERVIEW`: Lookout asks one open question at a time, the way a recruiter would, and saves each answer as facts. A short answer gets one follow-up. "What Lookout knows" lists every fact and every saved application answer, with edit, delete and a private switch (#1449, #1474, #1660, #1661).
- Auto-apply (admins): "Interview me" on the keyword panel opens the interview with the missing keywords first, and a keyword moves to "In your resume" when a saved fact supports it (#1485, #1660).
- Cover letter (admins): all three strategies are written with the draft, so a switch needs no wait (#1484).
- AI settings: an optional writing model for the text people read. Empty means the main model writes (#1532).
- Referral links: Settings > Invite a friend shows each person's own link. Someone who requests access through it lands on the waitlist tagged as a referral from that person, and Admin > Metrics counts referral signups, how many joined and were active, and how many people have referred someone. Database change: migration 0033 (#527).
- Waitlist, behind `FEATURE_WAITLIST` (off in prod): `/jobs` and `/what-it-finds` pages, a "What would you want it to look for?" question, and double opt-in with a confirm email. Admin > People downloads every request as CSV. The product name now lives in `src/lib/brand.ts` for the marketing pages and waitlist. Database change: migration 0034 (#9).

### Changed
- Auto-apply (admins): each row is company and role with Review and Cancel. The on/off switch and a Settings gear sit on the title row (#1486, #1660).
- Sidebar: Search profile opens to Interview, Resume and materials, and What Lookout knows.
- Shorter text across the interview, the profile and the review page (#1531, #1534, #1535, #1536).

### Fixed
- Search: a repost brings back a find that the link check had closed (#922). "Acme, Inc." and "Acme" are one job (#1645).
- Posting text no longer shows raw HTML or escaped characters (#1481).
- Resume reading, Recruiter Analysis and People to reach: fewer false flags (#1638, #1651, #1653, #1655, #1656).
- Extension 0.2.1 and Submit: more forms are filled, and more "sent" pages are read as sent (#1647).

## [0.6.2] - 2026-11-16

Tracing and the first scaling work after the group demo, plus about 150 small fixes. No database changes. Everyone agrees to the privacy page again on their next visit, because it now lists PostHog.

### Added
- AI tracing: each OpenRouter call carries its step name, its run and a scrambled person ID, so OpenRouter Broadcast can send it to PostHog. No names, emails or text are sent (#985).
- Spend alerts: admins get an email before and when a spending cap stops searches, and a person is told when they reach their own cap (#990).
- Admin: send several invites at once, and make, list and close group links (#993).
- Admin > Metrics: the AI cost of one application, and a week-one Settings metric (#991, #992).
- First week: a tips card on the board and the search schedule in the first finds email, so people find the settings (#992).
- Health check reports low disk at 85% full, with a weekly safe prune (#995).
- Docs: a diagram of every user flow and who acts at each step (#997).

### Changed
- Scheduler runs due searches 3 at a time instead of one by one. Set with `SCHEDULER_CONCURRENCY` (#988).
- A scheduled search runs once per local day, so a late run no longer pushes the next one to the evening (#1222).
- Signed-in people can view the landing page, the sign-in page and group link pages (#999).
- One type scale across the app, and admin tables and tabs fit on phones (#1217, #1232, #1233, #1234).

### Fixed
- Spend caps count runs in flight and check before start in one step (#1038).
- Search: pay in pounds, euros and francs, day rates, decimals and bonus ranges are read correctly. More closed-posting wording is caught, and tracking tags no longer make a known job look new (#1095, #1186, #1199, #1239, #1283, #1193, and more).
- Link check: fewer live postings closed by mistake (#1026, #1027, #1083, #1101, #1103, and more).
- Auto-apply and the extension: salary asks, dates, number fields, checkboxes, radios, uploads and EEO answers are filled correctly in more forms. Saved answers no longer carry one employer's answers to the next form (#1032, #1059, #1140, #1242, #1295, #1297, and more).
- Resume drafts and Recruiter Analysis: fewer false flags and better ordering (#1265, #1281, #1282, #1299, and more).

## [0.6.1] - 2026-11-13

Fixes and polish only. About 100 small fixes, most of them to auto-apply (still a beta for admins) and to how Lookout reads pay. No new switches and no database changes.

### Added
- Search profile: download the master resume as a Word file (#780).
- Admin > Surveys: a Preview button opens each question in the real dialog. A preview saves nothing (#836).

### Changed
- Board: no hover box on the company name, a full-width row highlight and 12px column titles (#782).
- Master resume: icon buttons for edit, rebuild and download, the same as auto-apply (#801).
- Finds email: says how many more finds are on the board past the 15 it lists, and leaves out a posting another search already had (#931, #823).
- Search result names the floor or dealbreaker that kept postings off the board, not "already on your board" (#862).

### Fixed
- Search: a run fails when every scoring call fails, instead of reporting no matches. A scheduled search tries its run day again after a failed run. An hourly, weekly or monthly pay floor becomes a yearly salary. Two postings that differ only in a title parenthetical stay two finds (#920, #790, #941, #838).
- Pay reading: currency codes and symbols (SGD, NZD, HKD, AU$, euro, pound), a unit named before the range, total cash against base, "low 200s", and a list in structured data (#883, #905, #962, #945, #927, #937, #882, #850, and more).
- Link check: a live posting stays open when it says "until the position has been filled", has a "Closed Date" label or mentions maintenance. A repost of a gone posting takes the new link (#903, #957, #832, #933, #830).
- Finds email counts due dates from today in the app's time zone, not UTC (#867).
- Auto-apply: the cover letter never takes the resume's upload, and each upload gets its own file (#860, #913, #918).
- Auto-apply: Submit for me cannot send an application twice, a queued application is cancelled when its posting closes, and a posting you already applied to is never queued again (#865, #923, #827, #822).
- Auto-apply: more consent boxes, salary questions and EEO questions are answered correctly. An EEO question with no clear answer is asked, not guessed (#796, #899, #911, #949, #953, #909, #954, #961).
- Auto-apply: text hidden in a posting to catch automated applications is removed in more forms (#848, #965, #967).
- Extension: tells jobs apart on SuccessFactors, Brassring, UltiPro and iCIMS, and fills radio groups and a lone checkbox correctly (#895, #840, #852, #773, #951, #940).
- Resume drafts: date ranges, two stints at one employer, and a current job all stay correct (#925, #896, #916, #939, #907).
- Recruiter Analysis: fewer false flags on summary headings, stock openers, multipliers and letter length (#767, #769, #776, #777).

## [0.6.0] - 2026-11-11

The public face of Lookout, ahead of the first group demo. The `/next` page ships behind `FEATURE_PREVIEW`. Events and several searches per account stay switched off on production.

### Added
- Landing page at `/`: a one-page site with the headline "Stop refreshing job boards.", a product video, sign-in and Request access. Signed-in people still go straight to their board (#600).
- Group invite links: `/join/<code>` lets a whole group make accounts from one link, with an expiry date and a seat cap. Each email takes one seat and gets the normal sign-in link. Made, listed and closed with `scripts/group-invite.mjs` inside the app container (#601).
- Coming-next page at `/next`: shows features still being built, for demos, with links to send an idea or contribute. It returns 404 unless `FEATURE_PREVIEW=on` (#602).
- A clear sign-in page at `/signin`, and the sign-in screen asks for the terms agreement. Sign-out lands there (#517, #525).
- Admin > Metrics: a Growth section with waitlist signups per channel (from a `?ref=` or `?utm_source=` tag on the sign-in link), how many joined and were active last week, and invite acceptance. The waitlist keeps the channel each person first came from (#527).
- License: Lookout is open source under MIT (`LICENSE`, `license` in package.json, a License section in the README, a note in CONTRIBUTING and a decisions entry) (#424, #598).
- Auto-apply beta: personal stories on the Application answers page. Cover letters open with one true, personal line from a story that fits the company. If none fits, the letter has no personal line and the note asks one question about that company. A letter that points to a story you never gave is sent back to you (#155).
- Admin > Metrics counts the interviews and offers people report in the beta survey (#526).
- Auto-apply beta: the worker answers radio-button questions, reads Workday postings through their JSON address, and reads far more pay, closed-posting and submit-confirmation wordings (#694, #724, and many small fixes).
- Review page: keyword pills, icon buttons, a notes modal, a split Recruiter Analysis and letter strategies (#738).
- Tests for most API routes, and a test that every route sits behind the right sign-in check (#409).

### Changed
- Survey: clearer wording, and the email question only goes to people who get the email (#514).
- Finds that pay below your floor stay off the board (#740).
- A bad link or a page error now shows a Lookout page with a way back, instead of the bare Next.js default. Error pages show a reference people can quote, never the error itself (#396).
- Smaller table headers, one-line stage pills and a roomier Request access form (#523).

### Fixed
- The daily cleanup job no longer fails on prod: dates in its raw SQL go in as ISO strings (#373).
- Agent mode: finished searches save their finds again. Since several searches per account (#8), every job the external agent finished failed with "Search not found" and stayed running (#398).
- Finds email: lists only finds since the last email and skips archived ones, lists a posting two searches found once, shows a posted floor or ceiling with its currency code, and says "today" (#586, #657, #492, #347).
- Search: falls back to your target titles when the model writes no queries, gives the scorer today's date on each call, skips known postings found under a pre-redirect link, keeps a shared find's link and summary when it finds the job again, and no longer fails on an impossible posted date or out-of-range pay (#609, #608, #670, #585, #626).
- Due dates count calendar days, not hours from now (#495).

## [0.5.0] - 2026-11-07

Events and several searches per account ship switched off. They stay on staging until Eric turns them on with `FEATURE_EVENTS=on` and `FEATURE_SEARCHES=on` in the server's `.env` (#343).

### Added
- Several searches per account: a `searches` table holds each search's kind, profile answers and built search profile, and every account's board and runs belong to one search. The sidebar (and the mobile top bar) gets a search switcher: pick which search the app shows, rename one, or start a new one from the kind picker (#8).
- Bot check on Request access: with Cloudflare Turnstile keys set, the form shows Turnstile's widget and the server verifies the token before saving the request. Off until `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set (#13).
- Clickwrap consent: the welcome step needs a ticked "I agree to the Privacy Policy" box, and the version agreed to and when are stored per account. Accounts from before this, and everyone after the privacy version changes, are asked on their next visit. Terms join the box once the Terms page ships (#20) (#21).
- Terms of Service page for the beta at `/terms`: as-is beta, no guaranteed results, 18+, fair use, you own your content, auto-apply rules, ending accounts, no warranties, liability limits, changes with notice, New York law. The clickwrap box now names Terms and Privacy, so every account is asked once to agree. Linked from the sign-in footer, Settings, and the foot of both legal pages. A draft until the lawyer review (#22) (#20).
- Uptime check: GitHub calls `/api/health` on prod and staging every 5 minutes and opens an `outage` issue (emailed) when a site stays down, closing it when it is back. Quiet hours (10pm to 7am New York) hold alerts until a morning report (#12).
- Admin > Errors: unexpected server errors (API 500s, crashed pages, scheduler failures) are stored by Lookout itself and searchable for 30 days. No third-party tracker (#12).
- Retention policy, enforced daily: expired sign-in links and sessions are deleted, search logs over 12 months keep only counts and cost, and accounts unused for 12 months get one email. Deletion of idle accounts stays by hand. The privacy page gains a "How long it keeps it" section (#26).
- Run it yourself: `compose.yaml` at the repo root starts Postgres, SearXNG and Lookout on localhost; `scripts/selfhost-env.sh` writes `.env` with random secrets; sign-in links print to the log; bring your own AI key. Guide in `docs/self-host.md` (#294).
- Onboarding and Search Profile: real tabs, first-visit note, bonus context, Save then Next, inline blanks for lead-with starters, the first search waits for five answers and a resume, a clearer getting-started box and sidebar to-dos, Workplace type label, wider salary bands, new finds appear when a search ends without a reload (#251 to #256, #284, #323).
- Recruiter Analysis: scores a resume and cover letter the way a recruiter reads them, with a one-click fix for each finding (#152).
- Current pay on the profile, compared against posted ranges (#109).
- Digest: a due-soon section for pinned finds, and each find links through `/go` so clicks are counted (#304, #34).
- Admin > Metrics, Admin > Finds quality, Admin > Activity, and one-question beta surveys (switched off) (#36, #31, #35, #5).
- Link kinds for Bluesky, Threads, Mastodon and Substack (#301).

### Changed
- Sign-in sessions end after 30 days unused instead of 90 (#345).
- Privacy page: a way back into the app, a privacy@ contact address, the full subprocessor list (#251, #25).
- Plain error messages instead of "Something went wrong" (#201, #202), and a Sign out button in Settings (#197).

### Security
- Uploaded files are encrypted at rest (#16). Scripts need a per-request nonce (#14). Link fetcher, email-change link and origin check fixes (#207, #208, #209). `APP_SECRET` can rotate without losing stored secrets (#244).

### Fixed
- Accessibility: focus stays in dialogs, contrast, skip link, focus outlines, keyboard access to finds (#211 to #215).
- Revising an application no longer wipes edits saved while it ran (#200). Device names for iPhone browsers and Opera (#297).

## [0.4.0] - 2026-11-02

### Added
- Auto-applying stage: a find queued for auto-apply shows it on the board and in the spreadsheet export; canceling the application moves it back to Not applied. Finds with an open application were moved to it (#182).
- Email to any address at lookout.ericdevlin.co can be received and stored for an agent to read; nothing is sent from it. Off on production until it is configured (#178).

### Changed
- Closed, Ghosted, Not selected and Nope archive the find automatically, from the board or anywhere else that sets the stage (#180).
- Auto-apply page names the Firefox extension as the way to send (#188).

### Fixed
- Auto-apply failed at "master-resume: model did not return valid JSON": the model's thinking used up the reply budget and cut long answers off. JSON calls now turn thinking off, and a cut-off reply is retried with more room (#188).

## [0.3.0] - 2026-10-31

Auto-apply reaches production, switched on for admins only (Eric). Server-side submit stays off: applications end in the Firefox extension, where you press Submit.

### Added
- Auto-apply, end to end: read each application's form (Greenhouse, Ashby, any page via the model), draft every item with versions, notes and sources, then review, revise and approve (#39, #40, #41).
- Lookout Autofill, a signed Firefox extension: fills an approved application on the job's own page, you press Submit, and it marks the application Submitted when the thank-you page shows (#169, #172). Handles "select any that apply" questions and Greenhouse's phone Country picker (#165, #167).
- Manual submit: checklist, and resume and cover letter as ATS-safe Word files (#42).
- Resume templates (Classic, Modern, Cool) with a 10-second layout, and a master resume rebuilt once from your upload, checked against the LinkedIn PDF, fixable on Materials (#129, #131, #137).
- Keyword choices: include or leave out each keyword, with the posting line and your own line as evidence (#121).
- Salary questions show a suggested ask inside the posted range, with the math in a tooltip (#139).
- Saved application answers, reused on later forms and editable on the profile (#108).
- Voluntary EEO answers, set once with consent, encrypted, never sent to an AI (#122).

### Changed
- Drafts keep your level of ownership, keep each accomplishment with its role, ignore posting boilerplate, and never claim the posting's title as yours (#114, #129).
- Rate limits live in Postgres, so they survive restarts (#15).
- CI on every PR: typecheck, lint, tests, npm audit, Semgrep and gitleaks (#17).

### Security
- Trap instructions in postings: hidden text removed, "include the word X" cut and shown to you, trap words in drafts flagged (#116).

## [0.2.0] - 2026-10-17

### Added
- Pay listed at the bottom of a posting is found: Lookout reads the posting's structured salary, Greenhouse pay ranges and "$X - $Y" text on the full page, before trimming it for the model (#68).
- Postings that come down close themselves: each search re-checks open finds, and one confirmed gone on two searches at least 20 hours apart moves to Closed, is archived, and gets a dated note. Applied, Interview and Offer are never touched (#70).
- "Nope" stage, which also archives the find (#55).
- Admins can open a read-only view of a person's board, for testing during the beta. Each view is logged, and the privacy page says so (#47).

### Changed
- Previous and next buttons sit outside the drawer's left edge instead of in its header; arrow keys still work (#48).
- Row pin and archive icons stay quiet until hover and turn red when active, so the match score leads the row (#57, #72).

### Fixed
- The stage menu was cut off on short lists such as Archive (#56).

## [0.1.1] - 2026-10-15

### Fixed
- Notes count only when they're feedback about how Lookout reads you; other notes no longer go into searches (#49).
- Replies to Lookout emails reach a real inbox instead of disappearing (#64).

## [0.1.0] - 2026-10-14

First tagged release of the invite-only beta.

### Added
- Board, find drawer, profile, materials and settings; magic-link sign-in; invite-only access with requests and admin approval.
- Search pipeline on open models with a saved search profile ("What Lookout sees"), live progress and an after-search report with tips.
- Resume, LinkedIn PDF and links read into the profile; "Not a fit" reasons feed later searches.
- Email via Resend, nightly encrypted backups, privacy page.
- Notes save after a pause or when the drawer closes; the drawer slides in and out; previous and next between finds.

### Changed
- Auto-apply is staging-only behind `FEATURE_AUTO_APPLY`.

[Unreleased]: https://github.com/ericseandevlin/lookout/compare/v0.2.0...main
[0.2.0]: https://github.com/ericseandevlin/lookout/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/ericseandevlin/lookout/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/ericseandevlin/lookout/releases/tag/v0.1.0
