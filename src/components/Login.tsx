"use client";

import { useEffect, useRef, useState } from "react";
import { LegalLinks } from "./LegalLinks";
import { WAITLIST_NOTICE, WAITLIST_OPTIN_NOTICE } from "@/lib/legal";
import { NEXT_MOVES } from "@/lib/onboarding";
import { color, font } from "@/lib/tokens";
import { BRAND } from "@/lib/brand";

/** waitlist: FEATURE_WAITLIST (#9), which adds the "what would you search for" question and the confirm email. */
export function Login({ emailEnabled, inviteOnly, turnstileSiteKey = "", kinds = false, signedOut = false, channel = null, start, waitlist = false }: { emailEnabled: boolean; inviteOnly: boolean; turnstileSiteKey?: string; kinds?: boolean; signedOut?: boolean; channel?: string | null; start?: "signin" | "request"; waitlist?: boolean }) {
  const [mode, setMode] = useState<"signin" | "request">(start ?? (inviteOnly && !emailEnabled ? "request" : "signin"));
  return (
    <AuthCard>
      {mode === "signin" ? (
        <SignIn emailEnabled={emailEnabled} inviteOnly={inviteOnly} signedOut={signedOut} turnstileSiteKey={turnstileSiteKey} onRequest={() => setMode("request")} />
      ) : (
        <RequestAccess emailEnabled={emailEnabled} turnstileSiteKey={turnstileSiteKey} kinds={kinds} channel={channel} waitlist={waitlist} onSignIn={() => setMode("signin")} />
      )}
    </AuthCard>
  );
}

const field: React.CSSProperties = { height: 46, border: `1.5px solid ${color.border}`, background: "#fff", borderRadius: 10, padding: "0 14px", fontSize: font.md, outline: "none", color: color.ink };
const label: React.CSSProperties = { fontSize: font.base, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: color.t2 };
const linkBtn: React.CSSProperties = { border: 0, background: "transparent", padding: 0, color: color.brick, fontWeight: 600, fontSize: "inherit", cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 };

