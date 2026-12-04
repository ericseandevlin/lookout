import { color, font } from "@/lib/tokens";

/** The dark banner at the top of a page: the search panel on Finds and the interview prompt on Auto-apply (#1948). */
export const Shell = ({ children, live, label }: { children: React.ReactNode; live?: boolean; label?: string }) => (
  <div role={label ? "region" : undefined} aria-label={label} className="setup board-sec lk-in" style={{ background: color.ink, color: "#fff", display: "flex", flexDirection: "column", gap: live ? 14 : 10 }}>{children}</div>
);
export const Eyebrow = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontSize: font.base, fontWeight: 700, letterSpacing: ".14em", textTransform: "uppercase", color: color.orange }}>{children}</div>
);
export const Title = ({ children }: { children: React.ReactNode }) => (
  <div className="setup-title" style={{ fontWeight: 700, letterSpacing: "-0.01em", textWrap: "pretty" }}>{children}</div>
);
export const Body = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontSize: font.base, lineHeight: 1.5, color: "#C9C1B5", maxWidth: 620, textWrap: "pretty" }}>{children}</div>
);
export const primaryBtn: React.CSSProperties = { height: 38, padding: "0 16px", borderRadius: 999, border: 0, background: color.orange, color: color.ink, fontSize: font.base, fontWeight: 600, cursor: "pointer" };
export const Dismiss = ({ onClick, label }: { onClick: () => void; label: string }) => (
  <button onClick={onClick} aria-label={label} style={{ border: 0, background: "rgba(255,255,255,.1)", color: "#fff", width: 30, height: 30, borderRadius: "50%", cursor: "pointer", fontSize: font.lg, lineHeight: 1, flex: "none" }}>×</button>
);
