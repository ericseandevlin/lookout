import { Settings } from "@/components/Settings";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Settings · ${BRAND.name}` };

export default function Page() {
  return <Settings />;
}