function SignIn({ emailEnabled, inviteOnly, signedOut, turnstileSiteKey, onRequest }: { emailEnabled: boolean; inviteOnly: boolean; signedOut: boolean; turnstileSiteKey: string; onRequest: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "signing" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  // Turnstile shows up after a few wrong passwords for one email (#2341).
  const [challenge, setChallenge] = useState(false);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);

  const fail = async (res: Response | null, fallback: string) => {
    const data = await res?.json().catch(() => ({}));
    setMsg(data?.error === "Invalid input" ? "Enter a valid email address." : data?.error || fallback);
    setState("error");
    return data;
  };

  const sendLink = async () => {
    if (!email.trim()) {
      setMsg("Enter your email first.");
      return setState("error");
    }
    setState("sending");
    const res = await fetch("/api/auth/request", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) }).catch(() => null);
    if (res?.ok) return setState("sent");
    await fail(res, "Couldn't send the link. Try again.");
  };

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("signing");
    const res = await fetch("/api/auth/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, turnstileToken: token || undefined }) }).catch(() => null);
    if (res?.ok) return window.location.replace(new URL("/finds", window.location.origin));
    const data = await fail(res, "Couldn't sign in. Try again.");
    if (data?.challenge && turnstileSiteKey) {
      // A Turnstile token works once, so each retry gets a fresh check.
      setChallenge(true);
      setToken("");
      setResetKey((k) => k + 1);
    }
  };

  if (state === "sent")
    return (
      <>
        <Eyebrow>Check your email</Eyebrow>
        <h1 style={h1}>A sign-in link is on its way</h1>
        <p style={p}>
          If <strong style={{ color: color.ink }}>{email}</strong> has an account, the link is in your inbox. It works once and expires in 15 minutes.
        </p>
        <button onClick={() => setState("idle")} style={{ ...ghost, marginTop: 22 }}>Use a different email</button>
      </>
    );

  const busy = state === "sending" || state === "signing";
  return (
    <>
      {/* A plain sign-in page for people who already have an account (#517). A password or an emailed link (#2341). */}
      {signedOut && (
        <div role="status" style={{ marginBottom: 16, padding: "8px 12px", borderRadius: 10, background: "#F3F7F1", border: "1px solid #CFE3C6", fontSize: font.base, color: color.greenText }}>
          You&apos;re signed out.
        </div>
      )}
      <Eyebrow>Welcome back</Eyebrow>
      <h1 style={h1}>Sign in to {BRAND.name}</h1>
      <p style={p}>Use your password, or get a one-time sign-in link by email.</p>
      <form onSubmit={signIn} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 24 }}>
        <label htmlFor="email" style={label}>Email</label>
        <input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="f-brick" style={field} />
        <label htmlFor="password" style={{ ...label, marginTop: 8 }}>Password</label>
        <input id="password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="f-brick" style={field} />
        {challenge && turnstileSiteKey && <Turnstile siteKey={turnstileSiteKey} action="password" resetKey={resetKey} onToken={setToken} />}
        <button type="submit" disabled={busy || (challenge && !!turnstileSiteKey && !token)} style={primary}>{state === "signing" ? "Signing in…" : "Sign in"}</button>
        {state === "error" && <div role="alert" style={{ fontSize: font.base, color: color.brick }}>{msg}</div>}
      </form>
      {emailEnabled ? (
        <div style={{ fontSize: font.base, color: color.t2, marginTop: 14 }}>
          No password, or forgot it? <button type="button" onClick={sendLink} disabled={busy} style={linkBtn}>{state === "sending" ? "Sending…" : "Email me a sign-in link"}</button>
        </div>
      ) : (
        <p style={{ ...p, marginTop: 14, fontSize: font.base }}>Sign-in emails aren&apos;t on yet. If you were invited, open the sign-in link you were sent.</p>
      )}
      <div style={{ fontSize: font.base, color: color.t2, lineHeight: 1.5, marginTop: 22, paddingTop: 16, borderTop: `1px solid ${color.border}` }}>
        <strong style={{ color: color.ink }}>New here?</strong> On the days you pick, {BRAND.name} searches job boards and company sites, scores every role from 1 to 5,
        and puts the matches on your board.{" "}
        {inviteOnly ? (
          <>It&apos;s invite only for now. <button onClick={onRequest} style={linkBtn}>Request access</button></>
        ) : (
          "The same link creates your account."
        )}
      </div>
    </>
  );
}

