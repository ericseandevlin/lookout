import { readToken } from "@/lib/bulkMail";
import { Unsubscribe } from "@/components/Unsubscribe";
import { BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";
export const metadata = { title: `Unsubscribe · ${BRAND.name}` };

/** Where the unsubscribe link in an email lands (#28). One button, no sign-in. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t = "" } = await searchParams;
  const parsed = readToken(t);
  return (
    <main>
      <Unsubscribe token={t} email={parsed?.email ?? null} list={parsed?.list ?? null} />
    </main>
  );
}
