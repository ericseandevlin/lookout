import { Finds } from "@/components/Finds";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Finds · ${BRAND.name}` };

export default function Page() {
  return <Finds />;
}
