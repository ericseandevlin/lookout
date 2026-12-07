import { SearchProfileView } from "@/components/SearchProfileView";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `What ${BRAND.name} sees · ${BRAND.name}` };

export default function Page() {
  return <SearchProfileView />;
}
