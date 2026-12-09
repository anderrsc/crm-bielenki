import { BrandLogo } from "@/components/brand-logo";
import { brl, describeItem, itemQuantityLabel, type CalheiroItem } from "@/lib/calheiro/pricing";

type Quote = { number: number; title: string | null; customer_name: string | null; customer_address: string | null; items: unknown; cost_total: number | string; cost_total_pix: number | string; discount_percent: number | string; pix_percent: number | string; closed_at: string | null; status: string };
type Calheiro = { name: string; business_name: string | null; phone: string | null; document: string | null };

/** Ordem de produção do pedido do calheiro (mesma folha no portal e no CRM). */
export function ProductionOrderSheet({ quote, calheiro }: { quote: Quote; calheiro: Calheiro }) {
  const items = (Array.isArray(quote.items) ? quote.items : []) as CalheiroItem[];
  const pieces = items.filter(i => i.kind === "peca"), extras = items.filter(i => i.kind === "acessorio");
  const closed = quote.closed_at ? new Date(quote.closed_at) : null;
  return <article className="print-sheet mx-auto max-w-[210mm] space-y-4 bg-white p-8 text-[13px] text-black shadow">
    <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-3">
      <BrandLogo print />
      <div className="text-right"><p className="text-lg font-bold">ORDEM DE PRODUÇÃO — CALHEIRO</p><p>Pedido nº {quote.number}{closed ? ` · ${closed.toLocaleDateString("pt-BR")}` : ""}</p><p className="font-semibold">RETIRADA NA EMPRESA</p></div>
    </header>
    <section className="grid grid-cols-2 gap-3">
      <div><p className="text-xs font-bold uppercase text-black/60">Calheiro</p><p className="font-semibold">{calheiro.business_name || calheiro.name}</p>{calheiro.business_name && <p>{calheiro.name}</p>}{calheiro.phone && <p>{calheiro.phone}</p>}{calheiro.document && <p>{calheiro.document}</p>}</div>
      <div><p className="text-xs font-bold uppercase text-black/60">Obra</p><p>{quote.title || "—"}</p>{quote.customer_name && <p>Cliente: {quote.customer_name}</p>}{quote.customer_address && <p>{quote.customer_address}</p>}</div>
    </section>
    {!!pieces.length && <table className="w-full border-collapse">
      <thead><tr className="bg-black text-left text-white"><th className="p-2">#</th><th className="p-2">Peça</th><th className="p-2">Espessura</th><th className="p-2">Corte</th><th className="p-2">Cor</th><th className="p-2 text-right">Qtd. × metros</th><th className="p-2 text-right">Valor</th></tr></thead>
      <tbody>{pieces.map((p, i) => p.kind === "peca" && <tr key={i} className="border-b border-black/15 align-top">
        <td className="p-2">{i + 1}</td><td className="p-2 font-semibold">{p.product}{p.note && <span className="block font-normal text-black/60">{p.note}</span>}</td>
        <td className="p-2">{p.thickness}</td><td className="p-2">{p.cut}</td><td className="p-2">{p.color.replace("Aluminio", "Alumínio")}</td>
        <td className="p-2 text-right whitespace-nowrap">{itemQuantityLabel(p)}</td><td className="p-2 text-right whitespace-nowrap">{brl(p.total)}</td></tr>)}</tbody>
    </table>}
    {!!extras.length && <table className="w-full border-collapse">
      <thead><tr className="bg-black/80 text-left text-white"><th className="p-2">Acessório</th><th className="p-2 text-right">Qtd.</th><th className="p-2 text-right">Valor</th></tr></thead>
      <tbody>{extras.map((x, i) => <tr key={i} className="border-b border-black/15"><td className="p-2">{describeItem(x)}{x.note ? ` · ${x.note}` : ""}</td><td className="p-2 text-right">{itemQuantityLabel(x)} {x.unit}</td><td className="p-2 text-right whitespace-nowrap">{brl(x.total)}</td></tr>)}</tbody>
    </table>}
    <section className="flex justify-end"><div className="w-72 space-y-1 border border-black p-3">
      <p className="flex justify-between"><span>Total (retirada, −{Number(quote.discount_percent).toLocaleString("pt-BR")}%)</span><b>{brl(Number(quote.cost_total))}</b></p>
      <p className="flex justify-between"><span>Pix/dinheiro (−{Number(quote.pix_percent).toLocaleString("pt-BR")}%)</span><b>{brl(Number(quote.cost_total_pix))}</b></p>
    </div></section>
    <footer className="grid grid-cols-2 gap-10 pt-10 text-center"><div className="border-t border-black pt-1">Calheiro</div><div className="border-t border-black pt-1">Marquinhos Calhas (conferência)</div></footer>
  </article>;
}
