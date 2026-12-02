import { stripHidden } from "@/lib/application/posting";

/** HTML entity decoding shared by the page reader and the pay reader (#742). */
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…",
  bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£",
};

/** Named, decimal and hex (&#x27;, which React writes for every apostrophe) entities; unknown or invalid ones become a space (#491). */
export function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (_, e: string) => {
    if (!e.startsWith("#")) return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? " ";
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
  });
}

// A tag written as entities, "&lt;p&gt;": some structured-data descriptions encode their HTML (#1311).
const ENCODED_TAG = /&lt;\/?[a-z][\s\S]*?&gt;/i;

/**
 * Strip HTML tags from text, turning block tags into newlines and decoding entities. Used by the page reader and on
 * read for stored posting text (#1311). Entity-encoded HTML is decoded first, so its tags are stripped too.
 * Elements a person can't see go with their text: a JSON-LD description or a stored one holds the same hidden spans as
 * the page, and the page's copy was the only one stripped, so a planted line still reached the drafts (#1968).
 */
export function stripHtml(s: string): string {
  if (ENCODED_TAG.test(s)) s = decodeEntities(s);
  if (s.includes("<")) s = stripHidden(s).html;
  return decodeEntities(
    s
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
