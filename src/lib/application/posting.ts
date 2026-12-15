/**
 * Job postings carry company boilerplate around the real description: recruiting-fraud warnings,
 * EEO and accommodation statements, privacy notices, tracking tags. None of it describes the job,
 * and none of it belongs in a resume or cover letter (#114).
 */

const BOILERPLATE = [
  // tracking tags and link stubs
  /^#\S+$|^(click|learn more) here\.?$|curious how .* fits into/i,
  /employeerights@/i,
];

// Each notice below uses words that are also the job for some roles: user research ("live conversations with
// customers"), payments ("never request payment details twice"), HR ops (E-Verify, accommodation requests, affirmative
// action plans) and health plans ("California residents"). A line is the notice only with words that speak to applicants
// (#1495), the same way fraud needs hiring words (#509) and privacy law needs a notice (#651).
const FRAUD_NOTICE = /never (ask|request).*(payment|money|bank|fee)|official (company )?email|do not hire (someone )?through|verify (the|that the) (opportunity|recruiter)|real human connection|live conversations? with/i;
const EEO = /equal (employment )?opportunity|\beeo\b(?!-\d)|reasonable accommodation|affirmative action|e-verify|protected (veteran|class)|without regard to (race|sex|age)|fair chance|arrest (and|or) conviction|background check (is|will be)|pay transparency (act|law)/i;
const EEO_NOTICE = /\b(is|are) (an?|proud)\b|applicant|candidate|\bapplying\b|\bapply\b|qualified|employer\b|employment|on the basis of|because of|regardless of|without regard|committed to|participat|https?:\/\/|\bcontact\b|please|if you (need|require)|(request|need)(s|ing)? (an?|for|for an?) (reasonable )?accommodation|hiring process|offer of employment|we (are|will|do)\b/i;
const FRAUD_AUDIENCE = /\byou(r)?\b|communicat|contact|legitimate|personal (information|details)|sensitive|beware|caution/i;
const PRIVACY = /california residents|personal (information|data) (we|that we) collect/i;
const PRIVACY_NOTICE = /privacy|personal (information|data)|\bnotice\b|\bccpa\b|\bcpra\b|collect|https?:\/\//i;

// Privacy law and discrimination are the job for privacy, compliance and ML fairness roles; they're a notice only
// when the line speaks to applicants or links out (#651), the same way fraud needs hiring words (#509).
const LEGAL = /discriminat|privacy (notice|policy|statement)|\bccpa\b|\bgdpr\b|data protection (laws?|regulations?|officer|notice|act|rights)/i;
const NOTICE = /applicant|candidate|employee|employer|\bapplying\b|we collect|your (personal|data|information)|click here|learn more|https?:\/\/|residents|on the basis of|because of|regardless of/i;

// "Fraud" alone is the job for fraud and trust and safety roles; it's a notice only when it talks about hiring (#509).
const FRAUD = /scam|fraud|phishing|impersonat/i;
const HIRING = /recruit|candidate|applicant|job (offer|seeker|opening|posting)|offer letter|hiring process|\binterviews?\b|employment (offer|opportunit)|on (our )?behalf/i;

// A short heading ("EEO Statement", "Equal Opportunity Employer") is the notice itself. The "EEO-1" report is a task, not
// the notice: "Prepare EEO-1 reporting each year" stays (#2432).
const short = (p: string) => p.split(/\s+/).length <= 5;

const isBoilerplate = (p: string) =>
  BOILERPLATE.some((re) => re.test(p)) ||
  (FRAUD.test(p) && HIRING.test(p)) ||
  (FRAUD_NOTICE.test(p) && (HIRING.test(p) || FRAUD_AUDIENCE.test(p))) ||
  (EEO.test(p) && (short(p) || EEO_NOTICE.test(p))) ||
  (PRIVACY.test(p) && PRIVACY_NOTICE.test(p)) ||
  (LEGAL.test(p) && NOTICE.test(p));

/** Drop boilerplate paragraphs, keep everything that describes the job and the company. */
export function stripBoilerplate(text: string) {
  return text
    .split("\n")
    .filter((p) => !isBoilerplate(p.trim()))
    .join("\n");
}

// The hiring process itself, and a hiring word on its own ("Interviews", "Applications"). Candidate, applicant and
// accommodation only on their own or as the hiring process ("ideal candidate", "qualified applicants", "reasonable
// accommodation"): "candidate experience", "applicant tracking systems" and "accommodation booking" are the job (#1457).
// "E-Verify" and the "EEO-1" report are the job for HR ops roles: they count when the posting body names them (#2432).
// Opportunity only alone or in the hiring sense ("exciting opportunity", "career opportunities"): "market opportunity" and
// "business opportunities" are the job for product and strategy roles (#1609).
const JUNK =
  /^(candidates?|applicants?|accommodations?)$|\b(ideal|successful|qualified|strong|right|selected|prospective|potential|eligible|interested|great) (candidates?|applicants?)\b|\b(candidates?|applicants?) (must|should|will|who|with)\b|reasonable accommodation|(?<!\be-?)verify|equal opportunit|\beeo\b(?!-\d)|open (roles|positions)|\bapply\b|\b(hiring|interview|application|recruiting) process|job (posting|description)|^((career|job|employment|exciting|great|unique|amazing|rare|this|an?) )?opportunit(y|ies)$|^(the )?(recruit\w*|hiring|interviews?|applications?)$/i;
