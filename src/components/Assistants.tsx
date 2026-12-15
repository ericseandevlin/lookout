"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./store";
import { btn, Row, Section, Seg } from "./Settings";
import { color, font } from "@/lib/tokens";
import { BRAND } from "@/lib/brand";

type Token = { id: string; name: string; scope: "read" | "write"; createdAt: string; lastUsedAt: string | null };

const field: React.CSSProperties = { width: "100%", maxWidth: 360, height: 42, border: `1.5px solid ${color.border}`, background: "#fff", borderRadius: 10, padding: "0 13px", fontSize: font.base, outline: "none", color: color.ink };
const code: React.CSSProperties = { fontSize: font.xs, wordBreak: "break-all", background: color.surface, borderRadius: 8, padding: "10px 12px", display: "block" };

/** Tokens for AI assistants that use the MCP server (#2351). Shown when FEATURE_MCP is on. */
export function AssistantsSection() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"read" | "write">("read");
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const endpoint = typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`;

  const load = useCallback(() => api<{ tokens: Token[] }>("/api/mcp-tokens").then((r) => setTokens(r.tokens)).catch(() => setTokens([])), []);
  useEffect(() => {
    void load();
  }, [load]);

  const make = async () => {
    setErr("");
    try {
      const r = await api<{ token: string }>("/api/mcp-tokens", { method: "POST", json: { name, scope } });
      setMade(r.token);
      setCopied(false);
      setName("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't make a token. Try again.");
    }
  };
  // The row goes only once the server has revoked it (#202).
  const revoke = async (id: string) => {
    setErr("");
    try {
      await api(`/api/mcp-tokens/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't revoke it. It still works; try again.");
    }
  };
  const copy = async () => {
    if (!made) return;
    await navigator.clipboard.writeText(made).catch(() => {});
    setCopied(true);
  };

  return (
    <>
      <Section id="assistants">AI assistants</Section>
      <Row
        title="Connect an assistant"
        help="Let Claude, Codex, Cursor or another AI assistant read your board, sort finds and start drafts. It can't approve or send an application."
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="What it's for, like Claude Code" aria-label="Token name" maxLength={60} className="f-brick" style={field} />
          <Seg<"read" | "write"> opts={[["Read only", "read"], ["Read and change", "write"]]} cur={scope} pick={setScope} />
          <div>
            <button onClick={make} disabled={!name.trim()} style={{ ...btn("solid"), opacity: name.trim() ? 1 : 0.5 }}>Make a token</button>
          </div>
          {made && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: font.base, fontWeight: 600 }}>Copy this into your assistant now. It won&apos;t be shown again.</div>
              <code style={code}>{made}</code>
              <div style={{ fontSize: font.base, color: color.t2 }}>Server address</div>
              <code style={code}>{endpoint}</code>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <button onClick={copy} style={btn("solid")}>{copied ? "Copied" : "Copy token"}</button>
                <a href={`${BRAND.repo}/blob/main/docs/mcp.md`} target="_blank" rel="noopener" style={{ color: color.brick, fontSize: font.base }}>Setup steps for each assistant</a>
              </div>
            </div>
          )}
          {err && <div role="alert" style={{ fontSize: font.base, color: color.brick }}>{err}</div>}
        </div>
      </Row>
      {!!tokens?.length && (
        <Row title="Your tokens" help="Revoke any you no longer use. The assistant loses access right away.">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {tokens.map((t) => (
              <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: font.base, fontWeight: 600 }}>{t.name}</span>
                <span style={{ fontSize: font.base, color: color.t2 }}>
                  {t.scope === "write" ? "Read and change" : "Read only"}. {t.lastUsedAt ? `Last used ${new Date(t.lastUsedAt).toLocaleString()}` : "Not used yet"}.
                </span>
                <button onClick={() => revoke(t.id)} style={btn("text")}>Revoke</button>
              </div>
            ))}
          </div>
        </Row>
      )}
    </>
  );
}
