import Link from "next/link";
import type { ReactNode } from "react";

/**
 * A small Markdown reader for the help pages (#1330): headings (## and ###), paragraphs, - and 1. lists,
 * fenced code, **bold**, `code` and [links](/docs/x). That is all the pages use, so no library is needed.
 * It builds React elements, never HTML strings.
 */
export type Block =
  | { type: "h2" | "h3"; text: string; id: string }
  | { type: "p"; text: string }
  | { type: "ul" | "ol"; items: string[] }
  | { type: "code"; text: string };

export const slugify = (s: string) =>
  plain(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function parse(md: string): Block[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;
      out.push({ type: "code", text: body.join("\n") });
      continue;
    }
    const h = line.match(/^(##|###) (.+)$/);
    if (h) {
      out.push({ type: h[1] === "##" ? "h2" : "h3", text: h[2].trim(), id: slugify(h[2]) });
      i++;
      continue;
    }
    const list = line.match(/^(- |\d+\. )/);
    if (list) {
      const ordered = list[1] !== "- ";
      const re = ordered ? /^\d+\. / : /^- /;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i])) items.push(lines[i++].replace(re, "").trim());
      out.push({ type: ordered ? "ol" : "ul", items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(```|##|- |\d+\. )/.test(lines[i])) para.push(lines[i++].trim());
    out.push({ type: "p", text: para.join(" ") });
  }
  return out;
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

/** Text without the Markdown marks, for search and descriptions. */
export function plain(s: string): string {
  return s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1");
}

/** Every link target in a page, so a test can check that each /docs link goes somewhere. */
export function links(md: string): string[] {
  return [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
}

const linkStyle = { color: "var(--brick)", fontWeight: 600 } as const;

export function inline(text: string): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, k) => {
    if (part.startsWith("**")) return <strong key={k} style={{ color: "var(--ink)" }}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={k} className="docs-code">{part.slice(1, -1)}</code>;
    const a = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (a) {
      const [, label, href] = a;
      return href.startsWith("/")
        ? <Link key={k} href={href} style={linkStyle}>{label}</Link>
        : <a key={k} href={href} target="_blank" rel="noopener noreferrer" style={linkStyle}>{label}</a>;
    }
    return part;
  });
}

export function render(blocks: Block[]): ReactNode[] {
  return blocks.map((b, k) => {
    switch (b.type) {
      case "h2": return <h2 key={k} id={b.id}>{inline(b.text)}</h2>;
      case "h3": return <h3 key={k} id={b.id}>{inline(b.text)}</h3>;
      case "p": return <p key={k}>{inline(b.text)}</p>;
      case "ul": return <ul key={k}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>;
      case "ol": return <ol key={k}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ol>;
      case "code": return <pre key={k}><code>{b.text}</code></pre>;
    }
  });
}
