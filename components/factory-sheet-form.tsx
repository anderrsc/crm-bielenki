import { SubmitButton } from "@/components/submit-button";
import { saveFactorySheet } from "@/app/(crm)/factory-os-actions";
import { CONDUCTOR_OPTIONS, SCREWS, SUPPORTS, calhaLabels, parseHeadcaps, type FactoryState } from "@/lib/factory-os";

type Color = { id: string; name: string; ral: string | null };

/** Preenchimento da OS pelo escritório. */
export function FactorySheetForm({ state, colors, canEdit, back }: { state: FactoryState; colors: Color[]; canEdit: boolean; back: string }) {
  const s = state.sheet;
  const calhas = calhaLabels(state.items);
  const caps = parseHeadcaps(s.headcaps, calhas);
  // Joelho e curva de alumínio são a mesma peça: OS antigas com "Joelho" aparecem como "Curva".
  const conductors = s.conductors.map(c => ({ ...c, item: c.item.replace(/^Joelho de alumínio/, "Curva de alumínio") }));
  const standard = new Set(CONDUCTOR_OPTIONS);
  const other = conductors.find(c => !standard.has(c.item));
  const rows = [...CONDUCTOR_OPTIONS.map(item => conductors.find(c => c.item === item)), other];
  return <form action={saveFactorySheet} className="card space-y-4 p-5" key={s.updated_at ?? "nova"}>
    <h2 className="font-semibold">Preenchimento do escritório</h2>
    <input type="hidden" name="order_id" value={state.order.id} /><input type="hidden" name="_back" value={back} />
    <fieldset disabled={!canEdit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className="label">Entrega</span><select name="pickup" className="field w-full" defaultValue={s.pickup ? "sim" : "nao"}><option value="nao">Instalação</option><option value="sim">Retirada na empresa</option></select></label>
        {state.has_beiral && <label><span className="label">Suporte da calha de beiral</span><select name="support_type" className="field w-full" defaultValue={s.support_type ?? ""}><option value="">Escolha…</option>{SUPPORTS.map(v => <option key={v}>{v}</option>)}</select></label>}
        <label><span className="label">Parafusos</span><select name="screws" className="field w-full" defaultValue={s.screws ?? ""}><option value="">Escolha…</option>{SCREWS.map(v => <option key={v}>{v}</option>)}</select></label>
        <label><span className="label">Vai para pintura?</span><select name="needs_paint" className="field w-full" defaultValue={s.needs_paint === null ? "" : s.needs_paint ? "sim" : "nao"}><option value="">Automático (pela cor das peças)</option><option value="sim">Sim</option><option value="nao">Não</option></select></label>
        <label><span className="label">Cor da pintura</span><select name="paint_color_id" className="field w-full" defaultValue={s.paint_color_id ?? ""}><option value="">—</option>{colors.map(c => <option key={c.id} value={c.id}>{c.name}{c.ral ? ` · RAL ${c.ral}` : ""}</option>)}</select></label>
        <label><span className="label">Observação da cor / outro RAL</span><input name="paint_notes" className="field w-full" maxLength={300} defaultValue={s.paint_notes ?? ""} /></label>
        <label><span className="label">Chaminé</span><input name="chimney" className="field w-full" maxLength={300} defaultValue={s.chimney ?? ""} /></label>
      </div>
      {(calhas.length > 0 || caps.general) && <fieldset className="space-y-2 rounded-xl border border-sand p-3"><legend className="px-1 font-semibold">Cabeceiras</legend>
        <p className="text-xs text-ink/60">Como é a cabeceira de cada calha. Rufos, pingadeiras e outras peças não levam cabeceira.</p>
        {calhas.map((label, i) => <div key={label}><input type="hidden" name={`headcap_label_${i}`} value={label} />
          <label className="block"><span className="label">{label}</span>
            <input name={`headcap_${i}`} className="field w-full" maxLength={120} defaultValue={caps.byLabel[label] ?? ""} placeholder="Ex.: 2 direitas, 2 esquerdas" /></label></div>)}
        <label className="block"><span className="label">{calhas.length ? "Outra observação de cabeceira" : "Cabeceiras"}</span><input name="headcaps" className="field w-full" maxLength={300} defaultValue={caps.general} /></label>
      </fieldset>}
      {state.has_platibanda && <label className="flex items-start gap-2 rounded-xl border border-sand p-3"><input type="checkbox" name="split_phases" className="mt-1" defaultChecked={s.split_phases} /><span><b>Dividir em fases</b><span className="block text-sm text-ink/60">Fase 1: calhas. Fase 2: rufos e demais peças, com corte autorizado depois. Mesmo QR.</span></span></label>}
      <details open={s.conductors.length > 0}><summary className="cursor-pointer font-semibold">Condutores</summary>
        <p className="mt-1 text-xs text-ink/60">Preencha a quantidade só do que vai no pedido.</p>
        <div className="mt-2 space-y-2">{rows.map((c, i) => <div key={i} className="grid grid-cols-[1fr_6rem_1fr] items-center gap-2">
          {i < CONDUCTOR_OPTIONS.length ? <span className="text-sm">{CONDUCTOR_OPTIONS[i]}</span> : <input name="cond_other" className="field p-2 text-sm" maxLength={60} placeholder="Outro (escreva)" defaultValue={other?.item ?? ""} aria-label="Outro condutor" />}
          <input name={`cond_qty_${i}`} className="field p-2 text-sm" maxLength={20} placeholder="Qtd." defaultValue={c?.qty ?? ""} aria-label="Quantidade" />
          <input name={`cond_note_${i}`} className="field p-2 text-sm" maxLength={80} placeholder="Medida / observação" defaultValue={c?.note ?? ""} aria-label="Observação" />
        </div>)}</div>
      </details>
      <label className="block"><span className="label">Algo diferente neste pedido (aparece para a fábrica; não escreva valores)</span><textarea name="special_notes" className="field min-h-20 w-full" maxLength={1000} defaultValue={s.special_notes ?? ""} /></label>
      {canEdit && <SubmitButton className="button">Salvar OS</SubmitButton>}
    </fieldset>
  </form>;
}
