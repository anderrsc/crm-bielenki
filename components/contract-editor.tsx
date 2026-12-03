"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveContractDraft } from "@/app/(crm)/contract-actions";
import { SubmitButton } from "@/components/submit-button";
import { confirmAction } from "@/components/ui-feedback/confirm";
import { parseBRNumber } from "@/lib/br-number";
import { PAY_METHODS, money, paymentTotals, renderContract, summaryOf, type Block, type ContractData, type ContractItem, type PayPart } from "@/lib/contracts";

const show = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Valor digitado no padrão brasileiro; o número só muda quando o texto é um número. */
function Amount({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return <label className="block"><span className="label">{label}</span>
    <input className="field" inputMode="decimal" value={typed ?? show(value)} onFocus={(e) => e.target.select()}
      onChange={(e) => { setTyped(e.target.value); const n = parseBRNumber(e.target.value); onChange(n === null || n < 0 ? 0 : n); }} onBlur={() => setTyped(null)} /></label>;
}

function Text({ label, value, onChange, className, type }: { label: string; value: string; onChange: (v: string) => void; className?: string; type?: string }) {
  return <label className={`block ${className ?? ""}`}><span className="label">{label}</span><input type={type} className="field" value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
function Area({ label, value, onChange, rows = 3 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) {
  return <label className="block"><span className="label">{label}</span><textarea className="field" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
function Section({ title, hint, open, children }: { title: string; hint?: string; open?: boolean; children: React.ReactNode }) {
  return <details className="card p-5" open={open}><summary className="cursor-pointer font-semibold">{title}{hint ? <span className="ml-2 text-xs font-normal text-ink/55">{hint}</span> : null}</summary><div className="mt-4 space-y-4">{children}</div></details>;
}

function Parts({ title, parts, onChange, due }: { title: string; parts: PayPart[]; onChange: (p: PayPart[]) => void; due: string }) {
  const set = (i: number, patch: Partial<PayPart>) => onChange(parts.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  return <fieldset className="space-y-3"><legend className="mb-2 text-sm font-semibold">{title}</legend>
    {parts.map((p, i) => <div key={i} className="grid items-end gap-3 sm:grid-cols-3 xl:grid-cols-[140px_170px_170px_1fr_auto]">
      <Amount label="Valor" value={p.amount} onChange={(amount) => set(i, { amount })} />
      <label className="block"><span className="label">Forma</span><select className="field" value={p.method} onChange={(e) => set(i, { method: e.target.value })}>{PAY_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
      <Text label="Vencimento previsto" type="date" value={p.due ?? ""} onChange={(v) => set(i, { due: v || null })} />
      <Text label="Observação (sai no contrato)" value={p.note} onChange={(note) => set(i, { note })} className="sm:col-span-2 xl:col-span-1" />
      <button type="button" className="button-ghost justify-self-start p-2.5 text-red-700"aria-label={`Remover parte ${i + 1} de ${title}`} onClick={() => onChange(parts.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" /></button>
    </div>)}
    <button type="button" className="button-ghost border-dashed" onClick={() => onChange([...parts, { amount: 0, method: "pix", due: due || null, note: "" }])}><Plus className="h-4 w-4" />Dividir {title.toLowerCase()}</button>
  </fieldset>;
}

export function ContractEditor({ orderId, initial, saleItems, saleTotal, templateBlocks, saveLabel = "Salvar rascunho" }: {
  orderId: string; initial: ContractData; saleItems: ContractItem[]; saleTotal: number; templateBlocks: Block[] | null; saveLabel?: string;
}) {
  const [data, setData] = useState(initial);
  const set = (patch: Partial<ContractData>) => setData((d) => ({ ...d, ...patch }));
  const client = (patch: Partial<ContractData["client"]>) => set({ client: { ...data.client, ...patch } });
  const work = (patch: Partial<ContractData["work"]>) => set({ work: { ...data.work, ...patch } });
  const item = (i: number, patch: Partial<ContractItem>) => set({ items: data.items.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const block = (i: number, patch: Partial<Block>) => set({ blocks: data.blocks.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const replace = (message: string, patch: Partial<ContractData>) => { void confirmAction({ message, confirmLabel: "Substituir" }).then((ok) => { if (ok) set(patch); }); };

  const totals = paymentTotals(data), summary = summaryOf(data.items), rendered = renderContract(data);
  const warnings = [...rendered.warnings, ...(Math.round(saleTotal * 100) !== Math.round(data.total * 100) ? [`O valor do contrato (${money(data.total)}) é diferente do valor da venda (${money(saleTotal)}). Ajuste um dos dois antes de lançar as parcelas.`] : [])];
  const measure = (v: string) => { const n = parseBRNumber(v); return n && n > 0 ? n : null; };
  let parent = true;

  return <form action={saveContractDraft} className="space-y-4" data-warn-unsaved>
    <input type="hidden" name="order_id" value={orderId} /><input type="hidden" name="payload" value={JSON.stringify(data)} />

    <Section title="Dados do contrato" open>
      <div className="grid gap-4 sm:grid-cols-4">
        <Text label="Número do orçamento" value={data.number} onChange={(number) => set({ number })} />
        <Text label="Data" type="date" value={data.date} onChange={(date) => set({ date })} />
        <Text label="Cidade da assinatura" value={data.city} onChange={(city) => set({ city })} />
        <label className="block"><span className="label">Prazo (dias corridos)</span><input type="number" min={0} max={3650} className="field" value={data.term_days} onChange={(e) => set({ term_days: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></label>
      </div>
    </Section>

    <Section title="Contratante e obra" open>
      <div className="grid gap-4 sm:grid-cols-2">
        <Text label="Nome ou razão social" value={data.client.name} onChange={(name) => client({ name })} />
        <Text label="CPF ou CNPJ" value={data.client.doc} onChange={(doc) => client({ doc })} />
        <Text label="Endereço" value={data.client.address} onChange={(address) => client({ address })} />
        <Text label="Cidade/UF" value={data.client.city} onChange={(city) => client({ city })} />
        <Text label="CEP" value={data.client.cep} onChange={(cep) => client({ cep })} />
        <Text label="Telefone" value={data.client.phone} onChange={(phone) => client({ phone })} />
        <Text label="Representante legal (se for empresa)" value={data.client.representative} onChange={(representative) => client({ representative })} className="sm:col-span-2" />
        <Text label="Endereço da obra" value={data.work.address} onChange={(address) => work({ address })} className="sm:col-span-2" />
        <Text label="CNO (opcional)" value={data.work.cno} onChange={(cno) => work({ cno })} />
        <Text label="Cadastro imobiliário (opcional)" value={data.work.registry} onChange={(registry) => work({ registry })} />
        <Text label="Acompanhamento técnico (opcional)" value={data.work.responsibles} onChange={(responsibles) => work({ responsibles })} className="sm:col-span-2" />
      </div>
    </Section>

    <Section title="Itens" hint={`${summary.items} itens · ${summary.units} unidades · ${show(summary.area)} m²`}>
      {data.items.map((x, i) => <div key={i} className="rounded-xl border p-4">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_90px_110px_110px_auto]">
          <Text label={`Item ${i + 1}`} value={x.title} onChange={(title) => item(i, { title })} />
          <label className="block"><span className="label">Qtd.</span><input type="number" min={0.01} step="any" className="field" value={x.quantity} onChange={(e) => item(i, { quantity: Number(e.target.value) || 0 })} /></label>
          <label className="block"><span className="label">Largura (mm)</span><input className="field" inputMode="numeric" defaultValue={x.width ?? ""} onChange={(e) => item(i, { width: measure(e.target.value) })} /></label>
          <label className="block"><span className="label">Altura (mm)</span><input className="field" inputMode="numeric" defaultValue={x.height ?? ""} onChange={(e) => item(i, { height: measure(e.target.value) })} /></label>
          <button type="button" className="button-ghost p-2.5 text-red-700" aria-label={`Remover item ${i + 1}`} onClick={() => set({ items: data.items.filter((_, n) => n !== i) })}><Trash2 className="h-4 w-4" /></button>
        </div>
        <div className="mt-3"><Area label="Especificações (uma por linha)" value={x.details} onChange={(details) => item(i, { details })} rows={Math.min(8, Math.max(3, x.details.split("\n").length))} /></div>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button-ghost border-dashed" onClick={() => set({ items: [...data.items, { title: "", quantity: 1, width: null, height: null, details: "" }] })}><Plus className="h-4 w-4" />Adicionar item</button>
        <button type="button" className="button-ghost" onClick={() => replace("Substituir os itens do contrato pelos itens da venda? O que foi ajustado aqui se perde.", { items: saleItems })}>Refazer pelos itens da venda</button>
      </div>
    </Section>

    <Section title="Valor e pagamento" hint={money(data.total)} open>
      <div className="grid gap-4 sm:grid-cols-3">
        <Amount label="Valor do orçamento" value={data.quote_total} onChange={(quote_total) => set({ quote_total, total: Math.max(0, Math.round((quote_total - data.discount) * 100) / 100) })} />
        <Amount label="Desconto" value={data.discount} onChange={(discount) => set({ discount, total: Math.max(0, Math.round((data.quote_total - discount) * 100) / 100) })} />
        <p className="self-end pb-2.5 text-sm">Valor do contrato: <b>{money(data.total)}</b></p>
      </div>
      <Parts title="Entrada" parts={data.entry} onChange={(entry) => set({ entry })} due={data.date} />
      <Parts title="Saldo" parts={data.balance} onChange={(balance) => set({ balance })} due="" />
      <p className={`text-sm ${totals.difference ? "font-semibold text-red-700" : "text-ink/55"}`}>Entrada {money(totals.entry)} + saldo {money(totals.balance)}{totals.difference ? ` · ${totals.difference > 0 ? "faltam" : "sobram"} ${money(Math.abs(totals.difference))}` : " · fecha com o valor do contrato"}</p>
    </Section>

    <Section title="Cláusulas" hint={`${data.blocks.filter((b) => b.on).length} de ${data.blocks.length} ligadas`}>
      {!data.blocks.length && <p className="text-sm text-ink/55">Nenhuma cláusula. Cadastre o modelo e use o botão abaixo.</p>}
      <ul className="space-y-2">{data.blocks.map((b, i) => {
        if (b.level === 1) parent = b.on;
        const hidden = b.level === 2 && !parent;
        return <li key={i} className={`rounded-xl border p-3 ${b.level === 2 ? "ml-6" : ""} ${!b.on || hidden ? "opacity-55" : ""}`}>
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={b.on} onChange={(e) => block(i, { on: e.target.checked })} />
            <span className={b.level === 1 ? "font-semibold" : ""}>{b.title || b.body.slice(0, 90) || "Cláusula sem título"}</span>
            {b.optional && <span className="rounded-full bg-sand px-2 py-0.5 text-xs">opcional</span>}</label>
          <details className="mt-1"><summary className="cursor-pointer text-xs text-ink/55">Editar texto</summary><div className="mt-2 space-y-2">
            <Text label="Título" value={b.title} onChange={(title) => block(i, { title })} />
            <Area label="Texto" value={b.body} onChange={(body) => block(i, { body })} rows={6} />
          </div></details>
        </li>;
      })}</ul>
      {templateBlocks && <button type="button" className="button-ghost" onClick={() => replace("Substituir as cláusulas deste contrato pelas do modelo? Os ajustes feitos aqui se perdem.", { blocks: templateBlocks.map((b) => ({ ...b })) })}>Trazer as cláusulas do modelo</button>}
      <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={data.witnesses} onChange={(e) => set({ witnesses: e.target.checked })} />Linhas para duas testemunhas</label>
    </Section>

    <Section title="Ler o texto do contrato">
      <div className="max-h-[32rem] space-y-1.5 overflow-y-auto rounded-xl border bg-cream p-4 text-sm">{rendered.parts.map((p, i) =>
        p.type === "h1" ? <h3 key={i} className="pt-3 font-semibold">{p.text}</h3> : p.type === "h2" ? <h4 key={i} className="pt-1 font-semibold">{p.text}</h4>
          : p.type === "li" ? <p key={i} className="pl-4">• {p.text}</p> : <p key={i}>{p.text}</p>)}</div>
    </Section>

    {warnings.length > 0 && <ul role="alert" className="space-y-1 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
    <div className="sticky bottom-2 z-10"><SubmitButton className="button w-full shadow-soft">{saveLabel}</SubmitButton></div>
  </form>;
}