function RequestAccess({ emailEnabled, turnstileSiteKey, kinds, channel, waitlist, onSignIn }: { emailEnabled: boolean; turnstileSiteKey: string; kinds: boolean; channel: string | null; waitlist: boolean; onSignIn: () => void }) {
  const [email, setEmail] = useState("");
  const [searchFor, setSearchFor] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [kind, setKind] = useState<string>("job");
  const [move, setMove] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("sending");
    const res = await fetch("/api/auth/request-access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, kind, nextMove: kind === "job" ? move ?? undefined : undefined, turnstileToken: token || undefined, channel: channel ?? undefined, ...(waitlist && searchFor.trim() && { searchFor: searchFor.trim() }) }),
    }).catch(() => null);
    if (res?.ok) {
      setConfirm(!!(await res.json().catch(() => ({})))?.confirm);
      return setState("sent");
    }
    const data = await res?.json().catch(() => ({}));
    setMsg(data?.error === "Invalid input" ? "Enter a valid email address." : data?.error || "Couldn't send your request. Try again.");
    // A Turnstile token works once, so a retry needs a fresh one.
    if (turnstileSiteKey) {
      setToken("");
      setResetKey((k) => k + 1);
    }
    setState("error");
  };

  if (state === "sent" && confirm)
    return (
      <>
        <Eyebrow>One more step</Eyebrow>
        <h1 style={h1}>Check your email</h1>
        <p style={p}>
          We sent a link to <strong style={{ color: color.ink }}>{email}</strong>. Tap it to confirm and you&apos;re on the list. It can take a minute, and it may land in spam.
        </p>
      </>
    );

  if (state === "sent")
    return (
      <>
        <Eyebrow>You&apos;re on the list</Eyebrow>
        <h1 style={h1}>Thanks. We&apos;ll be in touch.</h1>
        <p style={p}>
          When your access is approved, you&apos;ll get a link {emailEnabled ? <>at <strong style={{ color: color.ink }}>{email}</strong></> : `from the person who runs ${BRAND.name}`} to set up your account.
        </p>
      </>
    );

  return (
    <>
      <Eyebrow>Request access</Eyebrow>
      <h1 style={h1}>Get on the list</h1>
      <p style={p}>{BRAND.name} is invite only while it&apos;s in testing. Leave your email and we&apos;ll send you an invite.</p>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 24 }}>
        <label htmlFor="req-email" style={label}>Email</label>
        <input id="req-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="f-brick" style={field} />
        {kinds && (
        <fieldset style={{ border: 0, padding: 0, margin: "18px 0 8px", display: "flex", flexDirection: "column", gap: 10 }}>
          <legend style={{ ...label, marginBottom: 10 }}>What do you want {BRAND.name} to find?</legend>
          {([
            ["job", "A job or role", `${BRAND.name} searches job boards and company sites every week and scores what it finds.`],
            ["rfp", "Contract opportunities (RFPs)", `${BRAND.name} watches solicitations and scores them against your business. Starting with federal.`],
          ] as const).map(([key, lab, note]) => {
            const on = kind === key;
            return (
              <button
                type="button"
                key={key}
                aria-pressed={on}
                onClick={() => setKind(key)}
                style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "12px 16px", borderRadius: 10, border: `1.5px solid ${on ? color.ink : color.border}`, background: on ? color.ink : "#fff", color: on ? "#fff" : color.ink, fontSize: font.base, fontWeight: 500, cursor: "pointer", textAlign: "left" }}
              >
                <span style={{ width: 14, height: 14, borderRadius: "50%", border: `1.5px solid ${on ? color.orange : "#CFC6B9"}`, background: on ? color.orange : "transparent", flex: "none" }} />
                <span>
                  {lab}
                  <span style={{ display: "block", fontSize: font.base, fontWeight: 400, lineHeight: 1.45, opacity: 0.75, marginTop: 3 }}>{note}</span>
                </span>
              </button>
            );
          })}
        </fieldset>
        )}
        {kind === "job" && (
        <fieldset style={{ border: 0, padding: 0, margin: "18px 0 8px", display: "flex", flexDirection: "column", gap: 10 }}>
          <legend style={{ ...label, marginBottom: 10 }}>What&apos;s your next move? <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>(optional)</span></legend>
          {NEXT_MOVES.map((m) => {
            const on = move === m.key;
            return (
              <button
                type="button"
                key={m.key}
                aria-pressed={on}
                onClick={() => setMove(on ? null : m.key)}
                style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "12px 16px", borderRadius: 10, border: `1.5px solid ${on ? color.ink : color.border}`, background: on ? color.ink : "#fff", color: on ? "#fff" : color.ink, fontSize: font.base, fontWeight: 500, cursor: "pointer", textAlign: "left" }}
              >
                <span style={{ width: 14, height: 14, borderRadius: "50%", border: `1.5px solid ${on ? color.orange : "#CFC6B9"}`, background: on ? color.orange : "transparent", flex: "none" }} />
                {m.label}
              </button>
            );
          })}
        </fieldset>
        )}
        {waitlist && (
          <>
            <label htmlFor="req-search" style={{ ...label, marginTop: 18 }}>
              What would you want it to look for? <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>(optional)</span>
            </label>
            <textarea
              id="req-search"
              rows={3}
              maxLength={500}
              value={searchFor}
              onChange={(e) => setSearchFor(e.target.value)}
              placeholder="A design lead role in Chicago, a two-bedroom rental near a good school, grants for a small nonprofit…"
              className="f-brick"
              style={{ ...field, height: "auto", padding: "12px 14px", fontFamily: "inherit", fontSize: font.base, lineHeight: 1.45, resize: "vertical" }}
            />
          </>
        )}
        {turnstileSiteKey && <Turnstile siteKey={turnstileSiteKey} action="request-access" resetKey={resetKey} onToken={setToken} />}
        <p style={{ fontSize: font.base, lineHeight: 1.5, color: color.t2, margin: 0 }}>{waitlist ? WAITLIST_OPTIN_NOTICE : WAITLIST_NOTICE}</p>
        <button type="submit" disabled={state === "sending" || (!!turnstileSiteKey && !token)} style={primary}>{state === "sending" ? "Sending…" : "Request access"}</button>
        {state === "error" && <div role="alert" style={{ fontSize: font.base, color: color.brick }}>{msg}</div>}
      </form>
      <div style={{ fontSize: font.base, color: color.t2, marginTop: 18 }}>
        Already have an account? <button onClick={onSignIn} style={linkBtn}>Sign in</button>
      </div>
    </>
  );
}

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let turnstileScript: Promise<TurnstileApi> | null = null;

