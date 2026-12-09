import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { ProductionOrderSheet } from "@/components/calheiro/production-order";
import { requireCalheiro, serviceClient } from "@/lib/calheiro/server";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { calheiro, companyName } = await requireCalheiro();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: q } = await serviceClient().from("calheiro_quotes").select("*").eq("id", id).eq("calheiro_id", calheiro.id).maybeSingle();
  if (!q || q.status === "rascunho") notFound();
  return <div className="space-y-3">
    <div className="no-print flex flex-wrap gap-2"><Link href={`/calheiro/${id}`} className="button-ghost">Voltar</Link><PrintButton label="Salvar PDF / imprimir" /></div>
    <p className="no-print rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">Pedido enviado para a {companyName}. Envie este PDF pelo WhatsApp ou leve impresso.</p>
    <ProductionOrderSheet quote={q} calheiro={calheiro} />
  </div>;
}
