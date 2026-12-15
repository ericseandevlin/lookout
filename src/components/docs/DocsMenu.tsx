"use client";

import Link from "next/link";
import { useState } from "react";
import type { MenuEntry } from "@/lib/help/pages";
import s from "@/app/docs/docs.module.css";

/** The left menu (#1330): one group open at a time, the current page's group first. On a phone it sits behind "Pages". */
export function DocsMenu({ sections, current }: { sections: { section: string | null; entries: MenuEntry[] }[]; current: string }) {
  const groupOf = sections.flatMap((x) => x.entries).find((e) => "group" in e && e.pages.some((p) => p.path === current));
  const [open, setOpen] = useState<string | null>(groupOf && "group" in groupOf ? groupOf.group : null);
  const [shown, setShown] = useState(false);
  const item = (p: { label: string; path: string }, sub = false) => (
    <Link key={p.path} href={p.path} aria-current={p.path === current ? "page" : undefined} className={`${s.item} ${sub ? s.sub : ""}`} onClick={() => setShown(false)}>
      {p.label}
    </Link>
  );
  return (
    <nav aria-label="Docs pages" className={s.menu}>
      <button type="button" className={s.pagesBtn} aria-expanded={shown} aria-controls="docs-menu" onClick={() => setShown(!shown)}>
        Pages <span aria-hidden="true">{shown ? "−" : "+"}</span>
      </button>
      <div id="docs-menu" className={shown ? s.menuListOpen : s.menuList}>
        {sections.map((sec) => (
          <div key={sec.section ?? "top"} className={s.menuSection}>
            {sec.section && <div className={s.menuLabel}>{sec.section}</div>}
            {sec.entries.map((e) => {
              if (!("group" in e)) return item(e);
              const isOpen = open === e.group;
              return (
                <div key={e.group}>
                  <button type="button" className={s.group} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.group)}>
                    {e.group} <span aria-hidden="true">{isOpen ? "−" : "+"}</span>
                  </button>
                  {isOpen && e.pages.map((p) => item(p, true))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}
