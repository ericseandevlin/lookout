"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SearchEntry } from "@/lib/help/pages";
import { BRAND } from "@/lib/brand";
import { searchDocs } from "./search";
import s from "@/app/docs/docs.module.css";

/** The search field in the docs top bar (#1330). Runs in the browser over every page; / focuses it. */
export function DocsSearch({ index }: { index: SearchEntry[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const hits = useMemo(() => searchDocs(index, q), [index, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (path: string) => {
    setOpen(false);
    setQ("");
    router.push(path);
  };

  const ask = `${BRAND.repo}/issues/new?title=${encodeURIComponent(`Docs: a page about ${q.trim()}`)}`;

  return (
    <div className={s.search} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
      <input
        ref={input}
        type="search"
        value={q}
        placeholder="Search"
        aria-label="Search the docs"
        role="combobox"
        aria-expanded={open && q.trim().length > 1}
        aria-controls="docs-results"
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && hits[active]) go(hits[active].path);
        }}
      />
      <kbd aria-hidden="true">/</kbd>
      {open && q.trim().length > 1 && (
        <div id="docs-results" role="listbox" className={s.results}>
          {hits.length ? hits.map((h, i) => (
            <Link key={h.path} href={h.path} role="option" aria-selected={i === active} className={i === active ? s.hitOn : s.hit} onClick={() => { setOpen(false); setQ(""); }}>
              <span className={s.hitTitle}>{h.group ? `${h.group} · ` : ""}{h.title}</span>
              <span className={s.hitText}>{h.snippet}</span>
            </Link>
          )) : (
            <div className={s.noHit} role="status">
              <strong>No page for that yet.</strong>
              <span>Try other words, or <a href={ask} target="_blank" rel="noopener noreferrer">ask for this page</a>.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
