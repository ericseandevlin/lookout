import { Profile } from "@/components/Profile";
import { BRAND } from "@/lib/brand";

export const metadata = { title: `Search profile · ${BRAND.name}` };

export default function Page() {
  return <Profile />;
}
