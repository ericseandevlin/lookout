import { AdminActivity } from "@/components/AdminActivity";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Activity · ${BRAND.name}` };

export default function Page() {
  return <AdminActivity />;
}