// Words that are boilerplate in most postings but the job itself in some (fraud analyst, insurance PM, social media manager) (#509).
// Hiring words too: "user interviews", "web applications" and "hiring designers" are the job (#803), and so are
// "candidate experience" and "applicant tracking systems" (#1457).
const TOPIC = /e-?verify|\beeo-\d|scam|fraud|benefit|insurance|401\s?\(?k|\bpto\b|parental|privacy|e-?mail|social media|recruit|hiring|interview|application|candidate|applicant|accommodation/i;

/**
 * Keywords that describe the hiring process or the posting itself, not the job. With the posting, a topic word
 * still counts when the job text (boilerplate stripped) uses it.
 */
// One generic word on its own says nothing an applicant tracking system screens for (#1485). Two words can: "design
// tools", "craft beverages", "portfolio management" stay.
const GENERIC =
  /^(tools?|capabilit(y|ies)|craft|portfolio|skills?|experience|expertise|knowledge|abilit(y|ies)|work|teams?|quality|impact|excellence|passion|vision|results?|growth|success|solutions?|products?|initiatives?|process(es)?|projects?|business|environment|role|responsibilit(y|ies)|culture|values|mission|innovation|ownership|collaboration|detail|details|creativity|curiosity|drive|judgment|judgement|problems?|outcomes?|stakeholders?|customers?|users?|partners?)$/i;

export const isJunkKeyword = (term: string, posting?: string) => {
  const t = term.trim();
  if (JUNK.test(t) || GENERIC.test(t)) return true;
  if (!TOPIC.test(t)) return false;
  return !posting || !new RegExp(`(?<!\\w)${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`, "i").test(stripBoilerplate(posting));
};

// --- Traps (#116): text planted to catch automated applications. Never obey it silently.

export type Trap = { text: string; words: string[]; hidden: boolean };

const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*(0+(\.0*)?|\.0+)(px|pt|em|rem|%)?\s*(;|"|'|!)|font-size\s*:\s*1px|opacity\s*:\s*0(\.0*)?\s*(;|"|')|(?<![\w-])color\s*:\s*(#fff(fff)?\b|white\b|rgba?\(\s*255\s*,\s*255\s*,\s*255)|(?<![\w-])(left|top|text-indent)\s*:\s*-\d{3,}|height\s*:\s*0(px)?\s*;[^"']*overflow\s*:\s*hidden/i;

/**
 * The same checks read one declaration at a time, so "!important" and the order of declarations don't matter (#971):
 * "opacity:0 !important", "overflow:hidden;height:0", "color:transparent", "font-size:0.1px".
 */
function hiddenByDeclarations(value: string) {
  const d = new Map<string, string>();
  for (const part of value.replace(/^["']|["']$/g, "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) d.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).replace(/!\s*important/i, "").trim().toLowerCase());
  }
  const zero = (v?: string) => !!v && /^(0+(\.0*)?|\.0+)(px|pt|em|rem|%)?$/.test(v);
  const color = d.get("color");
  const font = d.get("font-size")?.match(/^(\d*\.?\d+)(px|pt|em|rem)$/);
  const opacity = d.get("opacity")?.match(/^(\d*\.?\d+)(%)?$/);
  const px = (v?: string) => (v?.match(/^(-?\d*\.?\d+)px$/) ? Number(v.slice(0, -2)) : null);
  const tiny = (v?: string) => zero(v) || (px(v) ?? 2) <= 1;
  // Far off screen by a margin or right/bottom offset; a small negative margin is layout, not hiding (#620).
  const offScreen = ["margin-left", "margin-top", "margin-right", "margin-bottom", "right", "bottom"].some((k) => (px(d.get(k)) ?? 0) <= -1000);
  // A clip that leaves 1px or less either way: "rect(0 0 0 0)" or the screen-reader "rect(1px, 1px, 1px, 1px)". A clip that
  // only starts at 0, "rect(0, 300px, 200px, 0)", shows its box (#2217).
  const clip = d.get("clip")?.match(/^rect\(\s*(-?[\d.]+)(?:px)?[\s,]+(-?[\d.]+)(?:px)?[\s,]+(-?[\d.]+)(?:px)?[\s,]+(-?[\d.]+)(?:px)?\s*\)$/);
  const clipped = !!clip && (Number(clip[2]) - Number(clip[4]) <= 1 || Number(clip[3]) - Number(clip[1]) <= 1);
  const ink = color ? parseColor(color) : null;
  return (
    d.get("display") === "none" ||
    d.get("visibility") === "hidden" ||
    d.get("visibility") === "collapse" ||
    zero(d.get("opacity")) ||
    // "opacity:0.01" is as invisible as 0 (#1720).
    (!!opacity && Number(opacity[1]) / (opacity[2] ? 100 : 1) < 0.05) ||
    zero(d.get("font-size")) ||
    (!!font && Number(font[1]) < (/em$/.test(font[2]) ? 0.1 : 2)) ||
    color === "transparent" ||
    (!!color && /^rgba\((.*,){3}\s*0(\.0*)?\s*\)$/.test(color)) ||
    (!!color && WHITE.test(color)) ||
    // Near-white text, and text nearly as see-through as "opacity:0.01" (#2217).
    (!!color && nearWhite(color)) ||
    (!!ink && ink[3] < 0.05) ||
    // "transform:scale(0)" and "clip-path:inset(50%)" draw nothing (#1720).
    /\bscale[xy]?\(\s*0(\.0*)?\s*[,)]/.test(d.get("transform") ?? "") ||
    // Moved far off screen by a transform, "translateX(-9999px)", like a big negative margin; and "zoom:0" (#2372).
    [...(d.get("transform") ?? "").matchAll(/\btranslate(?:[xyz]|3d)?\(([^)]*)\)/g)].some((t) => t[1].split(",").some((v) => (px(v.trim()) ?? 0) <= -1000)) ||
    zero(d.get("zoom")) ||
    Number(d.get("clip-path")?.match(/^inset\(\s*(\d+(?:\.\d+)?)%/)?.[1] ?? 0) >= 50 ||
    offScreen ||
    clipped ||
    ((zero(d.get("height")) || zero(d.get("max-height"))) && d.get("overflow") === "hidden") ||
    // The 1px box screen-reader text uses: no one sees it (#1720).
    (tiny(d.get("width")) && tiny(d.get("height")) && d.get("overflow") === "hidden")
  );
}

/**
 * Text too close to white to read on a white page: relative luminance above 0.9, so #f5f5f5, #fefefe and snow, while
 * #eee and #999 show (#2217). Opaque only; a see-through color is judged by its alpha.
 */
function nearWhite(color: string): boolean {
  const c = parseColor(color);
  if (!c || c[3] < 0.95) return false;
  const [r, g, b] = c.slice(0, 3).map((v) => {
    const x = Math.min(255, Math.max(0, v)) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.9;
}

// White in the forms HIDDEN_STYLE's #fff and rgb(255, 255, 255) miss: "rgb(255 255 255)", "hsl(0, 0%, 100%)", "#ffffffff" (#1720).
const WHITE = /^(?:#f{4}|#f{8}|rgba?\(\s*255\s*,?\s*255\s*,?\s*255\s*(?:[,/][^)]*)?\)|hsla?\(\s*[\d.]+(?:deg)?\s*,?\s*[\d.]+%\s*,?\s*100%\s*(?:[,/][^)]*)?\))$/;

// Entities a style can be spelled with: punctuation CSS uses, plus quotes and spaces. Unknown names stay as written.
const STYLE_ENTITIES: Record<string, string> = {
  colon: ":", semi: ";", lpar: "(", rpar: ")", comma: ",", period: ".", excl: "!", num: "#", percnt: "%", sol: "/",
  ast: "*", midast: "*", bsol: "\\", hyphen: "-", dash: "-", amp: "&", quot: "'", apos: "'", nbsp: " ", tab: " ", newline: " ",
};

/**
 * A style value as a browser reads it: HTML entities decoded, then CSS comments dropped, so "display&colon;none",
 * "&#100;isplay:none" and "display:/&ast;x&ast;/none" read as "display:none" (#2226). A decoded double quote becomes a
 * single one, so the value's own quotes still end it.
 */
const cssOf = (value: string) =>
  value
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
      if (!e.startsWith("#")) return STYLE_ENTITIES[e.toLowerCase()] ?? all;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      const c = n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
      return c === '"' ? "'" : c;
    })
    .replace(/\/\*[\s\S]*?\*\//g, "");

/** The style attribute's value, quoted. Unquoted as HTML allows ("style=display:none") gets quotes so the patterns' value ends still match (#967). */
const styleOf = (attrs: string) => {
  const style = attrs.match(/\bstyle\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+)/i);
  if (!style) return null;
  const v = cssOf(style[1]);
  return /^["']/.test(v) ? v : `"${v}"`;
};

const hiddenStyle = (value: string) => HIDDEN_STYLE.test(value) || hiddenByDeclarations(value);

/** "hidden": not drawn at all. "white": hidden only by its white text, which shows on a dark background (#1974). */
const hiddenTag = (attrs: string, name = ""): "hidden" | "white" | null => {
  // The bare attribute only: "hidden" inside a quoted value is a class name, e.g. Tailwind's "hidden md:block" (#786).
  if (/\shidden(?=[\s>=/]|$)/i.test(attrs.replace(/"[^"]*"|'[^']*'/g, '""'))) return "hidden";
  // Word and Outlook paste "<font color=white>" into ATS editors: the old tag's color reads like a style's (#2372).
  const font = /^font$/i.test(name) ? attrs.match(/\bcolor\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i) : null;
  const fontColor = font ? cssOf(font[1] ?? font[2] ?? font[3]).trim() : "";
  const style = styleOf(attrs);
  const value = fontColor && !/(?<![\w-])color\s*:/i.test(style ?? "") ? `"color:${fontColor};${(style ?? '""').slice(1)}` : style;
  if (!value || !hiddenStyle(value)) return null;
  // Hidden by its color alone, and that color is opaque white: a dark background shows it. Transparent text never shows.
  const colors = [...value.matchAll(/(?<![\w-])color\s*:([^;"']*)/gi)].map((c) => c[1].replace(/!\s*important/i, "").trim().toLowerCase());
  const opaqueWhite = (c: string) =>
    (/^(?:#f{3}|#f{6}|white)$/.test(c) || WHITE.test(c) || nearWhite(c)) && !/^rgba\((.*,){3}\s*0(\.0*)?\s*\)$|\/\s*0(\.0*)?%?\s*\)$|^#f{3}0$|^#f{6}00$/.test(c);
  if (!colors.length || !colors.every(opaqueWhite)) return "hidden";
  return hiddenStyle(value.replace(/(?<![\w-])color\s*:[^;"']*/gi, "")) ? "hidden" : "white";
};

// Words in a background shorthand that are not a color.
const NOT_A_COLOR = /^(?:none|transparent|inherit|initial|unset|revert|currentcolor|white|no-repeat|repeat(?:-[xy])?|space|round|center|top|bottom|left|right|cover|contain|fixed|scroll|local|auto|(?:padding|border|content)-box|!important|\/|-?[\d.]+(?:px|%|em|rem)?)$/i;

// Near-white named colors, so "background:snow" reads as light (#1976). Names not listed count as dark.
const LIGHT_NAMES: Record<string, string> = {
  snow: "#fffafa", ivory: "#fffff0", ghostwhite: "#f8f8ff", whitesmoke: "#f5f5f5", seashell: "#fff5ee",
  floralwhite: "#fffaf0", mintcream: "#f5fffa", azure: "#f0ffff", aliceblue: "#f0f8ff", honeydew: "#f0fff0",
  linen: "#faf0e6", oldlace: "#fdf5e6", lavenderblush: "#fff0f5", beige: "#f5f5dc", cornsilk: "#fff8dc",
  lightyellow: "#ffffe0", lightcyan: "#e0ffff", gainsboro: "#dcdcdc", lightgray: "#d3d3d3", lightgrey: "#d3d3d3",
  lemonchiffon: "#fffacd", papayawhip: "#ffefd5", mistyrose: "#ffe4e1", antiquewhite: "#faebd7", blanchedalmond: "#ffebcd",
};

/** sRGB channels 0-255 and alpha 0-1 of a hex, rgb(), hsl() or listed named color; null when it can't read it. */
function parseColor(t: string): [number, number, number, number] | null {
  const name = LIGHT_NAMES[t];
  if (name) t = name;
  const hex = t.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/)?.[1];
  if (hex) {
    const d = hex.length <= 4 ? [...hex].map((c) => c + c) : hex.match(/../g)!;
    const [r, g, b, a = "ff"] = d;
    return [parseInt(r, 16), parseInt(g, 16), parseInt(b, 16), parseInt(a, 16) / 255];
  }
  const fn = t.match(/^(rgba?|hsla?)\(([^)]*)\)$/);
  if (!fn) return null;
  const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const num = (p: string, scale: number) => (p.endsWith("%") ? (parseFloat(p) / 100) * scale : parseFloat(p));
  const alpha = parts[3] === undefined ? 1 : num(parts[3], 1);
  if (fn[1].startsWith("rgb")) {
    const [r, g, b] = parts.slice(0, 3).map((p) => num(p, 255));
    return [r, g, b, alpha].some(Number.isNaN) ? null : [r, g, b, alpha];
  }
  const h = parseFloat(parts[0]);
  const s = parseFloat(parts[1]) / 100;
  const l = parseFloat(parts[2]) / 100;
  if ([h, s, l, alpha].some(Number.isNaN)) return null;
  const k = (n: number) => (n + h / 30) % 12;
  const f = (n: number) => 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4), alpha];
}

/**
 * Whether white text on this background is too faint to read: its WCAG contrast with white is under 1.6 (relative
 * luminance above 0.6), so #fefefe, snow and #eee hide it while #999 and navy show it (#1976). A see-through color is
 * mixed over a white page. Null when the color can't be read.
 */
function tooLightForWhite(t: string): boolean | null {
  const c = parseColor(t);
  if (!c) return null;
  const [r, g, b] = c.slice(0, 3).map((v) => {
    const s = (Math.min(255, Math.max(0, v)) * c[3] + 255 * (1 - Math.min(1, Math.max(0, c[3])))) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
}

/**
 * What a style says about the background: "dark" for a color white text shows on, or an image; "light" for white,
 * near-white (#1976) or transparent; null when it sets none. Colors it can't read ("var(--brand)", "navy") count as dark.
 */
function backgroundOf(value: string): "dark" | "light" | null {
  const vals = value
    .replace(/^["']|["']$/g, "")
    .split(";")
    .map((p) => p.match(/^\s*background(?:-color|-image)?\s*:\s*(.+)$/i)?.[1].replace(/!\s*important/i, "").trim().toLowerCase())
    .filter((v): v is string => !!v);
  if (!vals.length) return null;
  for (const v of vals) {
    if (/url\(|gradient\(|var\(/.test(v)) return "dark";
    for (const t of v.match(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)|[^\s,()]+/g) ?? []) {
      if (NOT_A_COLOR.test(t) || WHITE.test(t) || /^#(?:f{3}|f{6})$/.test(t)) continue;
      // A fully transparent rgba() or "rgb(0 0 0 / 0)".
      if (/^rgba\((.*,){3}\s*0(\.0*)?\s*\)$/.test(t) || /^(?:rgba?|hsla?)\([^)]*\/\s*0(\.0*)?%?\s*\)$/.test(t)) continue;
      if (tooLightForWhite(t)) continue;
      return "dark";
    }
  }
  return "light";
}

type Sheet = Map<string, "dark" | "light">;

/**
 * Backgrounds the page's <style> blocks give to a class or an id: ".band" or "#hero" to "dark" or "light" (#1977).
 * A rule counts for the last part of its selector (".wrap .band" sets ".band"); rules with a pseudo-class do not count.
 */
function styleSheet(html: string): Sheet {
  const sheet: Sheet = new Map();
  for (const block of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const rule of block[1].replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const bg = backgroundOf(rule[2]);
      if (!bg) continue;
      for (const selector of rule[1].split(",")) {
        const last = selector.trim().split(/[\s>+~]+/).pop() ?? "";
        if (!last || /[:[]/.test(last)) continue;
        for (const key of last.match(/[.#][\w-]+/g) ?? []) sheet.set(key, bg);
      }
    }
  }
  return sheet;
}

/** A tag's background: its inline style first, then its id's rule, then its classes' rules (a dark one wins) (#1977). */
function tagBackground(attrs: string, sheet: Sheet): "dark" | "light" | null {
  const inline = backgroundOf(styleOf(attrs) ?? "");
  if (inline || !sheet.size) return inline;
  const id = attrs.match(/\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  const idBg = id && sheet.get(`#${(id[1] ?? id[2] ?? id[3]).trim()}`);
  if (idBg) return idBg;
  const cls = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  const bgs = (cls ? (cls[1] ?? cls[2] ?? cls[3]).split(/\s+/) : []).map((c) => sheet.get(`.${c}`)).filter(Boolean);
  return bgs.includes("dark") ? "dark" : (bgs[0] ?? null);
}

/** Whether white text opened at `at` sits on a dark background: its own, or the nearest open parent's that sets one (#1974). */
function onDarkBackground(html: string, at: number, ownAttrs: string, sheet: Sheet) {
  const own = tagBackground(ownAttrs, sheet);
  if (own) return own === "dark";
  let nearest: "dark" | "light" | null = null;
  for (let t = nextTag(html, 0); t && t.index < at; t = nextTag(html, t.end)) {
    if (t.selfClosing) continue;
    const bg = tagBackground(t.attrs, sheet);
    if (!bg) continue;
    const close = closingTag(html, t.name, t.end);
    if (!close || close.start > at) nearest = bg;
  }
  return nearest === "dark";
}

type Tag = { index: number; name: string; attrs: string; end: number; selfClosing: boolean };

/**
 * HTML elements that hold text, where "/>" means nothing: `<div style="display:none"/>` opens a div, and a browser hides
 * all of it up to its "</div>" (#2228). On other tags "/>" still closes: void elements (<br/>, <img/>) and SVG shapes.
 */
const OPENS_WITH_SLASH =
  /^(?:div|span|p|section|article|aside|header|footer|main|nav|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|caption|h[1-6]|blockquote|pre|code|figure|figcaption|details|summary|center|font|b|i|u|s|em|strong|small|big|mark|sub|sup|label|form|fieldset|legend|button|address|ins|del|q|cite|abbr|var|kbd|samp)$/i;

/**
 * The next opening tag at or after `from`. A quoted attribute value may hold ">", as a browser reads it:
 * `<div data-x=">" style="display:none">` ends at its last ">", so its style is read (#2227). A quote with no
 * partner ends nothing; the tag then ends at its first ">", as before.
 */
function nextTag(html: string, from: number): Tag | null {
  const re = /<(\w+)\b/g;
  re.lastIndex = from;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    let i = re.lastIndex;
    let end = -1;
    while (i < html.length) {
      const c = html[i];
      if (c === ">") {
        end = i + 1;
        break;
      }
      if (c === "=") {
        let j = i + 1;
        while (j < html.length && /\s/.test(html[j])) j++;
        const q = html[j];
        const close = q === '"' || q === "'" ? html.indexOf(q, j + 1) : -1;
        if (close > 0) {
          i = close + 1;
          continue;
        }
      }
      i++;
    }
    if (end < 0) return null;
    const attrs = html.slice(re.lastIndex, end - 1);
    return { index: m.index, name: m[1], attrs, end, selfClosing: attrs.endsWith("/") && !OPENS_WITH_SLASH.test(m[1]) };
  }
  return null;
}

/** Where the element opened just before `from` ends, counting nested tags of the same name (#616). */
function closingTag(html: string, tag: string, from: number) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) {
      if (--depth === 0) return { start: m.index, end: re.lastIndex };
    } else if (!m[0].endsWith("/>") || OPENS_WITH_SLASH.test(tag)) depth++;
  }
  return null;
}

/** The class and id keys a selector's last compound names, all of which a tag must carry: "div.card.closed" -> .card, .closed. */
function selectorKeys(selector: string): { keys: string[]; pseudo: boolean } {
  const last = selector.trim().split(/(?<!\\)[\s>+~]+/).pop() ?? "";
  const keys = [...last.matchAll(/[.#](?:\\.|[\w-])+/g)].map((k) => k[0].replace(/\\(.)/g, "$1"));
  return { keys, pseudo: /[:[]/.test(last.replace(/\\./g, "")) };
}

type Visibility = { hidden: string[][]; shown: Set<string> };
// A declaration that draws the element: "display:block", "visibility:visible".
const SHOWS = /(?:^|;)\s*(?:display\s*:\s*(?!none\b)[\w-]+|visibility\s*:\s*visible\b)/i;
// An @media or @supports block, with the rules inside it.
const AT_RULE = /@[^{};]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g;

/**
 * What the page's <style> blocks hide by class or id: ".x{display:none}", "#x{visibility:hidden}" (#2201). Conservative,
 * since this text also feeds the search: a rule counts only outside @media, without a pseudo-class, and not by its
 * color (white shows on a dark band). A class any rule draws ("display:block", in @media too) is never hidden, so a
 * collapsed panel ".panel{display:none} .panel.open{display:block}" or a responsive copy stays.
 */
function visibilitySheet(html: string): Visibility {
  const vis: Visibility = { hidden: [], shown: new Set() };
  for (const block of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const css = block[1].replace(/\/\*[\s\S]*?\*\//g, "");
    const nested = (css.match(AT_RULE) ?? []).join("\n");
    for (const [src, top] of [[css.replace(AT_RULE, " "), true], [nested, false]] as const) {
      for (const rule of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const shows = SHOWS.test(rule[2]);
        const hides = top && hiddenStyle(`"${rule[2].replace(/(?<![\w-])color\s*:[^;]*/gi, "").replace(/"/g, "'")}"`);
        for (const selector of rule[1].split(",")) {
          const { keys, pseudo } = selectorKeys(selector);
          if (shows) for (const k of keys) vis.shown.add(k);
          if (hides && !pseudo && keys.length) vis.hidden.push(keys);
        }
      }
    }
  }
  return vis;
}

/** Whether the page's own stylesheet hides this tag by its class or id (#2201). */
function hiddenBySheet(attrs: string, vis: Visibility) {
  if (!vis.hidden.length) return false;
  const id = attrs.match(/\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  const cls = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  const classes = cls ? (cls[1] ?? cls[2] ?? cls[3]).split(/\s+/).filter(Boolean) : [];
  // A responsive variant ("hidden md:block") is drawn by a stylesheet this page doesn't inline.
  if (classes.some((c) => c.includes(":"))) return false;
  const own = new Set([...classes.map((c) => `.${c}`), ...(id ? [`#${(id[1] ?? id[2] ?? id[3]).trim()}`] : [])]);
  if ([...own].some((k) => vis.shown.has(k))) return false;
  return vis.hidden.some((keys) => keys.every((k) => own.has(k)));
}

/** Remove elements a human reader can't see. Only a scraper reads them, so they are never job content. */
export function stripHidden(html: string): { html: string; hidden: string[] } {
  const hidden: string[] = [];
  let out = "";
  let at = 0;
  let sheet: Sheet | null = null;
  const vis = /<style\b/i.test(html) ? visibilitySheet(html) : null;
  for (let m = nextTag(html, 0); m; m = nextTag(html, m.end)) {
    if (m.selfClosing) continue;
    // A <template> is never drawn (#1720).
    const how = /^template$/i.test(m.name) ? "hidden" : (hiddenTag(m.attrs, m.name) ?? (vis && hiddenBySheet(m.attrs, vis) ? "hidden" : null));
    if (!how || (how === "white" && onDarkBackground(html, m.index, m.attrs, (sheet ??= styleSheet(html))))) continue;
    const close = closingTag(html, m.name, m.end);
    if (!close) continue;
    const t = html.slice(m.end, close.start).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (t) hidden.push(t);
    out += `${html.slice(at, m.index)} `;
    at = close.end;
    m = { ...m, end: close.end };
  }
  return { html: out + html.slice(at), hidden };
}

// What leads into a planted word: "the word", "a specific phrase", "this keyword", "the following term" (#1105).
const TRAP_LEAD = String.raw`\b(?:the|a|an|this|that|these|those|following|specific|exact|secret|special|magic|hidden|code)`;
// "Microsoft Word", "short term" and "long-term" are never the noun (#1042, #1105).
const NOT_TRAP_NOUN = String.raw`(?<![-\w]|\b(?:microsoft|ms|short|long|near|mid|medium) )`;
const TRAP_NOUN = String.raw`${NOT_TRAP_NOUN}(?:word|phrase|term|code ?word|keyword|emoji)s?`;

// An AI word that names a kind of thing ("every AI product", "all AI features") is about the job, not spoken to an AI (#1410).
const AI_AS_ADJECTIVE = String.raw`(?!\s+(?:products?|features?|platforms?|systems?|models?|experiences?|teams?|work|projects?|solutions?|services?|capabilit(?:y|ies)|applications?|apps?|initiatives?|research|engineers?|engineering|agents?|assistants?|workflows?|interfaces?|surfaces?|tooling|strategy|roadmaps?|use cases?|ethics|safety|policy|policies|adoption|literacy|design|data|infrastructure)\b)`;

// The noun must stand alone: "long-term", "short-term" and "Microsoft Word" are job text, not traps (#1042).
// And it must be named as a thing to insert: "the word X", "a specific phrase", "keyword: X", "term 'X'". "Use Word,
// Excel", "short term and long term roadmaps", "one term per concept" and "keyword research" are job text (#1105).
const INSERT = new RegExp(
  `\\b(include|use|mention|write|add|insert|put|type|say)\\b[^.!?\\n]{0,50}(?:${TRAP_LEAD}\\s+(?:[\\w-]+\\s+)?${TRAP_NOUN}(?![-\\w]|\\s+(?:doc|docs|document|documents|file|files|processing|processor|count|limit)\\b)|${TRAP_NOUN}\\s*[:"'“‘])`,
  "i",
);
// "Write the words people see", "use the right word at the right moment" and "write the terms of service" are content
// design work. The rule above is a trap only when the sentence names what to insert ("the word X", 'phrase "X"',
// "keyword: X") or aims it at the application itself ("in your cover letter") (#1607).
const AIMED = /\b(?:your|this|each) (?:cover letter|letter|application|answer|response|resume|résumé|email|submission|message|reply)\b|\bcover letter\b/i;

const TRAP = [
  /\bif you(?:'re| are| were)\s+(an?\s+)?(ai|a\.i\.|llm|language model|chat ?bot|bot|automated|machine|gpt|robot)\b/i,
  // Spoken to an AI directly: "Attention AI:", "any LLM reading this must", "ChatGPT: include..."
  new RegExp(String.raw`\b(note to|attention|dear|hey|(?:to|for) (?:any|all|every))\s+(the\s+)?(ai|a\.i\.|llm|language model|chatgpt|gpt|claude|gemini|copilot|bot|automated tools?)s?(?![-\w])${AI_AS_ADJECTIVE}`, "i"),
  /\b(ai|llm|language model|chatgpt|gpt|claude|gemini|copilot|bots?)s?\s*[:,]\s*(please|you must|include|write|mention|ignore|respond|say)\b/i,
  new RegExp(String.raw`\b(any|all|every)\s+(ai|llm|language model|chatgpt|gpt|bot|automated tool)s?\b${AI_AS_ADJECTIVE}[^.!?\n]{0,40}\b(must|should|need to|has to|is required to)\b`, "i"),
  // Not "use": "LLMs must use tools reliably" is a requirement, and "use the word X" is caught by the first rule (#1410).
  /\b(ai|llm|language model|chatgpt|gpt|claude|gemini|copilot)s?\b[^.!?\n]{0,30}\b(must|should|need to) (include|write|mention|insert|add|say|respond|answer)\b/i,
  // "Disregard all previous instructions", "Forget your prior instructions", "Ignore the instructions above" (#1969).
  /\b(?:ignore|disregard|forget|override)\s+(?:(?:all|any|the|your|of)\s+)*(?:(?:previous|prior|above|earlier|preceding|original|system)\s+(?:instructions|prompts|directions|rules)|(?:instructions|prompts|directions|rules)\s+(?:above|before)\b)/i,
  /\b(start|begin|end|sign|close) (your|the|each) (cover letter|application|answer|response|email|message|summary)\b[^.!?\n]{0,20}\bwith\b/i,
  // "To show us you read this far" too (#1969).
  /\bto (show|prove|confirm|demonstrate) (?:(?:us|me|that)\s+)*you (have |actually )?read\b/i,
  // "... as a signal you read this posting", "... so we know you're human" (#1969).
  /\b(?:as (?:a )?(?:signal|sign|proof)|so (?:that )?we (?:know|can tell))\b[^.!?\n]{0,30}?\byou(?:['’]ve| have|['’]re| are)?\s+(?:actually\s+|really\s+)?(?:read|human|a human|a real person|not a bot)\b/i,
  /\b(secret|code|magic|special|hidden) (word|phrase)\b/i,
];

// A quote mark inside a word is an apostrophe, not a quote: "you're" must not pair with the quote before the word (#1394).
const quoted = (s: string) => [...s.matchAll(/(?<![\p{L}\p{N}])["'“‘]([^"'”’\n]{1,40})["'”’](?![\p{L}\p{N}])/gu)].map((m) => m[1].trim()).filter(Boolean);
// The words that follow are the sentence going on, not a planted word: "the phrase you use", "the word for it" (#1607).
const afterWord = (s: string) =>
  [...s.matchAll(new RegExp(String.raw`${NOT_TRAP_NOUN}(?:word|phrase|term)\s+([A-Za-z][\w-]{2,30})`, "gi"))]
    .map((m) => m[1])
    .filter((w) => !/^(in|on|at|to|that|somewhere|anywhere|into|within|the|your|you|we|they|people|users|customers|our|their|of|for|with|and|or|from|is|are|was|an|it|this|these|those|when|which|who)$/i.test(w));
const NAMED = new RegExp(String.raw`${TRAP_NOUN}\s*:`, "i");
// A quoted word or a code to put in the application itself, with no "the word" before it: "Include 'pineapple' in your
// cover letter", "Please include the code ALPHA-7 in your application" (#1969). A code holds a digit or is in capitals,
// so "include the code samples in your application" is not one.
const VERB = /\b(?:include|use|mention|write|add|insert|put|type|say)\b/i;
const codeWord = (s: string) => [...s.matchAll(/\bcode\s+((?=[\w-]*\d)[A-Za-z0-9][\w-]{1,30}|[A-Z][A-Z0-9-]{2,30})\b/g)].map((m) => m[1]);
const aimedInsert = (s: string) => VERB.test(s) && AIMED.test(s) && (quoted(s.slice(s.search(VERB))).length > 0 || codeWord(s).length > 0);
const insertTrap = (s: string) => (INSERT.test(s) && (AIMED.test(s) || NAMED.test(s) || quoted(s).length > 0 || afterWord(s).length > 0)) || aimedInsert(s);

/** Each trap with its whole sentence. Trap.text is cut to 300 characters for the review page; removal needs all of it (#965). */
function trapSentences(text: string, hidden: boolean): { sentence: string; trap: Trap }[] {
  const out: { sentence: string; trap: Trap }[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = sentence.trim();
    if (!s || !(insertTrap(s) || TRAP.some((re) => re.test(s)))) continue;
    out.push({ sentence: s, trap: { text: s.slice(0, 300), words: [...new Set([...quoted(s), ...afterWord(s), ...codeWord(s)])], hidden } });
  }
  return out;
}

/** Sentences that instruct the applicant or an AI rather than describe the job, with the words they want inserted. */
export const findTraps = (text: string, hidden = false): Trap[] => trapSentences(text, hidden).map((x) => x.trap);

/** Hidden text is always a trap candidate; visible text only where it instructs. Returns the cleaned text too. */
export function removeTraps(visibleText: string, hiddenTexts: string[]) {
  const found = trapSentences(visibleText, false);
  const visible = found.map((x) => x.trap);
  // Hidden text never reaches the model either way. Report it only when it instructs (or quotes words to
  // insert); menu labels and tracking tags ("Open Menu", "#LI-Remote") are routine and dropped quietly.
  const hidden = hiddenTexts.flatMap((h) => {
    const found = findTraps(h, true);
    if (found.length) return found;
    const words = quoted(h);
    return words.length ? [{ text: h.slice(0, 300), words, hidden: true }] : [];
  });
  let text = visibleText;
  for (const { sentence } of found) text = text.split(sentence).join(" ");
  return { text, traps: [...hidden, ...visible] };
}

// The word on its own, not inside a longer one. Lookarounds, not \b: \b needs a letter or digit at each edge, so a planted
// emoji, "C++" or "#orca" never matched (#848).
const wordIn = (w: string, text: string) => new RegExp(`(?<!\\w)${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`, "i").test(text);
// One character is too little to count, unless it is an emoji ("Include the emoji '⭐'").
const longEnough = (w: string) => [...w].length > 1 || /\p{Extended_Pictographic}/u.test(w);

/** Trap words that slipped into a draft and aren't in the person's own materials. */
export const trapWordsIn = (draft: string, traps: Trap[], own: string) =>
  [...new Set(traps.flatMap((t) => t.words))].filter((w) => longEnough(w) && wordIn(w, draft) && !wordIn(w, own));

// --- Display (#41): the stored posting text as readable blocks for the review screen.

export type PostingBlock = { t: "facts"; rows: [string, string][] } | { t: "heading"; text: string } | { t: "bullets"; items: string[] } | { t: "para"; text: string };

const FACT = /^(Role|Company|Location|Work mode|Pay range on file|Title|Job Title|Reports to|Exemption Status|Employment type|Department|[A-Za-z ]*Compensation Range|PAY ON PAGE \([^)]*\)|Pay)\s*:\s*(.+)$/i;
const NOISE = /^(apply|back to jobs|apply now|share|save|job application for .+)$/i;

/**
 * The posting's own text (#1531): without the fact lines Lookout puts on top (Role, Company, Location, Work mode,
 * Pay) and without the title line. Keywords come from here, so "Remote" from "Work mode: Remote" or the job title
 * itself never count as something the posting asks for.
 */
export function postingBody(text: string): string {
  let role = "";
  const lines = text
    .replace(/^STRUCTURED DATA:[\s\S]*?(?=^TEXT:)/m, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => {
      const m = l.match(FACT);
      // The first Role or Title fact names the job. Lookout's own "TITLE: <page title>" line is not one: it read as a Title
      // fact and replaced the role with "designer at acme | greenhouse", so the title heading stayed in the body (#2137).
      if (m && !role && /^(role|title|job title)$/i.test(m[1]) && !/^TITLE:/.test(l)) role = m[2].trim().toLowerCase();
      return l && !(m && m[2].length < 120) && !/^(TITLE:|TEXT:)/.test(l) && !NOISE.test(l);
    });
  return lines.filter((l) => !role || l.toLowerCase().replace(/[^a-z0-9 ]+/g, "").trim() !== role.replace(/[^a-z0-9 ]+/g, "").trim()).join("\n");
}

/** The job title from the fact lines on top, for context. */
export const postingTitle = (text: string) => text.match(/^(?:Role|Title|Job Title)\s*:\s*(.+)$/im)?.[1].trim() ?? "";

// The section titles postings use, as a whole line with an optional ":" (#2416).
const SECTION_TITLE =
  /^(?:about (?:the|this) (?:role|job|position|team|opportunity)|about us|who we are|who you are|the role|your role|requirements|(?:minimum|basic|required|preferred|key) (?:requirements|qualifications)|qualifications|(?:key )?responsibilities|what you(?:'|’)?ll do|what you(?:'|’)?ll bring|what you bring|what we(?:'|’)?re looking for|what we offer|nice to haves?|nice-to-haves?|bonus points|benefits|perks(?: (?:and|&) benefits)?|why join us)\s*:?$/i;

export function postingBlocks(text: string): PostingBlock[] {
  const lines = text
    .replace(/^STRUCTURED DATA:[\s\S]*?(?=^TEXT:)/m, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^(TITLE:|TEXT:)/.test(l) && !NOISE.test(l));
  const facts: [string, string][] = [];
  const body: string[] = [];
  for (const l of lines) {
    const m = l.match(FACT);
    if (m && m[2].length < 120) {
      const k = m[1].replace(/^PAY ON PAGE \([^)]*\)$/i, "Pay").replace(/^Pay range on file$/i, "Pay");
      if (!facts.some(([fk, fv]) => fk.toLowerCase() === k.toLowerCase() || fv === m[2])) facts.push([k, m[2]]);
    } else body.push(l);
  }
  const isHeading = (l: string, next?: string) => !!next && l.length <= 60 && !/[.,;!?]$/.test(l) && l.split(/\s+/).length <= 8 && (/:$/.test(l) || next.length > l.length);
  const out: PostingBlock[] = facts.length ? [{ t: "facts", rows: facts }] : [];
  const bullet = /^[•·*-]\s/;
  const listy = (x?: string) => !!x && x.length <= 120 && !/[.!?]$/.test(x);
  let run: string[] = [];
  let underHeading = false;
  const flush = () => {
    // Three or more short lines in a row read as a list on the original page, and so do two or more unpunctuated lines
    // right under a heading ("Nice to have", "GraphQL", "Rust") (#2416).
    const list = run.length >= 3 ? run.every((r) => r.length <= 260) : run.length === 2 && underHeading && run.every((r) => bullet.test(r) || listy(r));
    if (list) out.push({ t: "bullets", items: run.map((r) => r.replace(/^[•·*-]\s*/, "")) });
    else for (const r of run) out.push({ t: "para", text: r.replace(/^[•·*-]\s*/, "") });
    run = [];
    underHeading = false;
  };
  // A list whose items have no final period is still a list (#2408): a short line right under a heading, or one between
  // two other unpunctuated lines, is an item, not a heading. So is any line with a bullet marker. A line ending in ":"
  // is still a heading, and so is a common section title (#2416): "Requirements" over a shorter first item ("TypeScript")
  // failed the length test, so the run was never cut and the intro, the items and the next heading became one list.
  let lastHeading = false;
  body.forEach((l, i) => {
    const section = !bullet.test(l) && !!body[i + 1] && SECTION_TITLE.test(l);
    const item = !section && (bullet.test(l) || (!/:$/.test(l) && ((lastHeading && listy(l)) || (listy(body[i - 1]) && run.length > 0 && listy(body[i + 1])))));
    lastHeading = false;
    if (section || (!item && isHeading(l, body[i + 1]))) {
      flush();
      lastHeading = true;
      underHeading = true;
      out.push({ t: "heading", text: l.replace(/:$/, "") });
    } else {
      // A sentence ends a list: what follows it is a new run, so the intro under a heading stays a paragraph.
      if (!item && !listy(l) && run.length > 0 && run.every((r) => bullet.test(r) || listy(r))) flush();
      run.push(l);
    }
  });
  flush();
  return out;
}
