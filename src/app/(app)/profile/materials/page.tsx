import { Materials } from "@/components/Materials";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Materials · ${BRAND.name}` };

export default function Page() {
  return <Materials />;
}
