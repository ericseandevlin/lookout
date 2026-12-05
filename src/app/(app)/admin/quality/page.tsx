import { AdminQuality } from "@/components/AdminQuality";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Finds quality · ${BRAND.name}` };

export default function Page() {
  return <AdminQuality />;
}
