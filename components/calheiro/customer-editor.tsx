"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveCustomerVersion } from "@/app/(calheiro)/calheiro/actions";
import { brl, customerTotal, type CustomerLine, type CustomerVersion } from "@/lib/calheiro/pricing";
import { SubmitButton } from "@/components/submit-button";

type Row = CustomerLine & { _k: number };
let counter = 0;
const key = () => ++counter;
const num = (v: string) => Number(v.replace(/\./g, "").replace(",", ".")) || 0;
const money = (n: number) => n ? n.toFixed(2).replace(".", ",") : "";

export function CustomerEditor({ id, initial, customerName, customerPhone, customerAddress, cost }: { id: string; initial: CustomerVersion; customerName?: string | null; customerPhone?: string | null; customerAddress?: string | null; cost: number }) {
  const [lines, setLines] = useState<Row[]>(() => initial.lines.map(l => ({ ...l, _k: key() })));
  const [labor, setLabor] = useState(initial.labor ?? 0);
  const [payment, setPayment] = useState(initial.payment_terms ?? "");
  const [validity, setValidity] = useState(initial.validity_days ?? 7);
  const [notes, setNotes] = useState(initial.notes ?? "");
  const update = (i: number, patch: Partial<CustomerLine>) => setLines(l => l.map((x, j) => j === i ? { ...x, ...patch } : x));
  const data: CustomerVersion = { lines: lines.map(({ _k, ...l }) => l), labor, payment_terms: payment, validity_days: validity, notes };
  const total = customerTotal(data);
  const profit = total - cost;

  return <form action={saveCustomerVersion} className="space-y-4">
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="customer" value={JSON.stringify(data)} />
    <section className="card grid gap-3 p-4 sm:grid-cols-3">
      <label className="text-sm">Cliente<input name="customer_name" defaultValue={customerName ?? ""} maxLength={160} className="field mt-1 w-full" /></label>
      <label className="text-sm">Telefone<input name="customer_phone" defaultValue={customerPhone ?? ""} maxLength={40} inputMode="tel" className="field mt-1 w-full" /></label>
      <label className="text-sm">Endereço da obra<input name="customer_address" defaultValue={customerAddress ?? ""} maxLength={300} className="field mt-1 w-full" /></label>
    </section>
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold">Itens que o cliente vê</h2>
      {lines.map((l, i) => <div key={l._k} className="grid gap-2 border-b border-black/5 pb-3 sm:grid-cols-[2fr_1fr_80px_80px_110px_auto]">
        <input aria-label="Nome do item" className="field" value={l.name} maxLength={160} onChange={e => update(i, { name: e.target.value })} />
        <input aria-label="Detalhe" placeholder="Detalhe (opcional)" className="field" value={l.description ?? ""} maxLength={300} onChange={e => update(i, { description: e.target.value })} />
        <input aria-label="Quantidade" className="field" inputMode="decimal" defaultValue={String(l.quantity).replace(".", ",")} onChange={e => update(i, { quantity: num(e.target.value) })} />
        <input aria-label="Unidade" className="field" value={l.unit} maxLength={20} onChange={e => update(i, { unit: e.target.value })} />
        <input aria-label="Valor unitário" className="field" inputMode="decimal" placeholder="R$" defaultValue={money(l.unit_price)} onChange={e => update(i, { unit_price: num(e.target.value) })} />
        <button type="button" className="button-ghost" onClick={() => setLines(x => x.filter((_, j) => j !== i))} aria-label="Remover linha"><Trash2 className="h-4 w-4" /></button>
      </div>)}
      <button type="button" className="button-ghost" onClick={() => setLines(x => [...x, { _k: key(), name: "", quantity: 1, unit: "un", unit_price: 0 }])}><Plus className="h-4 w-4" />Adicionar linha</button>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Mão de obra (R$)<input className="field mt-1 w-full" inputMode="decimal" defaultValue={money(labor)} onChange={e => setLabor(num(e.target.value))} /></label>
        <label className="text-sm">Validade (dias)<input className="field mt-1 w-full" inputMode="numeric" value={validity} onChange={e => setValidity(Math.max(1, Math.round(num(e.target.value)) || 1))} /></label>
        <label className="text-sm sm:col-span-2">Condição de pagamento<textarea className="field mt-1 w-full" rows={2} maxLength={600} value={payment} placeholder="Ex.: 50% de entrada e 50% na entrega. Pix ou cartão em até 3x." onChange={e => setPayment(e.target.value)} /></label>
        <label className="text-sm sm:col-span-2">Observações<textarea className="field mt-1 w-full" rows={3} maxLength={1500} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      </div>
    </section>
    <section className="card sticky bottom-2 flex flex-wrap items-center justify-between gap-3 p-4 shadow-lg">
      <div className="text-sm"><div>Total para o cliente: <b className="text-lg">{brl(total)}</b></div>
        <div className={profit >= 0 ? "text-emerald-700" : "text-red-700"}>Sobra para você (menos peças): <b>{brl(profit)}</b></div></div>
      <div className="flex gap-2"><SubmitButton className="button-ghost">Salvar</SubmitButton>
        <button type="submit" name="next" value="pdf" className="button">Salvar e ver PDF</button></div>
    </section>
  </form>;
}
