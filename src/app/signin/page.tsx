import { redirect } from "next/navigation";
import { featureOn } from "@/lib/features";
import { getSessionUser } from "@/lib/auth/session";
import { Login } from "@/components/Login";
import { env } from "@/lib/env";
import { getAccessConfig } from "@/lib/config";
import { channelOf } from "@/lib/metrics";
import { turnstileSiteKey } from "@/lib/turnstile";
import { BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";
export const metadata = { title: `Sign in · ${BRAND.name}` };

/** /signin (#517): the sign-in screen at its own address. Sign-out lands here with ?out=1; ?ref= tags a channel test (#527). */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ out?: string; ref?: string; utm_source?: string; view?: string }> }) {
  const { out, ref, utm_source, view } = await searchParams;
  // ?view=1 shows the page to a signed-in person (#999).
  if (view !== "1" && (await getSessionUser())) redirect("/finds");
  const { signupMode } = await getAccessConfig();
  return (
    <main>
      <Login emailEnabled={!!env.smtpUrl || env.logEmails} inviteOnly={signupMode === "invite"} turnstileSiteKey={turnstileSiteKey()} kinds={featureOn("SEARCHES")} signedOut={out === "1"} channel={channelOf(ref ?? utm_source)} waitlist={featureOn("WAITLIST")} />
    </main>
  );
}
