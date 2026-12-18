"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApplicationStatus } from "@/lib/db/schema";
import { useConfirm } from "./Confirm";
import { api } from "./store";
import { letterHeaderFrom, readable, TEMPLATE_STYLE, type Template } from "@/lib/application/resumeLayout";
import { approvalLeft, card, muted, resumeText, type Detail, type LetterInfo } from "./review/shared";
import type { LetterStrategy } from "@/lib/application/letterStrategy";
import { Checklist } from "./review/Checklist";
import { EeoSection } from "./review/EeoSection";
import { ItemCard } from "./review/ItemCard";
import { KeywordSection } from "./review/KeywordPanel";
import { PostingText } from "./review/PostingText";
import { QuestionRow } from "./review/QuestionRow";
import { SendForMe } from "./review/SendForMe";
import { color, font } from "@/lib/tokens";
import { btn } from "./Settings";
import { BRAND } from "@/lib/brand";

export { DocPreview } from "./review/DocPreview";

const slug = (t: string) => t.toLowerCase().replace(/[^a-z]+/g, "-");
const WORKING: ApplicationStatus[] = ["queued", "scanning", "drafting"];
const POLL: ApplicationStatus[] = [...WORKING, "submitting"];
const SECTIONS: { title: string; kinds: string[]; help?: string }[] = [
  { title: "Resume", kinds: ["resume"] },
  { title: "Cover letter", kinds: ["cover_letter"] },
  { title: "People to reach", kinds: ["outreach"], help: `Drafts only. ${BRAND.name} never sends these.` },
  { title: "Questions", kinds: ["answer", "portfolio"] },
  { title: "Basic fields", kinds: ["field"], help: "No approval needed." },
];

