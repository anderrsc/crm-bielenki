import Link from "next/link";
import { notFound } from "next/navigation";
import { CalheiroQuoteEditor } from "@/components/calheiro/quote-editor";
import { Flash, STATUS_LABEL } from "@/components/calheiro/flash";
import { SubmitButton } from "@/components/submit-button";
import { loadCompanyPricing, requireCalheiro, serviceClient } from "@/lib/calheiro/server";
import { brl, calheiroOptions, describeItem, itemQuantityLabel, type CalheiroItem } from "@/lib/calheiro/pricing";
import { closeCalheiroOrder, deleteCalheiroQuote } from "../actions";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const { calheiro, discount, pix } = await requireCalheiro();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: q } = await serviceClient().from("calheiro_quotes").select("*").eq("id", id).eq("calheiro_id", calheiro.id).maybeSingle();
  if (!q) notFound();
  const items = (q.items ?? []) as CalheiroItem[];
  const draft = q.status === "rascunho";
  const options = draft ? calheiroOptions((await loadCompanyPricing(calheiro.company_id)).prices) : null;
  return <div className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">{STATUS_LABEL[q.status] ?? q.status} · Nº {q.number}</p><h1 className="text-2xl font-semibold">{q.title || q.customer_name || "Orçamento"}</h1></div>
      <div className="flex flex-wrap gap-2">
        <Link href={`/calheiro/${id}/cliente`} className="button">Orçamento para o cliente</Link>
        {!draft && <Link href={`/calheiro/${id}/op`} className="button-ghost">Ordem de produção</Link>}
      </div>
    </header>
    <Flash {...search} />
    {draft && options ? <>
      <CalheiroQuoteEditor options={options} discount={discount} pix={pix} initial={{ id, title: q.title, customer_name: q.customer_name, customer_phone: q.customer_phone, customer_address: q.customer_address, items }} />
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Cliente fechou?</h2>
        <p className="text-sm text-black/60">Salve as peças antes. Ao fechar, o pedido vai para a Marquinhos produzir e sai a ordem de produção para imprimir. Depois disso as peças não mudam mais.</p>
        <div className="flex flex-wrap gap-2">
          <form action={closeCalheiroOrder}><input type="hidden" name="id" value={id} /><SubmitButton className="button" pendingText="Fechando…">Fechar pedido e gerar OP</SubmitButton></form>
          <form action={deleteCalheiroQuote}><input type="hidden" name="id" value={id} /><SubmitButton className="button-ghost" pendingText="Apagando…">Apagar orçamento</SubmitButton></form>
        </div>
      </section>
    </> : <section className="card space-y-2 p-4">
      <ul className="divide-y divide-black/5">{items.map((it, i) => <li key={i} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
        <span>{describeItem(it)}<span className="block text-black/50">{itemQuantityLabel(it)}{it.note ? ` · ${it.note}` : ""}</span></span><b>{brl(it.total)}</b></li>)}</ul>
      <p className="text-right">Você paga: <b>{brl(Number(q.cost_total))}</b> · Pix/dinheiro: <b>{brl(Number(q.cost_total_pix))}</b></p>
    </section>}
  </div>;
}
