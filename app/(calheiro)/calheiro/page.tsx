import Link from "next/link";
import { requireCalheiro, serviceClient } from "@/lib/calheiro/server";
import { brl } from "@/lib/calheiro/pricing";
import { Flash, STATUS_LABEL } from "@/components/calheiro/flash";

export default async function Page({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const search = await searchParams;
  const { calheiro, discount, pix } = await requireCalheiro();
  const { data } = await serviceClient().from("calheiro_quotes")
    .select("id,number,title,customer_name,status,cost_total,cost_total_pix,customer_total,updated_at")
    .eq("calheiro_id", calheiro.id).order("updated_at", { ascending: false }).limit(200);
  const quotes = data ?? [];
  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Olá, {calheiro.name.split(" ")[0]}</p><h1 className="text-2xl font-semibold">Meus orçamentos</h1>
        <p className="text-sm text-black/60">Preço de retirada: tabela −{discount.toLocaleString("pt-BR")}%. No Pix ou dinheiro: mais {pix.toLocaleString("pt-BR")}% de desconto.</p></div>
      <Link href="/calheiro/novo" className="button">+ Novo orçamento</Link>
    </header>
    <Flash {...search} />
    {!quotes.length && <section className="card p-6 text-center text-sm text-black/60">Nenhum orçamento ainda. Toque em <b>Novo orçamento</b> para começar.</section>}
    <ul className="space-y-2">{quotes.map(q => <li key={q.id}>
      <Link href={`/calheiro/${q.id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 hover:shadow">
        <span><b>Nº {q.number}</b> · {q.title || q.customer_name || "Sem nome"}<span className="block text-xs text-black/50">{STATUS_LABEL[q.status] ?? q.status} · {new Date(q.updated_at).toLocaleDateString("pt-BR")}</span></span>
        <span className="text-right text-sm"><span className="block">Você paga: <b>{brl(Number(q.cost_total))}</b></span>
          {Number(q.customer_total) > 0 && <span className="block text-black/60">Cliente: {brl(Number(q.customer_total))}</span>}</span>
      </Link></li>)}</ul>
  </div>;
}
