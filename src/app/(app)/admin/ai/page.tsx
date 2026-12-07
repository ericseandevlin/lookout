import { AdminAi } from "@/components/Admin";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `AI settings · ${BRAND.name}` };

export default function Page() {
  return <AdminAi />;
}
