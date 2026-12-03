"use client";
// As 13 etapas da obra: marcar, pular, aguardar, reabrir, uma ou várias de uma vez.
import { useState } from "react";
import { Check, Circle, Clock3, Loader2, Minus, PauseCircle } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { setWorkStages } from "@/app/(crm)/work-trail-actions";
import { shortDate, todayISO } from "@/lib/utils";
import { AUTO_SOURCE, WAITING_LABEL, openBefore, type StageChange, type WorkStage } from "@/lib/work-trail";

type Props = { orderId: string; back: string; stages: WorkStage[]; canUpdate: boolean };
type Earlier = "pendente" | "concluir" | "pular";

export function stageSummary(s: WorkStage) {
  if (s.status === "concluido") {
    if (s.skipped) return "Não se aplica";
    const when = s.completed_at ? ` em ${shortDate(s.completed_at)}` : "";
    return s.state_source === "auto" ? `Feita${when} ${AUTO_SOURCE[s.stage_key] ?? "automaticamente"}` : `Feita${when}${s.completed_by_name ? ` por ${s.completed_by_name}` : ""}`;
  }
  if (s.status === "bloqueado") return [`Aguardando ${WAITING_LABEL[s.waiting_reason ?? ""] ?? "liberação"}`, s.waiting_until ? `previsão ${shortDate(s.waiting_until)}` : null, s.waiting_note].filter(Boolean).join(" · ");
  if (s.status === "em_andamento") return s.state_source === "auto" ? `Em andamento ${AUTO_SOURCE[s.stage_key] ?? ""}`.trim() : "Em andamento";
  return "Pendente";
}

