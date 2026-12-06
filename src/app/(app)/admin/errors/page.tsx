import { AdminErrors } from "@/components/AdminErrors";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Errors · ${BRAND.name}` };

export default function Page() {
  return <AdminErrors />;
}
