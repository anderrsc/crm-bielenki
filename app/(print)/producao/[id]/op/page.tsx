import { notFound } from "next/navigation";
import { getRequestClient } from "@/lib/supabase/server";
import { loadProductionOrderSheet } from "@/lib/production-order-sheet";
import { ProductionOrderSheet } from "@/components/production-order-sheet";

export const metadata = { title: "Ordem de produção — Marquinhos" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !process.env.NEXT_PUBLIC_SUPABASE_URL) notFound();
  const data = await loadProductionOrderSheet(await getRequestClient(), id);
  if (!data) notFound();
  return <ProductionOrderSheet data={data} />;
}
