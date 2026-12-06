import { notFound } from "next/navigation";
import { Events } from "@/components/Events";
import { featureOn } from "@/lib/features";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Events · ${BRAND.name}` };

export default function Page() {
  if (!featureOn("EVENTS")) notFound();
  return <Events />;
}