function StageIcon({ stage }: { stage: WorkStage }) {
  const done = stage.status === "concluido";
  const tone = done ? (stage.skipped ? "bg-sand text-ink/60" : "bg-emerald-600 text-white") : stage.status === "bloqueado" ? "bg-amber-100 text-amber-800"
    : stage.status === "em_andamento" ? "bg-brand-strong text-white" : "border bg-surface text-ink/25";
  const Icon = done ? (stage.skipped ? Minus : Check) : stage.status === "bloqueado" ? PauseCircle : stage.status === "em_andamento" ? Loader2 : Circle;
  return <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${tone}`}><Icon className="h-4 w-4" /></span>;
}

export function WorkTrail({ orderId, back, stages, canUpdate }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [ahead, setAhead] = useState<{ stage: WorkStage; action: "concluir" | "pular"; choices: Record<string, Earlier> } | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const hidden = (changes?: StageChange[]) => <><input type="hidden" name="order_id" value={orderId} /><input type="hidden" name="_back" value={back} />
    {changes && <input type="hidden" name="changes" value={JSON.stringify(changes)} />}</>;
  const one = (stage: WorkStage, action: StageChange["action"], label: string, className = "button-ghost") =>
    <form action={setWorkStages}>{hidden([{ stage: stage.stage_key, action }])}<SubmitButton className={className}>{label}</SubmitButton></form>;
  const mark = (stage: WorkStage, action: "concluir" | "pular", label: string, className = "button-ghost") => {
    const earlier = openBefore(stages, stage.stage_key);
    if (!earlier.length) return one(stage, action, label, className);
    return <button type="button" className={className} onClick={() => setAhead({ stage, action, choices: Object.fromEntries(earlier.map((s) => [s.stage_key, "pendente" as Earlier])) })}>{label}</button>;
  };
  const bulk = (action: StageChange["action"]) => selected.map((stage) => ({ stage, action }));
  const aheadChanges: StageChange[] = ahead ? [
    ...Object.entries(ahead.choices).filter(([, v]) => v !== "pendente").map(([stage, v]) => ({ stage, action: v as "concluir" | "pular" })),
    { stage: ahead.stage.stage_key, action: ahead.action },
  ] : [];
  const setAll = (value: Earlier) => setAhead((a) => a && { ...a, choices: Object.fromEntries(Object.keys(a.choices).map((k) => [k, value])) });

  return <div>
    {canUpdate && selected.length > 0 && <div role="toolbar" aria-label="Etapas selecionadas" className="sticky top-16 z-10 flex flex-wrap items-center gap-2 border-b bg-cream p-3">
      <p className="mr-auto text-sm font-semibold">{selected.length} {selected.length === 1 ? "etapa selecionada" : "etapas selecionadas"}</p>
      <form action={setWorkStages}>{hidden(bulk("concluir"))}<SubmitButton className="button">Marcar como feitas</SubmitButton></form>
      <form action={setWorkStages}>{hidden(bulk("pular"))}<SubmitButton className="button-ghost">Não se aplicam</SubmitButton></form>
      <form action={setWorkStages}>{hidden(bulk("reabrir"))}<SubmitButton className="button-ghost">Reabrir</SubmitButton></form>
      <button type="button" className="button-ghost" onClick={() => setSelected([])}>Limpar</button>
    </div>}

    <ol className="divide-y">{stages.map((s, index) => <li key={s.stage_key} className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        {canUpdate && <input type="checkbox" className="h-5 w-5" aria-label={`Selecionar ${s.title}`} checked={selected.includes(s.stage_key)}
          onChange={(e) => setSelected((list) => e.target.checked ? [...list, s.stage_key] : list.filter((k) => k !== s.stage_key))} />}
        <StageIcon stage={s} />
        <div className="min-w-0 flex-1">
          <p className={`font-semibold ${s.skipped ? "text-ink/50 line-through" : ""}`}>{index + 1}. {s.title}</p>
          <p className={`text-xs ${s.status === "bloqueado" ? "font-semibold text-amber-800" : "text-ink/55"}`}>{stageSummary(s)}</p>
        </div>
        {canUpdate && <div className="flex flex-wrap gap-2">
          {s.status === "concluido" ? one(s, "reabrir", "Reabrir") : mark(s, "concluir", "Concluir", "button")}
          {s.status !== "concluido" && <button type="button" className="button-ghost" aria-expanded={open === s.stage_key} onClick={() => setOpen((k) => k === s.stage_key ? null : s.stage_key)}>Outras opções</button>}
        </div>}
      </div>
      {canUpdate && open === s.stage_key && s.status !== "concluido" && <div className="mt-3 rounded-xl border bg-cream/60 p-3">
        <div className="flex flex-wrap gap-2">
          {s.status !== "em_andamento" && one(s, "andamento", "Está em andamento")}
          {mark(s, "pular", "Não se aplica")}
          {s.status !== "pendente" && one(s, "reabrir", "Voltar para pendente")}
        </div>
        <form action={setWorkStages} className="mt-3 grid gap-3 sm:grid-cols-3">{hidden()}<input type="hidden" name="stage" value={s.stage_key} />
          <label><span className="label">Aguardando</span><select name="reason" className="field" defaultValue={s.waiting_reason ?? "alvenaria"}>
            {Object.entries(WAITING_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label><span className="label">Previsão (cria lembrete na Agenda)</span><input type="date" name="until" className="field" min={todayISO()} defaultValue={s.waiting_until ?? ""} /></label>
          <label><span className="label">Observação</span><input name="note" className="field" maxLength={300} defaultValue={s.waiting_note ?? ""} placeholder="Ex.: falta pintura nos requadros" /></label>
          <SubmitButton className="button sm:col-span-3"><Clock3 className="h-4 w-4" /> Marcar como aguardando</SubmitButton>
        </form>
      </div>}
    </li>)}</ol>

    {ahead && <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center">
      <div role="dialog" aria-modal="true" aria-labelledby="trilha-anteriores" className="card max-h-[85vh] w-full max-w-xl overflow-y-auto p-5">
        <h3 id="trilha-anteriores" className="text-lg font-semibold">{ahead.action === "pular" ? "Marcar como não se aplica" : "Concluir"}: {ahead.stage.title}</h3>
        <p className="mt-1 text-sm text-ink/60">Há etapas anteriores em aberto. O que fazer com elas?</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="button-ghost" onClick={() => setAll("concluir")}>Todas já foram feitas</button>
          <button type="button" className="button-ghost" onClick={() => setAll("pendente")}>Deixar como estão</button>
        </div>
        <ul className="mt-3 divide-y">{openBefore(stages, ahead.stage.stage_key).map((s) => <li key={s.stage_key} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="text-sm font-semibold">{s.title}</span>
          <select aria-label={`O que fazer com ${s.title}`} className="field w-auto" value={ahead.choices[s.stage_key] ?? "pendente"}
            onChange={(e) => setAhead({ ...ahead, choices: { ...ahead.choices, [s.stage_key]: e.target.value as Earlier } })}>
            <option value="pendente">Continua em aberto</option><option value="concluir">Já foi feita</option><option value="pular">Não se aplica</option>
          </select>
        </li>)}</ul>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className="button-ghost" onClick={() => setAhead(null)}>Cancelar</button>
          <form action={setWorkStages}>{hidden(aheadChanges)}<SubmitButton className="button">Salvar</SubmitButton></form>
        </div>
      </div>
    </div>}
  </div>;
}
