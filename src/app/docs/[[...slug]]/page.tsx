import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BRAND, pageTitle } from "@/lib/brand";
import { INDEXABLE } from "@/lib/seo";
import { docPage, HOME_SLUG, menu, searchIndex } from "@/lib/help/pages";
import { inline, render } from "@/lib/help/markdown";
import { DocsMenu } from "@/components/docs/DocsMenu";
import { DocsSearch } from "@/components/docs/DocsSearch";
import s from "../docs.module.css";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug?: string[] }> };

/** /docs is the Introduction; /docs/<page> is one Markdown file in content/docs. Anything deeper is a 404. */
async function pageFor(params: Props["params"]) {
  const { slug } = await params;
  if (slug && (slug.length !== 1 || slug[0] === HOME_SLUG)) return null;
  return docPage(slug?.[0] ?? HOME_SLUG);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await pageFor(params);
  if (!p) return {};
  return {
    title: pageTitle(p.slug === HOME_SLUG ? "Docs" : `${p.title} · Docs`),
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: { title: p.title, description: p.description, type: "article" },
    robots: INDEXABLE,
  };
}

const updated = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The help pages (#1330): public, no sign-in, indexed by search engines. Layout approved by Eric 2026-11-19. */
export default async function DocsPage({ params }: Props) {
  const p = await pageFor(params);
  if (!p) notFound();
  const toc = p.blocks.filter((b) => b.type === "h2");
  return (
    <div className={s.page}>
      <header className={s.bar}>
        <div className={s.barIn}>
          <Link href="/docs" className={s.brand}>
            <span className="wordmark">{BRAND.name}</span>
            <span>Docs</span>
          </Link>
          <DocsSearch index={searchIndex()} />
          <span className={s.spacer} />
          <a href={BRAND.repo} className={s.ghost}>GitHub</a>
          <Link href="/finds" className={s.cta}>Open {BRAND.name}</Link>
        </div>
      </header>
      <div className={s.body}>
        <DocsMenu sections={menu()} current={p.path} />
        <main className={s.article}>
          <div className={s.crumb}>{p.group ?? "Docs"}</div>
          <h1>{p.title}</h1>
          <p className={s.lead}>{inline(p.description)}</p>
          {render(p.blocks)}
          <div className={s.foot}>
            <span>Updated {updated(p.updated)}</span>
            <a href={`${BRAND.repo}/blob/main/content/docs/${p.slug}.md`} target="_blank" rel="noopener noreferrer">Edit this page</a>
          </div>
        </main>
        {toc.length > 1 && (
          <nav aria-label="On this page" className={s.toc}>
            <div className={s.tocLabel}>On this page</div>
            {toc.map((h) => "id" in h && <a key={h.id} href={`#${h.id}`}>{h.text.replace(/\*\*/g, "")}</a>)}
          </nav>
        )}
      </div>
    </div>
  );
}
