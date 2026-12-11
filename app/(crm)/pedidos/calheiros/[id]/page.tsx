import Link from "next/link";
import { notFound } from "next/navigation";
import { getRequestClient } from "@/lib/supabase/server";
import { PrintButton } from "@/components/print-button";
import { ProductionOrderSheet } from "@/components/calheiro/production-order";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getRequestClient();
  const { data: q } = await db.from("calheiro_quotes").select("*, calheiro:calheiros(name,business_name,phone,document)").eq("id", id).maybeSingle();
  if (!q) notFound();
  return <div className="space-y-3">
    <div className="no-print flex gap-2"><Link href="/pedidos/calheiros" className="button-ghost">Voltar</Link><PrintButton /></div>
    <ProductionOrderSheet quote={q} calheiro={q.calheiro as never} />
  </div>;
}
