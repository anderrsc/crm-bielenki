"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { CalendarDays, FileText, LayoutGrid, List, MapPin, Plus, Ruler, Search, UserRound } from "lucide-react";
import { isLate, KIND_LABEL, measureWhen, STAGES, stageLabel, type MeasureRow } from "@/lib/measurements";
import { shortDate } from "@/lib/utils";

const unique = (values: (string | null)[]) => [...new Set(values.map((v) => v?.trim()).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "pt-BR"));
const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Mais urgente primeiro: agendadas pela data; o resto pela mais antiga.
const order = (a: MeasureRow, b: MeasureRow) => (a.scheduled_at ?? a.created_at).localeCompare(b.scheduled_at ?? b.created_at);

export function MeasurementBoard({ rows, closed = false, error }: { rows: MeasureRow[]; closed?: boolean; error?: string }) {
  const [view, setView] = useState<"pipeline" | "lista">("pipeline");
  const [query, setQuery] = useState(""), [kind, setKind] = useState(""), [area, setArea] = useState(""), [person, setPerson] = useState("");
  const areas = useMemo(() => unique(rows.map((r) => r.neighborhood)), [rows]);
  const people = useMemo(() => unique(rows.map((r) => r.responsible_name)), [rows]);
  const visible = useMemo(() => rows.filter((r) =>
    (!query.trim() || plain([r.client_name, r.neighborhood, r.address, r.measurement_number, r.order_number, r.event_title].filter(Boolean).join(" ")).includes(plain(query.trim())))
    && (!kind || (kind === "sem" ? !r.service_kind : r.service_kind === kind))
    && (!area || r.neighborhood?.trim() === area)
    && (!person || (person === "sem" ? !r.responsible_name : r.responsible_name?.trim() === person)),
  ).sort(order), [rows, query, kind, area, person]);
  const mode = closed ? "lista" : view;

  return <div className="mx-auto max-w-[1500px] space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">Medições</h1>
        <p className="text-sm text-ink/55">{closed ? "Encerradas e canceladas" : `${rows.length} ${rows.length === 1 ? "visita para resolver" : "visitas para resolver"}`}</p></div>
      <div className="flex flex-wrap gap-2">
        <Link href="/medicoes/ficha-em-branco" className="button-ghost"><FileText size={16} />Ficha em branco</Link>
        <Link href="/medicoes/novo" className="button"><Plus size={16} />Nova medição</Link>
      </div>
    </div>

    <nav aria-label="Situação das medições" className="flex flex-wrap items-center gap-2">
      <Link href="/medicoes" className={closed ? "button-ghost" : "button"}>Para fazer</Link>
      <Link href="/medicoes?situacao=encerradas" className={closed ? "button" : "button-ghost"}>Encerradas</Link>
      {!closed && <div className="ml-auto flex gap-1 rounded-xl border p-1" role="group" aria-label="Forma de ver">
        {([["pipeline", "Pipeline", LayoutGrid], ["lista", "Lista", List]] as const).map(([id, label, Icon]) =>
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${view === id ? "bg-brand-strong text-white" : "text-ink/60"}`}><Icon size={15} />{label}</button>)}
      </div>}
    </nav>

    <div className="card grid gap-2 p-3 sm:grid-cols-4">
      <label className="relative"><Search size={15} className="absolute left-3 top-3.5 text-ink/45" /><input className="field pl-9" aria-label="Buscar medição" placeholder="Cliente, bairro, pedido…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <select className="field" aria-label="Calhas ou esquadrias" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Calhas e esquadrias</option><option value="calhas">Só calhas</option><option value="esquadrias">Só esquadrias</option><option value="sem">Não informado</option></select>
      <select className="field" aria-label="Bairro" value={area} onChange={(e) => setArea(e.target.value)}><option value="">Todos os bairros</option>{areas.map((a) => <option key={a}>{a}</option>)}</select>
      <select className="field" aria-label="Medidor" value={person} onChange={(e) => setPerson(e.target.value)}><option value="">Todos os medidores</option><option value="sem">Sem medidor</option>{people.map((p) => <option key={p}>{p}</option>)}</select>
    </div>

    {error ? <p role="alert" className="card p-4 text-sm text-red-700">Não foi possível carregar as medições: {error}</p>
      : mode === "pipeline" ? <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
        {STAGES.map((stage) => { const cards = visible.filter((r) => r.stage === stage.id); return <section key={stage.id} aria-label={stage.label} className="rounded-2xl border bg-cream/40 p-2">
          <header className="px-2 py-1.5"><h2 className="flex justify-between text-sm font-semibold">{stage.label}<span className="status-badge">{cards.length}</span></h2><p className="text-xs text-ink/50">{stage.hint}</p></header>
          <ul className="mt-1 space-y-2">{cards.map((r) => <li key={r.id}><Card row={r} /></li>)}{!cards.length && <li className="rounded-xl border border-dashed p-4 text-center text-xs text-ink/45">Nada aqui</li>}</ul>
        </section>; })}
      </div>
      : visible.length ? <ul className="space-y-2">{visible.map((r) => <li key={r.id}><Card row={r} showStage /></li>)}</ul>
      : <p className="card p-8 text-center text-sm text-ink/55">Nenhuma medição com esses filtros.</p>}
  </div>;
}

function Card({ row, showStage }: { row: MeasureRow; showStage?: boolean }) {
  const late = isLate(row);
  return <Link href={`/medicoes/${row.id}`} className={`block rounded-xl border bg-surface p-3 text-sm shadow-sm transition hover:shadow-md ${late ? "border-red-300" : ""}`}>
    <div className="flex items-start justify-between gap-2"><b className="min-w-0 truncate">{row.client_name}</b>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.service_kind === "esquadrias" ? "bg-violet-100 text-violet-700" : row.service_kind === "calhas" ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"}`}>{row.service_kind ? KIND_LABEL[row.service_kind] : "A definir"}</span></div>
    <p className="mt-1 flex items-center gap-1.5 text-ink/65"><MapPin size={14} />{row.neighborhood || "Bairro não informado"}</p>
    <p className={`mt-1 flex items-center gap-1.5 ${late ? "font-semibold text-red-700" : "text-ink/65"}`}><CalendarDays size={14} />{measureWhen(row.scheduled_at)}{late ? " · atrasada" : ""}</p>
    <p className="mt-1 flex items-center gap-1.5 text-ink/65"><UserRound size={14} />{row.responsible_name || "Sem medidor"}</p>
    <p className="mt-2 flex items-center gap-1.5 border-t pt-2 text-[11px] text-ink/50"><Ruler size={12} />{[
      showStage ? stageLabel(row.stage) : null,
      row.check_id ? `Conferência ${row.order_number ?? "de pedido"}` : row.service_type || "Medição",
      row.scheduled_by_name ? `agendou: ${row.scheduled_by_name.split(" ")[0]}${row.scheduled_set_at ? ` em ${shortDate(row.scheduled_set_at)}` : ""}` : null,
    ].filter(Boolean).join(" · ")}</p>
  </Link>;
}
