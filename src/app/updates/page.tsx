import Link from "next/link";
import { LegalLinks } from "@/components/LegalLinks";
import { liveReleases } from "@/lib/releases";
import { color, font } from "@/lib/tokens";

export const dynamic = "force-dynamic";
export const metadata = { title: "Updates · Lookout", robots: { index: false, follow: false } };

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** /updates (#1950): every release that is out, newest first. The "What's new" modal links here. */
export default function UpdatesPage() {
  const releases = liveReleases();
  return (
    <main style={{ minHeight: "100vh", background: color.page, color: color.ink, padding: "40px 16px 48px" }}>
      <div style={{ maxWidth: 640, margin: "0 auto" }}>
        <Link href="/" className="wordmark" style={{ fontSize: font["3xl"], color: color.ink, textDecoration: "none" }}>Lookout</Link>
        <h1 style={{ fontSize: font["4xl"], fontWeight: 700, margin: "40px 0 0" }}>Updates</h1>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 24 }}>
          {releases.map((r) => (
            <section key={r.version} aria-labelledby={`rel-${r.version}`} style={{ background: "#fff", border: `1px solid ${color.border}`, borderRadius: 16, padding: 22 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                <h2 id={`rel-${r.version}`} style={{ fontSize: font.xl, fontWeight: 700, margin: 0 }}>{r.name}</h2>
                <span style={{ fontSize: font.sm, fontWeight: 600, color: color.t2 }}>{r.version} · {day(r.date)}</span>
              </div>
              <ul style={{ listStyle: "none", margin: "14px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                {r.items.map((it) => (
                  <li key={it.text} style={{ display: "flex", gap: 12, alignItems: "baseline", fontSize: font.lg, lineHeight: 1.45 }}>
                    <span aria-hidden="true" style={{ flex: "none", width: 7, height: 7, borderRadius: "50%", background: color.brick, transform: "translateY(-2px)" }} />
                    <span>{it.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!releases.length && <p style={{ fontSize: font.lg, color: color.t2 }}>No updates yet.</p>}
        </div>
        <div style={{ marginTop: 40 }}><LegalLinks /></div>
      </div>
    </main>
  );
}
