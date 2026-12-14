import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { getAccessConfig } from "@/lib/config";
import { Landing } from "@/components/landing/Landing";
import { featureOn } from "@/lib/features";
import { channelOf } from "@/lib/metrics";
import { BRAND } from "@/lib/brand";
import { INDEXABLE } from "@/lib/seo";

export const dynamic = "force-dynamic";
export const metadata = {
  title: `${BRAND.name} · job search that reads the postings for you`,
  description: `You answer five questions about what you want. On the days you pick, ${BRAND.name} searches job boards and company sites, reads each posting, and puts the jobs that fit on your board, each with a score from 1 to 5 and the reasons.`,
  openGraph: { images: ["/landing/product.jpg"] },
  robots: INDEXABLE,
};

/** The one-page site (#600). Signed-in people go straight to their board. A channel test's ?ref= (#527) rides along to /request-access. */
export default async function Home({ searchParams }: { searchParams: Promise<{ ref?: string; utm_source?: string; view?: string }> }) {
  const { ref, utm_source, view } = await searchParams;
  // ?view=1 shows the site to a signed-in person (#999).
  if (view !== "1" && (await getSessionUser())) redirect("/finds");
  const { signupMode } = await getAccessConfig();
  return <Landing inviteOnly={signupMode === "invite"} channel={channelOf(ref ?? utm_source)} pages={featureOn("WAITLIST")} />;
}
