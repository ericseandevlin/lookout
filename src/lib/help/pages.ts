import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND } from "@/lib/brand";
import { parse, plain, type Block } from "./markdown";

/**
 * The help pages (#1330): one Markdown file per page in content/docs, public at /docs/<file name>.
 * The Introduction is /docs itself. Pages write the product's name as {brand}, so a rename changes them too.
 * next.config.ts traces content/docs into the standalone build, because these files are read at runtime.
 */
export const DOCS_DIR = join(process.cwd(), "content/docs");
export const HOME_SLUG = "introduction";

export type Section = "start" | "app" | "more";
export type DocPage = { slug: string; path: string; title: string; description: string; section: Section; group?: string; order: number; updated: string; md: string; blocks: Block[] };

/** The menu's order: the app's own sections (#1330, approved 2026-11-19). Groups with no pages yet are left out. */
export const GROUPS = ["Finds", "Events", "Search profile", "Resume and materials", "Auto-apply", "Groups and invites", "Email", "Settings", "Account and privacy"];
export const SECTION_LABEL: Record<Section, string | null> = { start: null, app: "The app", more: "More" };

const brand = (s: string) => s.replaceAll("{brand}", BRAND.name);

function frontmatter(raw: string, file: string): { meta: Record<string, string>; body: string } {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${file}: no front matter`);
  const meta: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].replace(/^"(.*)"$/, "$1");
  }
  return { meta, body: m[2] };
}

export const docPath = (slug: string) => (slug === HOME_SLUG ? "/docs" : `/docs/${slug}`);

function load(): DocPage[] {
  const pages = readdirSync(DOCS_DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const slug = f.replace(/\.md$/, "");
      const { meta, body } = frontmatter(readFileSync(join(DOCS_DIR, f), "utf8"), f);
      const md = brand(body).trim();
      return {
        slug,
        path: docPath(slug),
        title: brand(meta.title ?? slug),
        description: brand(meta.description ?? ""),
        section: (meta.section ?? "more") as Section,
        group: meta.group || undefined,
        order: Number(meta.order ?? 99),
        updated: meta.updated ?? "",
        md,
        blocks: parse(md),
      };
    });
  const rank = (p: DocPage) => [["start", "app", "more"].indexOf(p.section), p.group ? GROUPS.indexOf(p.group) : -1, p.order];
  return pages.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  });
}

let cache: DocPage[] | null = null;
/** Every help page in menu order. Read once per server process. */
export function docPages(): DocPage[] {
  if (!cache || process.env.NODE_ENV === "development") cache = load();
  return cache;
}

export const docPage = (slug: string) => docPages().find((p) => p.slug === slug) ?? null;

/** The left menu: loose pages, then the groups under their section label. */
export type MenuEntry = { label: string; path: string } | { group: string; pages: { label: string; path: string }[] };
export function menu(): { section: string | null; entries: MenuEntry[] }[] {
  const out: { section: string | null; entries: MenuEntry[] }[] = [];
  for (const p of docPages()) {
    const label = SECTION_LABEL[p.section];
    let sec = out.find((s) => s.section === label);
    if (!sec) out.push((sec = { section: label, entries: [] }));
    const item = { label: p.title, path: p.path };
    if (!p.group) { sec.entries.push(item); continue; }
    const g = sec.entries.find((e): e is Extract<MenuEntry, { group: string }> => "group" in e && e.group === p.group);
    if (g) g.pages.push(item);
    else sec.entries.push({ group: p.group, pages: [item] });
  }
  return out;
}

/** What the search box looks through: titles, descriptions, headings and text. */
export type SearchEntry = { path: string; title: string; group: string | null; description: string; text: string };
export function searchIndex(): SearchEntry[] {
  return docPages().map((p) => ({
    path: p.path,
    title: p.title,
    group: p.group ?? null,
    description: p.description,
    text: p.blocks.map((b) => ("items" in b ? b.items.join(" ") : b.text)).map(plain).join(" ").replace(/\s+/g, " "),
  }));
}
