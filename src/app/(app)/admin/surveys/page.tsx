import { AdminSurveys } from "@/components/AdminSurveys";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Surveys · ${BRAND.name}` };

export default function Page() {
  return <AdminSurveys />;
}
