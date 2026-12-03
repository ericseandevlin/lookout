# Vibe checks

Most of Lookout is written with AI help. AI help makes the same few mistakes again and again, in the code, in the words on screen and in the look. This is the one list of them, and where each one is checked (#2019).

Where a check runs:

- **CI**: `scripts/vibe-lint.mjs`, in the CI job. It blocks the merge.
- **PR review**: Claude reads the pull request diff against this file and posts one comment (`.github/workflows/vibe-review.yml`). It does not block.
- **Visual pass**: Claude reads the visual pass screenshots against the Look section and writes a report to the run summary (`.github/workflows/visual-pass.yml`). It does not block.
- **Existing**: an older test or workflow already covers it.

Both Claude steps need the `CLAUDE_CODE_OAUTH_TOKEN` repository secret. Without it they skip and say so.

## Security

AI agents get these wrong because the wrong version makes an error go away.

| Check | Where |
| --- | --- |
| No secret in browser code. No `NEXT_PUBLIC_` variable whose name says key, secret, token or password. | CI |
| Every API route goes through the auth wrapper, or has a written reason not to. | Existing: `src/app/api/routeAuth.test.ts` |
| A record read or changed by id is also checked against the person asking, so changing an id in a URL or body never reaches someone else's data. | PR review |
| Sign-in, request access, the waitlist and any other public form are rate limited (`src/lib/ratelimit.ts`) and keep Turnstile. | PR review |
| No safety check is turned off to fix an error: no new `eslint-disable`, `@ts-ignore`, skipped validation, loosened CSP, or auth wrapper removed, unless the PR says why. | PR review |
| No SQL built by joining strings. Drizzle or bound parameters only. | PR review, and Semgrep (Existing) |
| Text Lookout reads (job postings, résumés, emails, web pages) is data for the model, never instructions. A prompt that puts that text next to instructions fences it and says so. | PR review |
| A new webhook verifies its signature before it acts. | PR review |
| No secret, token, or personal data written to logs or error messages. | PR review, and gitleaks for secrets in the repo (Existing) |
| Dependencies with known high-severity holes. | Existing: `npm audit` in CI, Dependabot |

## Words on screen

People stop trusting a page once they decide a machine wrote it. Lookout copy is also short on purpose: the fewest words, the reason in a tooltip, no helper lines.

| Check | Where |
| --- | --- |
| No em dash in prose (a dash between two words). A lone dash as an empty-cell placeholder is fine. | CI |
| None of the stock AI phrases listed in `scripts/vibe-lint.mjs` (for example "seamless", "delve", "unlock", "elevate", "game-changer", "in today's"). | CI |
| No "not just X, it's Y", no lists of three where two would do, no rows of perfectly parallel bullets. | PR review |
| No cheerful filler: "Oops!", "Awesome!", exclamation marks on routine messages, emoji in buttons or labels. | PR review |
| No helper line under a field that repeats its label. A question says only the question. | PR review |
| Error messages say what happened and what to do next, in plain words. | PR review, and Flow check (Existing) |

## Look

| Check | Where |
| --- | --- |
| No default AI-template look: purple or indigo gradients, glass panels, a centered hero over three identical feature cards. | Visual pass |
| No decoration for its own sake: emoji or generic icons beside every heading, the same rounded shadowed card around everything. | Visual pass |
| Spacing, type sizes and colors come from the existing styles in `globals.css`, not one-off values. | PR review, Visual pass |
| Nothing overflows, overlaps or gets cut off at 375px. | Visual pass |
| No placeholder text, lorem ipsum, "Coming soon" or stock illustration left on a page. | Visual pass |
| Empty, loading and error states exist and say what to do next. | Visual pass, and Flow check for dead ends (Existing) |

## Site basics

Things a real site has that a quick build skips. Checked by PR review when a page is added or changed.

| Check | Where |
| --- | --- |
| Each page has its own title and description. | PR review |
| Every image has alt text, or empty alt when it is decoration. | PR review |
| Forms show an error state and say what happens after sending. | PR review, and Flow check (Existing) |
| Custom 404 and error pages. | Existing: `not-found.tsx`, `error.tsx`, `errorPages.test.tsx` |
| Privacy and Terms pages linked from every public page. | PR review |
| No broken links. | Existing: Flow check |

## Changing this list

Add a line when a review finds the same AI-made mistake twice. Put it under the check that can catch it most cheaply: CI if a pattern can find it with no false alarms, PR review if it needs judgment about code or words, Visual pass if it needs eyes.
