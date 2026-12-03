"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { saveContractTemplate } from "@/app/(crm)/contract-actions";
import { SubmitButton } from "@/components/submit-button";
import { confirmAction } from "@/components/ui-feedback/confirm";
import { PLACEHOLDERS, parseTemplate, templateText, type Block, type ContractTemplate } from "@/lib/contracts";

export function ContractTemplateEditor({ initial }: { initial: ContractTemplate }) {
  const [data, setData] = useState(initial);
  const [pasted, setPasted] = useState("");
  const [note, setNote] = useState("");
  const [version, setVersion] = useState(0);
  const set = (patch: Partial<ContractTemplate>) => setData((d) => ({ ...d, ...patch }));
  const block = (i: number, patch: Partial<Block>) => set({ blocks: data.blocks.map((b, n) => (n === i ? { ...b, ...patch } : b)) });
  const move = (i: number, by: number) => { const list = [...data.blocks], [b] = list.splice(i, 1); list.splice(i + by, 0, b); set({ blocks: list }); setVersion((v) => v + 1); };
  const field = "field", label = "label";

  async function readText() {
    const parsed = parseTemplate(pasted);
    if (!parsed.blocks.length) { setNote("Não achei cláusulas. Cada uma começa numa linha como \"1. OBJETO DO CONTRATO\"."); return; }
    if (data.blocks.length && !(await confirmAction({ message: "Substituir as cláusulas atuais pelo texto colado?", confirmLabel: "Substituir" }))) return;
    set({ blocks: parsed.blocks, intro: parsed.intro || data.intro }); setPasted(""); setVersion((v) => v + 1);
    setNote(`${parsed.blocks.length} cláusulas lidas. Confira e salve.`);
  }

  return <form action={saveContractTemplate} className="space-y-4" data-warn-unsaved>
    <input type="hidden" name="payload" value={JSON.stringify(data)} />

    <div className="card space-y-4 p-5">
      <label className="block"><span className={label}>Título do contrato</span><input className={field} value={data.title} onChange={(e) => set({ title: e.target.value })} /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className={label}>Dados da contratada (uma informação por linha)</span><textarea className={field} rows={6} value={data.contractor} onChange={(e) => set({ contractor: e.target.value })} /></label>
        <label className="block"><span className={label}>Quem assina pela empresa</span><input className={field} value={data.signer} onChange={(e) => set({ signer: e.target.value })} /></label>
      </div>
      <label className="block"><span className={label}>Abertura (antes da primeira cláusula)</span><textarea className={field} rows={3} value={data.intro} onChange={(e) => set({ intro: e.target.value })} /></label>
    </div>

    <details className="card p-5" open={!data.blocks.length}>
      <summary className="cursor-pointer font-semibold">Colar o texto do Word</summary>
      <p className="mt-3 text-sm text-ink/55">Cláusula começa em linha como <b>1. OBJETO DO CONTRATO</b>; subcláusula como <b>1.1 ESPECIFICAÇÕES</b> ou só <b>6.1</b>. No fim do título, <b>[opcional]</b> permite desligar no contrato, <b>[desligada]</b> é a opcional que já vem desligada e <b>[#chave]</b> permite citar o número com <b>{"{ref:chave}"}</b>.</p>
      <textarea className={`${field} mt-3 font-mono`} rows={10} aria-label="Texto colado" value={pasted} onChange={(e) => setPasted(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="button" disabled={!pasted.trim()} onClick={() => void readText()}>Ler o texto</button>
        {data.blocks.length > 0 && <button type="button" className="button-ghost" onClick={() => setPasted(templateText(data.intro, data.blocks))}>Mostrar o modelo atual como texto</button>}
      </div>
      {note && <p role="status" className="mt-3 text-sm">{note}</p>}
    </details>

    <details className="card p-5">
      <summary className="cursor-pointer font-semibold">Marcadores que o sistema preenche</summary>
      <ul className="mt-3 space-y-1 text-sm">{PLACEHOLDERS.map((p) => <li key={p.token}><code className="font-semibold">{p.token}</code> — {p.means}</li>)}</ul>
    </details>

    <ul className="space-y-2">{data.blocks.map((b, i) => <li key={`${version}-${i}`} className={`card p-4 ${b.level === 2 ? "ml-6" : ""}`}>
      <details><summary className="cursor-pointer text-sm"><span className={b.level === 1 ? "font-semibold" : ""}>{b.title || b.body.slice(0, 90) || "Cláusula sem título"}</span>{b.optional && <span className="ml-2 rounded-full bg-sand px-2 py-0.5 text-xs">opcional</span>}</summary>
        <div className="mt-3 space-y-3">
          <label className="block"><span className={label}>Título</span><input className={field} value={b.title} onChange={(e) => block(i, { title: e.target.value })} /></label>
          <label className="block"><span className={label}>Texto (linha começando com - vira tópico)</span><textarea className={field} rows={8} value={b.body} onChange={(e) => block(i, { body: e.target.value })} /></label>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={b.level === 2} onChange={(e) => block(i, { level: e.target.checked ? 2 : 1 })} />Subcláusula</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={b.optional} onChange={(e) => block(i, { optional: e.target.checked, on: true })} />Opcional</label>
            {b.optional && <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={b.on} onChange={(e) => block(i, { on: e.target.checked })} />Já vem ligada</label>}
            <label className="flex items-center gap-2">Chave<input className={`${field} w-40`} value={b.key} onChange={(e) => block(i, { key: e.target.value.replace(/[^\w-]/g, "") })} /></label>
            <span className="ml-auto flex gap-2">
              <button type="button" className="button-ghost p-2" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></button>
              <button type="button" className="button-ghost p-2" aria-label="Descer" disabled={i === data.blocks.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></button>
              <button type="button" className="button-ghost p-2 text-red-700" aria-label="Remover cláusula" onClick={() => { void confirmAction({ message: "Remover esta cláusula do modelo?", confirmLabel: "Remover" }).then((ok) => { if (ok) { set({ blocks: data.blocks.filter((_, n) => n !== i) }); setVersion((v) => v + 1); } }); }}><Trash2 className="h-4 w-4" /></button>
            </span>
          </div>
        </div>
      </details>
    </li>)}</ul>
    <button type="button" className="button-ghost w-full border-dashed" onClick={() => set({ blocks: [...data.blocks, { key: `clausula-${data.blocks.length + 1}`, level: 1, title: "NOVA CLÁUSULA", body: "", optional: false, on: true }] })}><Plus className="h-4 w-4" />Adicionar cláusula</button>
    <div className="sticky bottom-2 z-10"><SubmitButton className="button w-full shadow-soft">Salvar modelo</SubmitButton></div>
  </form>;
}
