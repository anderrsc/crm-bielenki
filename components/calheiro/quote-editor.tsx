"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { previewCalheiroPrices, saveCalheiroQuote } from "@/app/(calheiro)/calheiro/actions";
import { CALHEIRO_COLORS, CALHEIRO_CUTS, CALHEIRO_THICKNESSES, brl, type CalheiroItem, type CalheiroItemInput } from "@/lib/calheiro/pricing";
import { SubmitButton } from "@/components/submit-button";

type Initial = { id?: string; title?: string | null; customer_name?: string | null; customer_phone?: string | null; customer_address?: string | null; items?: CalheiroItemInput[] };
type Priced = { items: CalheiroItem[]; total: number; totalPix: number };

type Row = CalheiroItemInput & { _k: number };
let counter = 0;
const key = () => ++counter;
const newPiece = (product: string): Row => ({ _k: key(), kind: "peca", product, thickness: "0.5mm", cut: "300 mm", color: "Aluminio Natural", meters: 1, quantity: 1 });
const newExtra = (product: string): Row => ({ _k: key(), kind: "acessorio", product, quantity: 1 });
const QUICK = [/pu/i, /silicone/i, /cano/i, /parafuso/i, /rebite/i, /sa[ií]da/i, /suporte/i];

export function CalheiroQuoteEditor({ options, discount, pix, initial = {} }: { options: { pieces: string[]; extras: string[] }; discount: number; pix: number; initial?: Initial }) {
  const [items, setItems] = useState<Row[]>(() => (initial.items ?? []).map(it => ({ ...it, _k: key() })));
  const [priced, setPriced] = useState<Priced | null>(null);
  const [pending, start] = useTransition();
  const seq = useRef(0);
  const quick = useMemo(() => QUICK.map(re => options.extras.find(e => re.test(e))).filter((e): e is string => !!e), [options.extras]);

  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(() => start(async () => {
      const r = await previewCalheiroPrices(items);
      if (n === seq.current) setPriced(r);
    }), 350);
    return () => clearTimeout(t);
  }, [items]);

  const update = (i: number, patch: Partial<CalheiroItemInput>) => setItems(list => list.map((it, j) => j === i ? { ...it, ...patch } as Row : it));
  const remove = (i: number) => setItems(list => list.filter((_, j) => j !== i));
  const num = (v: string) => Number(v.replace(",", ".")) || 0;
  // A prévia só bate com a lista quando os itens válidos estão na mesma ordem.
  const pricedFor = (i: number) => {
    const valid = items.map((it, j) => ({ it, j })).filter(({ it }) => it.product && it.quantity > 0 && (it.kind === "acessorio" || it.meters > 0));
    const k = valid.findIndex(v => v.j === i);
    return k >= 0 ? priced?.items[k] : undefined;
  };

  return <form action={saveCalheiroQuote} className="space-y-4">
    {initial.id && <input type="hidden" name="id" value={initial.id} />}
    <input type="hidden" name="items" value={JSON.stringify(items.map(({ _k, ...it }) => it))} />
    <section className="card grid gap-3 p-4 sm:grid-cols-2">
      <label className="text-sm">Nome do orçamento<input name="title" defaultValue={initial.title ?? ""} maxLength={160} placeholder="Ex.: Calhas casa do João" className="field mt-1 w-full" /></label>
      <label className="text-sm">Cliente<input name="customer_name" defaultValue={initial.customer_name ?? ""} maxLength={160} className="field mt-1 w-full" /></label>
      <label className="text-sm">Telefone do cliente<input name="customer_phone" defaultValue={initial.customer_phone ?? ""} inputMode="tel" maxLength={40} className="field mt-1 w-full" /></label>
      <label className="text-sm">Endereço da obra<input name="customer_address" defaultValue={initial.customer_address ?? ""} maxLength={300} className="field mt-1 w-full" /></label>
    </section>

    <section className="space-y-3">
      {items.map((it, i) => {
        const p = pricedFor(i);
        return <div key={it._k} className="card space-y-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-black/50">{it.kind === "peca" ? "Peça" : "Acessório"} {i + 1}</span>
            <button type="button" className="button-ghost" onClick={() => remove(i)} aria-label="Remover item"><Trash2 className="h-4 w-4" /></button>
          </div>
          {it.kind === "peca" ? <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-sm sm:col-span-3">Peça<select className="field mt-1 w-full" value={it.product} onChange={e => update(i, { product: e.target.value })}>{options.pieces.map(o => <option key={o}>{o}</option>)}</select></label>
            <label className="text-sm">Espessura<select className="field mt-1 w-full" value={it.thickness} onChange={e => update(i, { thickness: e.target.value })}>{CALHEIRO_THICKNESSES.map(o => <option key={o}>{o}</option>)}</select></label>
            <label className="text-sm">Corte (largura)<select className="field mt-1 w-full" value={it.cut} onChange={e => update(i, { cut: e.target.value })}>{CALHEIRO_CUTS.map(o => <option key={o} value={`${o} mm`}>{o} mm</option>)}</select></label>
            <label className="text-sm">Cor<select className="field mt-1 w-full" value={it.color} onChange={e => update(i, { color: e.target.value })}>{CALHEIRO_COLORS.map(o => <option key={o} value={o}>{o.replace("Aluminio", "Alumínio")}</option>)}</select></label>
            <label className="text-sm">Metros<input className="field mt-1 w-full" inputMode="decimal" defaultValue={String(it.meters).replace(".", ",")} onChange={e => update(i, { meters: num(e.target.value) })} /></label>
            <label className="text-sm">Quantidade<input className="field mt-1 w-full" inputMode="numeric" defaultValue={String(it.quantity)} onChange={e => update(i, { quantity: num(e.target.value) })} /></label>
            <label className="text-sm">Observação<input className="field mt-1 w-full" maxLength={200} defaultValue={it.note ?? ""} onChange={e => update(i, { note: e.target.value })} /></label>
          </div> : <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-sm sm:col-span-2">Acessório<select className="field mt-1 w-full" value={it.product} onChange={e => update(i, { product: e.target.value })}>{options.extras.map(o => <option key={o}>{o}</option>)}</select></label>
            <label className="text-sm">Quantidade<input className="field mt-1 w-full" inputMode="decimal" defaultValue={String(it.quantity).replace(".", ",")} onChange={e => update(i, { quantity: num(e.target.value) })} /></label>
          </div>}
          <p className="text-sm">{p ? p.missing_price ? <span className="text-amber-700">Sem preço na tabela para essa combinação. Fale com a empresa.</span>
            : <>Preço: <b>{brl(p.unit_price)}</b> por {p.unit === "metro" ? "metro" : p.unit} · Total <b>{brl(p.total)}</b></> : <span className="text-black/40">Calculando…</span>}</p>
        </div>;
      })}
    </section>

    <section className="card space-y-2 p-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button" onClick={() => setItems(l => [...l, newPiece(options.pieces[0])])}><Plus className="h-4 w-4" />Peça (calha, rufo, pingadeira)</button>
        <button type="button" className="button-ghost" onClick={() => setItems(l => [...l, newExtra(options.extras[0])])}><Plus className="h-4 w-4" />Acessório</button>
      </div>
      {!!quick.length && <div className="flex flex-wrap gap-2 text-sm">{quick.map(q => <button type="button" key={q} className="button-ghost" onClick={() => setItems(l => [...l, newExtra(q)])}>+ {q}</button>)}</div>}
    </section>

    <section className="card sticky bottom-2 flex flex-wrap items-center justify-between gap-3 p-4 shadow-lg">
      <div className="text-sm">
        <div>Você paga (retirada, −{discount.toLocaleString("pt-BR")}%): <b className="text-lg">{brl(priced?.total ?? 0)}</b></div>
        <div className="text-black/60">No Pix ou dinheiro (−{pix.toLocaleString("pt-BR")}%): <b>{brl(priced?.totalPix ?? 0)}</b>{pending && " · atualizando…"}</div>
      </div>
      <SubmitButton className="button" disabled={!items.length}>Salvar orçamento</SubmitButton>
    </section>
  </form>;
}
