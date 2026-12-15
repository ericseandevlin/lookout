import type { SearchEntry } from "@/lib/help/pages";

export type Hit = SearchEntry & { snippet: string };

/** Pages that hold every word of the query, best first: a word in the title counts most, then the summary, then the text. */
export function searchDocs(index: SearchEntry[], query: string, limit = 6): Hit[] {
  const words = query.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, "")).filter((w) => w.length > 1);
  if (!words.length) return [];
  return index
    .map((e) => {
      const [title, desc, text] = [e.title, e.description, e.text].map((s) => s.toLowerCase());
      if (!words.every((w) => title.includes(w) || desc.includes(w) || text.includes(w))) return null;
      const score = words.reduce((n, w) => n + (title.includes(w) ? 5 : 0) + (desc.includes(w) ? 2 : 0) + (text.includes(w) ? 1 : 0), 0);
      return { e, score, snippet: snippet(e, words) };
    })
    .filter((x): x is { e: SearchEntry; score: number; snippet: string } => !!x)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ e, snippet }) => ({ ...e, snippet }));
}

/** The sentence of the page that holds the first word found, so the answer shows without opening the page. */
function snippet(e: SearchEntry, words: string[]): string {
  const lower = e.text.toLowerCase();
  const at = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
  if (at === undefined) return e.description;
  const start = Math.max(0, e.text.lastIndexOf(". ", at) + 2);
  const end = e.text.indexOf(". ", at);
  const s = e.text.slice(start, end < 0 ? undefined : end + 1).trim();
  return s.length > 180 ? `${s.slice(0, 177).trimEnd()}...` : s;
}
