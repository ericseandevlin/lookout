// Rules for scripts/vibe-lint.mjs (#2019). Kept apart so the tests can run them on plain strings.
// Each rule must find its pattern with no false alarms: anything that needs judgment belongs in
// the PR review list in docs/vibe-checks.md instead.

// A dash between two words is prose. A lone dash (an empty table cell) is not.
const EM_DASH_PROSE = /[\p{L}\p{N},.)!?'"]\s*—\s*[\p{L}\p{N}('"]/u;

// Stock phrases that make a reader decide a machine wrote the page.
export const STOCK_PHRASES = [
  "seamless", "seamlessly", "delve", "delves", "unlock", "unlocks", "elevate", "elevates",
  "game-changer", "game changer", "supercharge", "supercharges", "in today's", "harness the power",
  "revolutionize", "revolutionizes", "cutting-edge", "next-level", "effortless", "effortlessly",
  "look no further", "embark", "tapestry", "empower", "empowers", "unleash", "at your fingertips",
  "whether you're", "dive into", "dive in",
];
const PHRASE = new RegExp(`(?<![\\p{L}-])(${STOCK_PHRASES.map((p) => p.replace(/'/g, "['’]")).join("|")})(?![\\p{L}-])`, "iu");

/** Problems in one piece of user-facing text (a string literal or JSX text). */
export function copyProblems(text) {
  const out = [];
  if (EM_DASH_PROSE.test(text)) out.push("em dash in prose: use a period, colon, comma or parentheses");
  const m = text.match(PHRASE);
  if (m) out.push(`stock AI phrase "${m[1]}": say it plainly`);
  return out;
}

// 100vh is taller than the screen on phone browsers when the address bar shows. 100dvh is not.
const VH = /(?<![\w.-])100vh\b/;

/** Problems in styles: a string literal or a line of a CSS file. */
export function styleProblems(text) {
  return VH.test(text) ? ["100vh: use 100dvh, which fits phone browsers"] : [];
}

// NEXT_PUBLIC_ variables are compiled into browser code. Names for things meant to be public are allowed.
const PUBLIC_SECRET = /\bNEXT_PUBLIC_\w*?(SECRET|TOKEN|PASSWORD|PRIVATE|KEY)\w*/g;
const ALLOWED_PUBLIC = /(SITE_KEY|PUBLISHABLE_KEY|PUBLIC_KEY)$/;

/** Browser-exposed variable names that look like secrets, in a whole file's text. */
export function publicSecrets(source) {
  return [...source.matchAll(PUBLIC_SECRET)].map((m) => m[0]).filter((name) => !ALLOWED_PUBLIC.test(name));
}
