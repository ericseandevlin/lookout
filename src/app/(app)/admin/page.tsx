import { AdminPeople } from "@/components/Admin";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Admin · ${BRAND.name}` };

export default function Page() {
  return <AdminPeople />;
}
