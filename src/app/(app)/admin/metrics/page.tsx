import { AdminMetrics } from "@/components/AdminMetrics";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Metrics · ${BRAND.name}` };

export default function Page() {
  return <AdminMetrics />;
}
