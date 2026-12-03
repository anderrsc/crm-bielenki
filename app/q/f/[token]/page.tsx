import type { Metadata } from "next";
import { SheetQr } from "@/components/sheet-qr";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ficha", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SheetQr token={token} />;
}
