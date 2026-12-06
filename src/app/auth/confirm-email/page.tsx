import { ConfirmEmail } from "@/components/ConfirmEmail";
import { BRAND } from "@/lib/brand";

export const metadata = { referrer: "no-referrer" as const, title: `Confirm email · ${BRAND.name}` };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <main>
      <ConfirmEmail token={typeof token === "string" ? token : ""} />
    </main>
  );
}
