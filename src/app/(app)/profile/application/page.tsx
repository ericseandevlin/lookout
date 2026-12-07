import { notFound } from "next/navigation";
import { SavedAnswers } from "@/components/SavedAnswers";
import { canUseAutoApply } from "@/lib/apply";
import { getSessionUser } from "@/lib/auth/session";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Application answers · ${BRAND.name}` };

export default async function Page() {
  const user = await getSessionUser();
  if (!user || !canUseAutoApply(user)) notFound();
  return <SavedAnswers />;
}
