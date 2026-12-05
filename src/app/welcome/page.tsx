import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { kindOf } from "@/lib/kinds";
import { getActiveSearch } from "@/lib/searches";
import { Welcome } from "@/components/Welcome";
import { BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";
export const metadata = { title: `Welcome · ${BRAND.name}` };

export default async function WelcomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/");
  if (user.onboardedAt) redirect("/finds");
  // The kind they picked at request-access (#8) decides what the welcome step asks.
  const search = await getActiveSearch(user.id);
  const cfg = kindOf(search?.kind);
  return (
    <main>
      <Welcome initialName={user.name} kind={cfg.id} />
    </main>
  );
}
