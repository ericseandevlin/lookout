import { notFound } from "next/navigation";
import { Knows } from "@/components/Knows";
import { featureOn } from "@/lib/features";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `What ${BRAND.name} knows · ${BRAND.name}` };

/** What Lookout knows (#1449), behind FEATURE_INTERVIEW. */
export default function Page() {
  if (!featureOn("INTERVIEW")) notFound();
  return <Knows />;
}