/** /apply/[id]: everything Lookout drafted for one application, to edit, revise with AI and approve, then send. */
export function ApplicationReview({ id }: { id: string }) {
  const ask = useConfirm();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  // The posting opens in a side panel (#512): closed by default so the drafts get the full width.
  const [posting, setPosting] = useState(false);
  useEffect(() => {
    if (!posting) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPosting(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [posting]);

  const load = useCallback(
    () =>
      api<Detail>(`/api/apply/${id}`)
        .then((x) => {
          setD(x);
          return x;
        })
        .catch((e) => {
          setErr(e instanceof Error ? e.message : "Couldn't load");
          return null;
        }),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);
  const working = !!d && WORKING.includes(d.status);
  const [testing, setTesting] = useState<string | null>(null);
  // A letter strategy picked while Lookout rewrites the letters (after new facts) is shown once it's written, not dropped
  // with "Try again in a moment" (walkthrough 12-17 and 12-18).
  const want = useRef<{ itemId: string; strategy: LetterStrategy; done: string } | null>(null);
  const [waiting, setWaiting] = useState(false);
  // Also while the other cover letter strategies are being written, so their buttons turn on (#1484).
  const writingLetters = !!d?.letter && Object.values(d.letter.items).some((l) => l.writing);
  // Keep polling while a picked letter waits: its writing flag may not be set on the first load after the pick.
  const polling = (!!d && POLL.includes(d.status)) || (!!testing && (d?.report.fill?.at ?? "none") === testing) || writingLetters || waiting;

  const fill = async (mode: "test" | "submit") => {
    if (mode === "submit") {
      const ok = await ask({
        eyebrow: "Submit for me",
        title: `Send your application to ${d?.company}?`,
        body: `${BRAND.name} fills the form with the versions you approved, then sends it. If ${BRAND.name} can't complete the form (a CAPTCHA, a field it can't fill), it sends nothing and you finish with the checklist.`,
        confirmLabel: "Send it",
      });
      if (!ok) return;
    }
    setErr(null);
    try {
      setTesting(d?.report.fill?.at ?? "none");
      await api(`/api/apply/${id}/fill`, { method: "POST", json: { mode } });
      setSaid(mode === "test" ? "Filling the form in a test run. Nothing gets submitted. Takes about a minute." : "Sending. Takes about a minute.");
      await load();
    } catch (e) {
      setTesting(null);
      setErr(e instanceof Error ? e.message : "Couldn't start");
    }
  };

  const act = async (itemId: string, payload: Record<string, unknown>, done: string) => {
    setErr(null);
    try {
      const r = await api<{ status: ApplicationStatus; question?: string | null }>(`/api/apply/${id}/items/${itemId}`, { method: "POST", json: payload });
      await load();
      setSaid(r.question ? `${BRAND.name} asks: ${r.question}` : done);
      return true;
    } catch (e) {
      if ((e as { status?: number }).status === 409 && payload.action === "redraft" && typeof payload.strategy === "string") {
        want.current = { itemId, strategy: payload.strategy as LetterStrategy, done };
        setWaiting(true);
        setSaid(`${BRAND.name} is writing that letter. It shows here when it's ready.`);
        return false;
      }
      setErr(e instanceof Error ? e.message : "Couldn't save");
      return false;
    }
  };
  // The poll calls the newest act, with this render's state.
  const actRef = useRef(act);
  useEffect(() => {
    actRef.current = act;
  });
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(async () => {
      const x = await load();
      const w = want.current;
      if (!w || !x?.letter) return;
      const next = waitingLetter(w, x.letter);
      if (next === "wait") return;
      want.current = null;
      setWaiting(false);
      if (next === "pick") void actRef.current(w.itemId, { action: "redraft", strategy: w.strategy }, w.done);
      else setErr(`${BRAND.name} couldn't write that letter. Pick it again to retry.`);
    }, 4000);
    return () => clearInterval(t);
  }, [polling, load]);

  const pickTemplate = async (template: Template) => {
    setD((x) => (x ? { ...x, template } : x));
    try {
      await api("/api/apply", { method: "PATCH", json: { template } });
      setSaid(`${TEMPLATE_STYLE[template].label} design. Your resume and cover letter use it, here and in the files ${BRAND.name} uploads.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save");
    }
  };

  const pickAccent = async (hex: string) => {
    const accent = readable(hex);
    setD((x) => (x ? { ...x, accent } : x));
    try {
      await api("/api/apply", { method: "PATCH", json: { accent } });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save");
    }
  };

  const submitted = async () => {
    const ok = await ask({ eyebrow: "Mark as applied", title: `Did you submit the application to ${d?.company}?`, body: `${BRAND.name} records exactly what you approved and moves the role to Applied on your board.`, confirmLabel: "Yes, I applied" });
    if (!ok) return;
    try {
      await api(`/api/apply/${id}/submitted`, { method: "POST" });
      await load();
      setSaid("Recorded. The role is now Applied on your board.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save");
    }
  };

  if (!d) return <div className="page-pad lk-page" role="status" style={muted}>{err ?? "Loading…"}</div>;

  const required = d.items.filter((i) => i.required);
  const approved = required.filter((i) => i.approvedVersionId).length;
  const open = d.items.filter(askedInBox);
  const locked = d.status === "submitted";

  return (
    <div className="page-pad lk-page" style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1180 }}>
      {/* Wide screens: the posting docks beside the drafts, non-modal. Narrow: it slides over the page (#512). */}
      <style>{`.lk-review{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;align-items:start}
.lk-posting{position:fixed;top:0;right:0;bottom:0;width:min(440px,100vw);z-index:21;overflow:auto;border-radius:0 !important;box-shadow:-12px 0 40px rgba(29,26,15,.18)}
.lk-review section[id^="s-"]{scroll-margin-top:72px}
@media(min-width:1000px){.lk-review.with-posting{grid-template-columns:minmax(0,1fr) 380px}.lk-posting{position:sticky;top:68px;bottom:auto;width:auto;z-index:auto;max-height:calc(100dvh - 84px);border-radius:14px !important;box-shadow:none}}`}</style>
      <Link href="/apply" style={{ fontSize: font.base, color: color.ink }}>← All applications</Link>
      {/* The company is the biggest word; the role stands out under it, same order as the index rows (#1664). */}
      <div style={{ minWidth: 0 }}>
        <h1 style={{ margin: 0, fontSize: font["4xl"], fontWeight: 700, letterSpacing: "-0.02em" }}>{d.company}</h1>
        <div style={{ fontSize: font["2xl"], fontWeight: 600, marginTop: 2 }}>{d.role}</div>
      </div>

      {!working && d.items.length > 0 && (
        <nav aria-label="Sections" style={{ position: "sticky", top: 0, zIndex: 5, margin: "0 -4px", padding: "8px 4px", background: color.page, borderBottom: `1px solid ${color.border}`, display: "flex", alignItems: "center", gap: 4, overflowX: "auto" }}>
          {[
            ...(open.length > 0 && !locked ? [{ id: "s-needs", label: "Needs you" }] : []),
            ...SECTIONS.filter((s) => sectionItems(d.items, s.kinds, locked).length > 0).map((s) => ({ id: `s-${slug(s.title)}`, label: s.title })),
          ].map((s) => (
            <a key={s.id} href={`#${s.id}`} style={{ flex: "none", padding: "6px 10px", borderRadius: 8, fontSize: font.base, fontWeight: 600, color: color.t2, textDecoration: "none", whiteSpace: "nowrap" }}>
              {s.label}
            </a>
          ))}
          <button type="button" onClick={() => setPosting((p) => !p)} aria-pressed={posting} aria-controls="posting-panel" style={{ ...btn(posting ? "solid" : "outline"), height: 34, marginLeft: "auto", flex: "none" }}>
            {posting ? "Hide posting" : "Posting"}
          </button>
        </nav>
      )}

      <div aria-live="polite" style={{ ...muted, minHeight: 20 }}>{said}</div>
      {err && <div role="alert" style={{ fontSize: font.base, color: color.brick }}>{err}</div>}

      {working && <div style={card}>{BRAND.name} is {d.status === "drafting" ? "drafting your application" : "reading the application"}. This takes a minute or two; the page updates on its own.</div>}
      {d.status === "failed" && <div role="alert" style={{ ...card, borderColor: "#E8B4AA", color: color.brick }}>{d.report.error ?? "This one didn't work."} Go back to the list to try again.</div>}

      {!working && d.items.length > 0 && (
        <div className={posting ? "lk-review with-posting" : "lk-review"}>
          <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
            {!locked && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ fontSize: font.lg, fontWeight: 600 }}>
                  {BRAND.name} filled this application. Check each part, approve what should go out, then send it.
                </div>
                {approved === required.length ? (
                  <div style={{ ...muted, color: color.greenText }}>Everything is approved. Send it below.</div>
                ) : (
                  <div style={muted}>Left to approve: {approvalLeft(required).join(", ")}.</div>
                )}
              </div>
            )}

            {open.length > 0 && !locked && (
              <section id="s-needs" aria-labelledby="qs" style={{ ...card, borderColor: color.orange, background: "#FFF9F3" }}>
                <h2 id="qs" style={{ margin: "0 0 4px", fontSize: font.xl, fontWeight: 700 }}>{BRAND.name} needs you for {open.length === 1 ? "one thing" : `${open.length} things`}</h2>
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {open.map((i) => (
                    <QuestionRow key={i.id} item={i} onSave={(content) => act(i.id, { action: "edit", content, note: "Answered by you." }, "Saved. Common answers like this one are kept on your profile for next time.")} />
                  ))}
                </div>
              </section>
            )}

            {!!d.report.traps?.length && !locked && (
              <section aria-labelledby="traps" style={{ ...card, borderColor: "#E8B4AA", background: "#FFF6F4" }}>
                <h2 id="traps" style={{ margin: "0 0 4px", fontSize: font.xl, fontWeight: 700 }}>This posting tries to catch automated applications</h2>
                <p style={{ ...muted, margin: "0 0 10px" }}>
                  {BRAND.name} didn&apos;t follow {d.report.traps.length === 1 ? "it" : "them"}. Follow a visible one yourself if you want to.
                </p>
                <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6, fontSize: font.base }}>
                  {d.report.traps.map((t, i) => (
                    <li key={i}>
                      <span style={{ fontWeight: 600 }}>{t.hidden ? "Hidden from readers: " : "Visible: "}</span>“{t.text}”
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {d.items.some((i) => i.kind === "eeo") && !locked && <EeoSection d={d} act={act} />}

            {SECTIONS.map((s) => {
              // An item waiting on an answer sits in the box above, so it isn't asked twice (#1531).
              const list = sectionItems(d.items, s.kinds, locked);
              if (!list.length) return null;
              return (
                <section key={s.title} id={`s-${slug(s.title)}`} aria-labelledby={`sec-${s.title}`} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <h2 id={`sec-${s.title}`} style={{ margin: "6px 0 0", fontSize: font.xl, fontWeight: 700 }}>{s.title}</h2>
                  {s.help && !locked && <div style={{ ...muted, marginTop: -4 }}>{s.help}</div>}
                  {s.title === "Resume" && d.keywordRows && <KeywordSection d={d} rows={d.keywordRows} reload={load} locked={locked} />}
                  {list.map((i) => (
                    <ItemCard key={i.id} appId={d.id} item={i} locked={locked} act={act} interview={!!d.interviewKeywords} template={d.template} accent={d.accent} header={i.kind === "cover_letter" ? letterHeaderFrom(resumeText(d), "") : null} letter={i.kind === "cover_letter" && d.letter ? { ...(d.letter.items[i.id] ?? { strategy: d.letter.strategy, ready: [], writing: false }), suggested: d.letter.suggested, why: d.letter.why } : null} onTemplate={pickTemplate} onAccent={pickAccent} needsKeywords={!!d.keywordRows && !d.keywordsApproved} />
                  ))}
                </section>
              );
            })}

            {(d.status === "approved" || d.status === "submitting" || d.report.fill) && d.autoSubmit && <SendForMe d={d} busy={polling} onFill={fill} />}
            {(d.status === "manual" || d.status === "approved" || locked) && <Checklist d={d} onDone={submitted} />}
          </div>

          {posting && (
          <aside id="posting-panel" aria-label="The posting" className="lk-posting" style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: font.lg, fontWeight: 700, flex: 1 }}>The posting</h2>
              <button type="button" onClick={() => setPosting(false)} aria-label="Close the posting" style={{ ...btn("text"), height: 30 }}>
                Close
              </button>
            </div>
            {d.url && (
              <a href={d.url} target="_blank" rel="noreferrer" style={{ fontSize: font.base, color: color.ink }}>
                Open the original ↗
              </a>
            )}
            {d.posting ? <PostingText text={d.posting} /> : <div style={muted}>No description saved for this role.</div>}
          </aside>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A question the box at the top asks: a form answer Lookout needs typed in. A resume or letter with a question
 * stays in its section and shows the question on its card: typing into the box would replace the whole draft (#1662).
 */
/** A picked letter that was still being written: show it once written ("pick"), keep waiting, or give up when the writing ended without it. */
export function waitingLetter(want: { itemId: string; strategy: LetterStrategy }, letter: LetterInfo): "pick" | "wait" | "failed" {
  const l = letter.items[want.itemId];
  if (!l) return "failed";
  if (l.ready.includes(want.strategy)) return "pick";
  return l.writing ? "wait" : "failed";
}

export const askedInBox = (i: { kind: string; question: string | null }) => !!i.question && i.kind !== "resume" && i.kind !== "cover_letter";

/** One section's items. An item waiting on an answer sits in the box at the top instead, so it isn't asked twice (#1531). */
export const sectionItems = <T extends { kind: string; question: string | null }>(items: T[], kinds: string[], locked: boolean) =>
  items.filter((i) => kinds.includes(i.kind) && (locked || !askedInBox(i)));