/** Loads Cloudflare's script once. Added from code, so the page CSP's 'strict-dynamic' lets it run (#13). */
function loadTurnstile() {
  turnstileScript ??= new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const s = document.createElement("script");
    s.src = TURNSTILE_SRC;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing")));
    s.onerror = () => {
      turnstileScript = null;
      reject(new Error("turnstile failed to load"));
    };
    document.head.appendChild(s);
  });
  return turnstileScript;
}

/** Cloudflare Turnstile widget (#13). Reports a token when the check passes, "" when it expires or fails. */
function Turnstile({ siteKey, action, resetKey, onToken }: { siteKey: string; action: string; resetKey: number; onToken: (token: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let id: string | null = null;
    let gone = false;
    loadTurnstile()
      .then((api) => {
        if (gone || !box.current) return;
        id = api.render(box.current, {
          sitekey: siteKey,
          action,
          callback: (t: string) => onToken(t),
          "expired-callback": () => onToken(""),
          "error-callback": () => onToken(""),
        });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [siteKey, action, resetKey, onToken]);
  return (
    <>
      <div ref={box} style={{ minHeight: 65, marginTop: 4 }} />
      {failed && <div role="alert" style={{ fontSize: font.base, color: color.brick }}>The bot check didn&apos;t load. Check your connection and reload the page.</div>}
    </>
  );
}

export function AuthCard({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "32px 16px", background: "#EFEEEC" }}>
      <div style={{ width: "100%", maxWidth: 460, background: "#fff", borderRadius: 16, overflow: "hidden", boxShadow: "0 24px 60px rgba(29,26,15,.08)" }}>
        <div style={{ background: color.ink, color: "#fff", padding: "22px 26px" }}>
          <div className="wordmark">{BRAND.name}</div>
        </div>
        <div style={{ padding: "28px 26px 30px" }}>{children}</div>
      </div>
      <LegalLinks style={{ marginTop: 16 }} />
    </div>
  );
}

export const Eyebrow = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontSize: font.base, fontWeight: 700, letterSpacing: ".14em", textTransform: "uppercase", color: color.brick }}>{children}</div>
);
export const h1: React.CSSProperties = { margin: "8px 0 0", fontSize: font["4xl"], fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.15 };
export const p: React.CSSProperties = { margin: "10px 0 0", fontSize: font.base, lineHeight: 1.5, color: color.t2, textWrap: "pretty" };
export const primary: React.CSSProperties = { height: 46, borderRadius: 12, border: 0, background: color.brick, color: "#fff", fontSize: font.base, fontWeight: 600, cursor: "pointer" };
const ghost: React.CSSProperties = { height: 40, padding: "0 16px", borderRadius: 10, border: "1.5px solid #1D1A0F", background: "#fff", color: color.ink, fontSize: font.base, fontWeight: 600, cursor: "pointer" };
