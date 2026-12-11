import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { requireCalheiro, serviceClient, signedUrls } from "@/lib/calheiro/server";
import { brl, customerTotal, sanitizeCustomer } from "@/lib/calheiro/pricing";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { calheiro } = await requireCalheiro();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: q } = await serviceClient().from("calheiro_quotes").select("*").eq("id", id).eq("calheiro_id", calheiro.id).maybeSingle();
  if (!q) notFound();
  const c = sanitizeCustomer(q.customer);
  const urls = await signedUrls([calheiro.logo_path, ...(c.photos ?? [])]);
  const logo = calheiro.logo_path ? urls[calheiro.logo_path] : null;
  const total = customerTotal(c);
  const date = new Date(q.updated_at);
  const until = new Date(date.getTime() + (c.validity_days ?? 7) * 86400000);
  const fileTitle = `${q.customer_name || "Orçamento"} - Orçamento ${q.number}`;
  return <div className="space-y-3">
    <title>{fileTitle}</title>
    <div className="no-print flex flex-wrap gap-2"><Link href={`/calheiro/${id}/cliente`} className="button-ghost">Editar</Link><PrintButton label="Salvar PDF / imprimir" /></div>
    {!c.lines.length && <p className="no-print rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Ainda sem itens para o cliente. Volte em <b>Editar</b> e toque em <b>Criar linhas</b>.</p>}
    <article className="print-sheet mx-auto max-w-[210mm] space-y-5 bg-white p-8 text-[13px] text-black shadow">
      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-4">
        <div className="flex items-center gap-4">
          {logo && <img src={logo} alt="" className="h-20 w-auto max-w-[180px] object-contain" />}
          <div><h1 className="text-xl font-bold">{calheiro.business_name || calheiro.name}</h1>
            {calheiro.phone && <p>{calheiro.phone}</p>}{calheiro.email && <p>{calheiro.email}</p>}{calheiro.document && <p>{calheiro.document}</p>}</div>
        </div>
        <div className="text-right"><p className="text-lg font-bold">ORÇAMENTO Nº {q.number}</p><p>{date.toLocaleDateString("pt-BR")}</p><p>Válido até {until.toLocaleDateString("pt-BR")}</p></div>
      </header>
      {(q.customer_name || q.customer_address || q.customer_phone) && <section><p className="text-xs font-bold uppercase text-black/60">Cliente</p>
        <p className="font-semibold">{q.customer_name}</p>{q.customer_phone && <p>{q.customer_phone}</p>}{q.customer_address && <p>{q.customer_address}</p>}</section>}
      <table className="w-full border-collapse">
        <thead><tr className="bg-black text-left text-white"><th className="p-2">Item</th><th className="p-2 text-right">Qtd.</th><th className="p-2 text-right">Unitário</th><th className="p-2 text-right">Total</th></tr></thead>
        <tbody>{c.lines.map((l, i) => <tr key={i} className="border-b border-black/10 align-top">
          <td className="p-2"><b>{l.name}</b>{l.description && <span className="block text-black/60">{l.description}</span>}</td>
          <td className="p-2 text-right whitespace-nowrap">{l.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} {l.unit}</td>
          <td className="p-2 text-right whitespace-nowrap">{brl(l.unit_price)}</td>
          <td className="p-2 text-right whitespace-nowrap">{brl(l.quantity * l.unit_price)}</td></tr>)}
          {!!c.labor && <tr className="border-b border-black/10"><td className="p-2"><b>Mão de obra</b></td><td /><td /><td className="p-2 text-right">{brl(c.labor)}</td></tr>}
        </tbody>
        <tfoot><tr><td colSpan={3} className="p-2 text-right text-base font-bold">TOTAL</td><td className="bg-black/5 p-2 text-right text-base font-bold whitespace-nowrap">{brl(total)}</td></tr></tfoot>
      </table>
      {c.payment_terms && <section><p className="text-xs font-bold uppercase text-black/60">Condição de pagamento</p><p className="whitespace-pre-line">{c.payment_terms}</p></section>}
      {c.notes && <section><p className="text-xs font-bold uppercase text-black/60">Observações</p><p className="whitespace-pre-line">{c.notes}</p></section>}
      {!!c.photos?.length && <section className="grid grid-cols-2 gap-3 break-inside-avoid">{c.photos.map(p => urls[p] && <img key={p} src={urls[p]} alt="" className="max-h-64 w-full rounded object-cover" />)}</section>}
      <footer className="pt-6 text-center"><div className="mx-auto w-64 border-t border-black pt-1">{calheiro.business_name || calheiro.name}</div></footer>
    </article>
  </div>;
}
