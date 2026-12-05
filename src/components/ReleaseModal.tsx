"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { modalBlockedOn, type Release } from "@/lib/releaseRules";
import { api, useStore } from "./store";
import { useFocusTrap } from "./useFocusTrap";
import { color, font } from "@/lib/tokens";

const PHONE = "(max-width: 759px)";
const onPhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** True when a form on the page holds input that is not saved. A page marks such a form with data-unsaved. */
const hasUnsavedInput = () => document.querySelector("[data-unsaved]") !== null;

/**
 * "What's new" (#1950): one short dialog after a minor release, shown once per account. It opens on the first clean
 * page load: never over the interview, an Auto-apply review, or a form with unsaved input. Any way of closing it
 * (Got it, the X, Escape, a click outside, Show me) records the version on the account, so no device shows it again.
 */
export function ReleaseModal() {
  const { state } = useStore();
  const path = usePathname();
  const release = state.release ?? null;
  // Decided once, on the page this load started on. Moving to another page later does not open it mid-task.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // Client only: the dialog is a portal on document.body, and the check reads the page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (release && !modalBlockedOn(path) && !hasUnsavedInput()) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!open || !release) return null;
  return <Dialog release={release} close={() => setOpen(false)} />;
}

function Dialog({ release, close }: { release: Release; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useFocusTrap(box);
  const phone = useSyncExternalStore(onPhone, () => window.matchMedia(PHONE).matches, () => false);
  const seen = () => {
    close();
    // If the save fails, the dialog comes back on the next load. That is better than an error over nothing.
    api("/api/settings", { method: "PATCH", json: { lastSeenRelease: release.version } }).catch(() => {});
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && seen();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const showMe = (href: string) => {
    seen();
    router.push(href);
  };
  const lines = (size: number, dot: number) => (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: phone ? 10 : 12 }}>
      {release.items.map((it) => (
        <li key={it.text} style={{ display: "flex", gap: phone ? 10 : 12, alignItems: "baseline", fontSize: size, lineHeight: 1.4 }}>
          <span aria-hidden="true" style={{ flex: "none", width: dot, height: dot, borderRadius: "50%", background: color.brick, transform: "translateY(-2px)" }} />
          <span style={{ flex: 1 }}>
            {it.text}
            {it.show && (
              <>
                {" "}
                <button onClick={() => showMe(it.show!)} className="rel-link" style={{ border: 0, background: "transparent", padding: 0, font: "inherit", fontSize: phone ? font.sm : font.base, fontWeight: 600, color: color.brick, cursor: "pointer", whiteSpace: "nowrap" }}>
                  Show me →
                </button>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
  const allUpdates = (
    <Link href="/updates" onClick={seen} className="rel-link" style={{ color: color.brick, fontSize: phone ? font.sm : font.base, fontWeight: 600, textDecoration: "none" }}>
      All updates
    </Link>
  );
  const gotIt = (full: boolean) => (
    <button onClick={seen} autoFocus className="rel-got" style={{ height: full ? 48 : 44, width: full ? "100%" : undefined, padding: "0 22px", borderRadius: 12, border: 0, background: color.brick, color: "#fff", font: "inherit", fontSize: font.lg, fontWeight: 600, cursor: "pointer" }}>
      Got it
    </button>
  );
  const css = <style>{`.rel-link:hover{text-decoration:underline;text-underline-offset:3px}.rel-got:hover{background:#7e1b0b}`}</style>;
  // On document.body: a page with a CSS transform (the fade-in) would otherwise move a fixed dialog off screen.
  return createPortal(
    phone ? (
      <>
        {css}
        <div onClick={seen} style={{ position: "fixed", inset: 0, background: "rgba(29,26,15,.32)", zIndex: 70 }} />
        <div ref={box} role="dialog" aria-modal="true" aria-labelledby="rel-title" style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 71, background: "#fff", color: color.ink, borderRadius: "20px 20px 0 0", boxShadow: "0 -12px 40px rgba(29,26,15,.18)", padding: "10px 16px calc(20px + env(safe-area-inset-bottom))", display: "flex", flexDirection: "column", gap: 14 }}>
          <span style={{ width: 36, height: 4, borderRadius: 999, background: color.border, alignSelf: "center" }} />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <span style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
              <b id="rel-title" style={{ fontSize: font.xl }}>{release.name}</b>
              <span style={{ fontSize: font.xs, fontWeight: 600, color: color.t3 }}>{release.version}</span>
            </span>
            <button onClick={seen} aria-label="Close" style={{ border: 0, background: "#f4f1ec", width: 44, height: 44, borderRadius: "50%", font: "inherit", fontSize: font.lg, cursor: "pointer", flex: "none" }}>×</button>
          </div>
          {lines(font.base, 6)}
          {gotIt(true)}
          <span style={{ alignSelf: "center" }}>{allUpdates}</span>
        </div>
      </>
    ) : (
      <>
        {css}
        <div onClick={seen} style={{ position: "fixed", inset: 0, background: "rgba(29,26,15,.45)", zIndex: 70 }} />
        <div ref={box} role="dialog" aria-modal="true" aria-labelledby="rel-title" style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: 420, maxWidth: "calc(100vw - 32px)", background: color.page, color: color.ink, borderRadius: 16, overflow: "hidden", zIndex: 71, boxShadow: "0 24px 60px rgba(29,26,15,.3)" }}>
          <div style={{ background: color.ink, color: "#fff", padding: "18px 22px", display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ flex: 1, display: "flex", alignItems: "baseline", gap: 10, minWidth: 0 }}>
              <b id="rel-title" style={{ fontSize: font["2xl"], fontWeight: 700 }}>{release.name}</b>
              <span style={{ fontSize: font.xs, fontWeight: 600, color: color.onDark }}>{release.version}</span>
            </span>
            <button onClick={seen} aria-label="Close" style={{ border: 0, background: "rgba(255,255,255,.1)", color: "#fff", width: 30, height: 30, borderRadius: "50%", cursor: "pointer", font: "inherit", fontSize: font.lg, lineHeight: 1, flex: "none" }}>×</button>
          </div>
          <div style={{ padding: "18px 22px 6px" }}>{lines(font.md, 7)}</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "18px 22px 20px" }}>
            {allUpdates}
            {gotIt(false)}
          </div>
        </div>
      </>
    ),
    document.body,
  );
}
