"use client";
import { useMobile } from "@/lib/use-mobile";
import { MobileAgenda, MobileEventSheet } from "@/components/mobile-agenda";
import { localISODate } from "@/lib/utils";
import { AGENDA_FINAL_STATUSES, type AgendaSource } from "@/lib/agenda";

import { useEffect, useState, useCallback, useTransition, useRef } from "react";
import { ChevronLeft, ChevronRight, Plus, X, Calendar, Clock, User, Tag, CheckCircle2, XCircle, RefreshCw, MapPin, Navigation, Phone, MessageCircle } from "lucide-react";
import Link from "next/link";
import { agendaContactLinks, agendaMapLinks, type AgendaDetails } from "@/lib/agenda-location";
import { createAgendaEvent, updateAgendaEventStatus, getAgendaEvents, getAgendaEventDetails, moveAgendaEvent, getPendingServices, schedulePendingService } from "@/app/(crm)/agenda-actions";
import { AgendaBoard, eventKey } from "@/components/agenda-board";
import { AgendaMoveForm } from "@/components/agenda-move-form";
import { confirmAction } from "@/components/ui-feedback/confirm";
import { AgendaFilterBar } from "@/components/agenda-filter-bar";
import { TYPE_CONFIG, STATUS_CONFIG, statusConfig } from "@/components/agenda-event-style";
import { DEFAULT_VISIT_TIME, EMPTY_FILTERS, NO_PERSON, WEEKDAYS, pendingKey, canMoveEvent, dayRange, eventDay, eventTime, filterEvents, filterOptions, hasFilters, movedStart, type AgendaFilters, type AgendaMove, type PendingService } from "@/lib/service-board";

/* ─── Tipos ──────────────────────────────────────────────────────────────── */
export type AgendaEvent = {
  id: string;
  source: AgendaSource;
  type: "medicao" | "instalacao" | "producao" | "compra" | "reuniao" | "venda" | "pos_venda" | "tarefa" | "lembrete" | "orcamento" | "manutencao" | "outro";
  title: string;
  subtitle?: string | null;
  client_name?: string | null;
  starts_at: string;
  ends_at?: string | null;
  status: string;
  responsible_name?: string | null;
  description?: string | null;
  team_name?: string | null;
  vehicle_name?: string | null;
  crew?: string[] | null;
};

type View = "mes" | "semana" | "dia";
type DesktopView = "quadro" | View;
type Period = "semana" | "quinzena" | "datas";

const DAYS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MONTHS_PT = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

/* ─── Helpers ────────────────────────────────────────────────────────────── */
function startOfMonth(d: Date) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function startOfWeek(d: Date) { const r = new Date(d); r.setDate(d.getDate() - d.getDay()); return r; }
function addDays(d: Date, n: number) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function sameDay(a: Date, b: Date) { return a.toDateString() === b.toDateString(); }
function ymd(d: Date) { return localISODate(d); }
function eventDate(e: AgendaEvent) { return new Date(e.starts_at); }
function fmtTime(iso: string) { return new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }); }
function fmtDate(iso: string) { const d = new Date(iso); return `${DAYS_PT[d.getDay()]}, ${d.getDate()} ${MONTHS_PT[d.getMonth()]} ${d.getFullYear()}`; }

/* ─── Componente principal ───────────────────────────────────────────────── */
export function AgendaPage({ initialEvents, initialPending = [], initialError = "" }: { initialEvents: AgendaEvent[]; initialPending?: PendingService[]; initialError?: string }) {
  const [pending, setPending] = useState<PendingService[]>(initialPending);
  const mobile=useMobile();
  const [view, setView] = useState<DesktopView>("quadro");
  const [period, setPeriod] = useState<Period>("semana");
  const [range, setRange] = useState({ from: "", to: "" });
  const [filters, setFilters] = useState<AgendaFilters>(EMPTY_FILTERS);
  const [mobileView,setMobileView]=useState<View>("dia");
  const [cursor, setCursor] = useState(new Date());
  const [events, setEvents] = useState<AgendaEvent[]>(initialEvents);
  const [selected, setSelected] = useState<AgendaEvent | null>(null);
  const [createFor, setCreateFor] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(initialError);
  // Datas e horarios dependem do fuso do navegador (o servidor roda em UTC):
  // o calendario so e montado no cliente para nao divergir na hidratacao.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); setCursor(new Date()); }, []);

  const openedFromLink=useRef("");
  useEffect(()=>{
    if(!mobile||!mounted)return;
    const params=new URLSearchParams(window.location.search),id=params.get("evento"),source=params.get("origem");
    const key=`${source}:${id}`;if(!id||openedFromLink.current===key)return;
    const found=events.find(e=>e.id===id&&e.source===source);
    if(found){openedFromLink.current=key;setCursor(new Date(found.starts_at));setSelected(found)}
  },[mobile,mounted,events]);

  const reload = useCallback(() => {
    setLoading(true);
    startTransition(async () => {
      try {
        const [next, services] = await Promise.all([getAgendaEvents(), getPendingServices()]);
        setEvents(next); setPending(services); setLoadError("");
      }
      catch (error) { setLoadError(error instanceof Error ? error.message : "Falha ao carregar agenda"); }
      finally { setLoading(false); }
    });
  }, []);

  const [saving, setSaving] = useState<string[]>([]);
  const savingRef = useRef(new Set<string>());
  const [notice, setNotice] = useState("");
  // Arrastar no quadro ou salvar no detalhe: muda na tela na hora e volta se o banco recusar.
  const move = async (event: AgendaEvent, change: AgendaMove) => {
    const key = eventKey(event);
    if (savingRef.current.has(key) || !canMoveEvent(event)) return;
    if (change.day && change.day < ymd(new Date()) && !(await confirmAction({
      title: "Data que já passou", confirmLabel: "Mover mesmo assim", danger: false,
      message: `${change.day.split("-").reverse().join("/")} já passou: o serviço vai ficar em Atrasados.`,
    }))) return;
    const moved: AgendaEvent = {
      ...event,
      ...(change.day && { starts_at: movedStart(event.starts_at, change.day) }),
      ...(change.person !== undefined && { responsible_name: change.person }),
    };
    const swap = (next: AgendaEvent) => setEvents(items => items.map(x => eventKey(x) === key ? next : x));
    savingRef.current.add(key); setSaving([...savingRef.current]); setNotice(""); swap(moved);
    let error = "";
    try {
      error = (await moveAgendaEvent({ id: event.id, source: event.source, ...change })).error ?? "";
    } catch { error = "Verifique a internet e tente de novo."; }
    savingRef.current.delete(key); setSaving([...savingRef.current]);
    const name = event.client_name || event.title;
    if (error) { swap(event); window.alert(`Não foi possível mover "${name}". ${error}`); return; }
    const day = eventDay(moved);
    setNotice([
      `${name}: ${WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()].toLowerCase()} ${day.split("-").reverse().join("/")} às ${eventTime(moved.starts_at)}`,
      change.person !== undefined ? `, responsável ${change.person ?? NO_PERSON.toLowerCase()}` : "",
      ".",
      event.team_name ? " Este serviço estava numa saída de equipe: revise em Equipes e veículos." : "",
    ].join(""));
    reload();
  };

  // Serviço sem data solto num dia: confirma, porque cria a visita na agenda.
  const schedule = async (service: PendingService, change: AgendaMove) => {
    const key = pendingKey(service), day = change.day;
    if (!day || savingRef.current.has(key)) return;
    const name = service.client_name || service.title;
    const br = day.split("-").reverse().join("/");
    if (!(await confirmAction({
      title: "Agendar visita", confirmLabel: "Agendar", danger: false,
      message: `Agendar a visita de ${name} em ${br} às ${DEFAULT_VISIT_TIME}?${day < ymd(new Date()) ? " Essa data já passou: vai ficar em Atrasados." : ""} Para mudar o horário, abra o serviço.`,
    }))) return;
    savingRef.current.add(key); setSaving([...savingRef.current]); setNotice("");
    let error = "";
    try {
      error = (await schedulePendingService({ id: service.id, day, person: change.person ?? undefined })).error ?? "";
    } catch { error = "Verifique a internet e tente de novo."; }
    savingRef.current.delete(key); setSaving([...savingRef.current]);
    if (error) { window.alert(`Não foi possível agendar "${name}". ${error}`); return; }
    setPending(items => items.filter(x => x.id !== service.id));
    setNotice(`${name}: visita agendada para ${br} às ${DEFAULT_VISIT_TIME}.`);
    reload();
  };

  const navigate = (n: number) => {
    setCursor(prev => {
      const d = new Date(prev);
      if (view === "mes") { d.setDate(1); d.setMonth(d.getMonth() + n); }
      if (view === "semana") d.setDate(d.getDate() + n * 7);
      if (view === "dia")    d.setDate(d.getDate() + n);
      if (view === "quadro") d.setDate(d.getDate() + n * (period === "quinzena" ? 15 : 7));
      return d;
    });
    // No período por datas, as setas andam um intervalo inteiro.
    if (view === "quadro" && period === "datas") {
      const size = boardDays.length;
      const shift = (day: string) => ymd(addDays(new Date(`${day}T12:00:00`), n * size));
      setRange({ from: shift(boardDays[0]), to: shift(boardDays[size - 1]) });
    }
  };

  // O quadro começa hoje: o que passou e está pendente fica em Atrasados.
  const rolling = { from: ymd(cursor), to: ymd(addDays(cursor, period === "quinzena" ? 14 : 6)) };
  const chosen = period === "datas" && range.from && range.to ? range : rolling;
  const boardDays = dayRange(chosen.from, chosen.to);
  const choosePeriod = (next: Period) => {
    if (next === "datas") setRange({ from: boardDays[0], to: boardDays[boardDays.length - 1] });
    setPeriod(next);
  };
  const goToday = () => { setCursor(new Date()); if (period === "datas") setPeriod("semana"); };

  const options = filterOptions([...events, ...pending]);
  const responsibles = [...new Set(events.map(e => e.responsible_name?.trim()).filter((n): n is string => !!n))];
  const typeCounts = new Map<string, number>();
  for (const e of filterEvents([...events, ...pending], { ...filters, types: [] })) typeCounts.set(e.type, (typeCounts.get(e.type) ?? 0) + 1);
  for (const type of filters.types) if (!typeCounts.has(type)) typeCounts.set(type, 0);
  const shown = filterEvents(events, filters);
  const shownPending = filterEvents(pending, filters);
  // Calendário e celular continuam mostrando os concluídos quando a situação é a padrão.
  const calendarEvents = filters.status === "ativos" ? filterEvents(events, { ...filters, status: "todos" }) : shown;
  const filterBar = <AgendaFilterBar filters={filters} options={options} types={[...typeCounts]} onChange={setFilters} />;

  const titleLabel = () => {
    if (view === "quadro") {
      const br = (day: string) => day.split("-").reverse().join("/");
      return `${br(boardDays[0])} — ${br(boardDays[boardDays.length - 1])}`;
    }
    if (view === "mes") return `${MONTHS_PT[cursor.getMonth()]} ${cursor.getFullYear()}`;
    if (view === "semana") {
      const start = startOfWeek(cursor);
      const end = addDays(start, 6);
      return `${start.getDate()} ${MONTHS_PT[start.getMonth()]} — ${end.getDate()} ${MONTHS_PT[end.getMonth()]} ${end.getFullYear()}`;
    }
    return fmtDate(cursor.toISOString());
  };

  if (!mounted) return (
    <div className="mx-auto max-w-[1400px]">
      <p className="text-xs font-semibold text-forest">Operação</p>
      <h1 className="mt-1 text-3xl font-semibold">Agenda</h1>
      <p className="mt-6 text-sm text-ink/50">Carregando agenda…</p>
    </div>
  );

  return (
    <div className={`mx-auto ${view === "quadro" && !mobile ? "w-full max-w-none" : "max-w-[1400px]"}`}>
      <Link href={`/equipes?dia=${ymd(cursor)}`} className="agenda-equipes-link mb-4 inline-block text-sm font-semibold underline">Equipes, veículos e carregamento</Link>
      {mobile ? <><details className="mb-3"><summary className="cursor-pointer py-2 text-sm font-semibold">Filtrar por funcionário, equipe ou tipo{hasFilters(filters) ? " · filtro ativo" : ""}</summary>{filterBar}</details><MobileAgenda pending={shownPending} cursor={cursor} view={mobileView} events={calendarEvents} loading={loading} onCursor={setCursor} onView={setMobileView} onNew={setCreateFor} onSelect={setSelected} onReload={reload}/>{loadError&&<p role="alert" className="mt-4 text-sm text-red-600">{loadError}</p>}</> : <>
        {loading&&!events.length&&<p role="status" className="mb-2 text-sm font-semibold text-ink/50">Carregando agenda…</p>}
      {/* ── Header ── */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold text-forest">Operação</p>
          <h1 className="mt-1 text-3xl font-semibold">Agenda</h1>
          <p className="mt-1 text-sm text-ink/50">Medições, instalações, reuniões e tarefas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* View selector */}
          <div className="flex rounded-xl border bg-surface">
            {(["quadro","mes","semana","dia"] as DesktopView[]).map(v => (
              <button key={v} onClick={() => setView(v)}
                className={`px-4 py-2 text-sm font-semibold transition-colors first:rounded-l-xl last:rounded-r-xl ${view===v?"bg-brand-strong text-white":"text-ink/60 hover:bg-cream"}`}>
                {v === "quadro" ? "Quadro" : v === "mes" ? "Mês" : v === "semana" ? "Semana" : "Dia"}
              </button>
            ))}
          </div>
          {/* Navigation */}
          <div className="flex items-center gap-1 rounded-xl border bg-surface">
            <button aria-label="Período anterior" onClick={() => navigate(-1)} className="p-2 hover:bg-cream rounded-l-xl"><ChevronLeft className="h-4 w-4" /></button>
            <button onClick={goToday} className="px-3 py-2 text-sm font-semibold hover:bg-cream">Hoje</button>
            <button aria-label="Próximo período" onClick={() => navigate(1)} className="p-2 hover:bg-cream rounded-r-xl"><ChevronRight className="h-4 w-4" /></button>
          </div>
          <button onClick={() => setCreateFor(ymd(cursor))}
            className="flex items-center gap-2 rounded-xl bg-brand-strong px-4 py-2 text-sm font-semibold text-white hover:bg-[#18221e]">
            <Plus className="h-4 w-4" /> Novo evento
          </button>
          <button aria-label="Atualizar agenda" onClick={reload} className={`p-2 rounded-xl border bg-surface hover:bg-cream ${loading?"opacity-50":""}`}>
            <RefreshCw className={`h-4 w-4 ${loading?"animate-spin":""}`} />
          </button>
        </div>
      </div>

      {/* ── Título do período ── */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <p className="text-lg font-semibold text-ink">{titleLabel()}</p>
        {view === "quadro" && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block"><span className="label">Período</span>
              <select className="field" value={period} onChange={e => choosePeriod(e.target.value as Period)}>
                <option value="semana">Uma semana</option>
                <option value="quinzena">15 dias</option>
                <option value="datas">Escolher datas</option>
              </select>
            </label>
            {period === "datas" && <>
              <label className="block"><span className="label">De</span><input type="date" className="field" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} /></label>
              <label className="block"><span className="label">Até</span><input type="date" className="field" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} /></label>
            </>}
          </div>
        )}
      </div>
      {filterBar}

      {loadError && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-red-700">{loadError}</p>}
      {notice && <p role="status" className="mb-4 flex items-start justify-between gap-3 rounded-xl bg-emerald-500/15 p-3 text-sm text-ink">{notice}<button type="button" aria-label="Fechar aviso" onClick={() => setNotice("")}><X className="h-4 w-4" /></button></p>}
      {/* ── Grid ── */}
      {view === "quadro" && <AgendaBoard events={shown} pending={shownPending} onSchedule={schedule} days={boardDays} today={ymd(new Date())} saving={saving} onSelect={setSelected} onNew={setCreateFor} onMove={move} />}
      {view === "mes"    && <MonthView    cursor={cursor} events={calendarEvents} onDayClick={setCreateFor} onEventClick={setSelected} />}
      {view === "semana" && <WeekView     cursor={cursor} events={calendarEvents} onDayClick={setCreateFor} onEventClick={setSelected} />}
      {view === "dia"    && <DayView      cursor={cursor} events={calendarEvents} onEventClick={setSelected} onNewEvent={setCreateFor} />}

      </>}
      {/* ── Modais ── */}
      {selected && mobile && <MobileEventSheet event={selected} people={responsibles} onMove={change=>{setSelected(null);void move(selected,change)}} onClose={()=>setSelected(null)} onStatusChange={async(id,status)=>{const r=await updateAgendaEventStatus(id,status,selected.source);if(r?.error)throw new Error(r.error);reload();setSelected(null)}}/>}
      {selected && !mobile && (
        <EventModal event={selected} people={responsibles} onClose={() => setSelected(null)}
          onMove={change => { setSelected(null); void move(selected, change); }}
          onStatusChange={async (id, status) => {
            try {
              const r = await updateAgendaEventStatus(id, status, selected.source);
              if (r?.error) throw new Error(r.error);
              reload();
              setSelected(null);
            } catch (error) { setLoadError(error instanceof Error ? error.message : "Falha ao atualizar evento"); }
          }} />
      )}
      {createFor && (
        <CreateEventModal date={createFor} onClose={() => setCreateFor(null)}
          onCreated={() => { reload(); setCreateFor(null); }} />
      )}
    </div>
  );
}

/* ─── Visualização: Mês ──────────────────────────────────────────────────── */
function MonthView({ cursor, events, onDayClick, onEventClick }:
  { cursor: Date; events: AgendaEvent[]; onDayClick: (d: string) => void; onEventClick: (e: AgendaEvent) => void }) {
  const today = new Date();
  const first = startOfMonth(cursor);
  const start = startOfWeek(first);
  const cells: Date[] = Array.from({ length: 42 }, (_, i) => addDays(start, i));

  return (
    <div className="overflow-hidden rounded-2xl border bg-surface shadow-sm">
      {/* Day headers */}
      <div className="grid grid-cols-7 border-b bg-cream">
        {DAYS_PT.map(d => <div key={d} className="py-2 text-center text-xs font-semibold text-ink/50 ">{d}</div>)}
      </div>
      {/* Weeks */}
      <div className="grid grid-cols-7 divide-x divide-y">
        {cells.map((day, i) => {
          const isCurrentMonth = day.getMonth() === cursor.getMonth();
          const isToday = sameDay(day, today);
          const dayEvents = events.filter(e => sameDay(eventDate(e), day));
          return (
            <div key={i} onClick={() => onDayClick(ymd(day))}
              className={`min-h-[110px] p-2 cursor-pointer transition-colors hover:bg-brand-strong/10 ${!isCurrentMonth ? "bg-gray-50/70" : ""}`}>
              <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold transition-colors
                ${isToday ? "bg-brand-strong text-white" : isCurrentMonth ? "text-ink" : "text-ink/30"}`}>
                {day.getDate()}
              </span>
              <div className="mt-1 space-y-0.5">
                {dayEvents.slice(0, 3).map(e => (
                  <EventChip key={e.id} event={e} onClick={ev => { ev.stopPropagation(); onEventClick(e); }} />
                ))}
                {dayEvents.length > 3 && (
                  <p className="text-xs text-ink/40 font-medium pl-1">+{dayEvents.length - 3} mais</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Visualização: Semana ───────────────────────────────────────────────── */
function WeekView({ cursor, events, onDayClick, onEventClick }:
  { cursor: Date; events: AgendaEvent[]; onDayClick: (d: string) => void; onEventClick: (e: AgendaEvent) => void }) {
  const today = new Date();
  const start = startOfWeek(cursor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const hours = Array.from({ length: 24 }, (_, i) => i);

  return (
    <div className="overflow-hidden rounded-2xl border bg-surface shadow-sm">
      {/* Day headers */}
      <div className="grid grid-cols-8 border-b bg-cream">
        <div className="py-3" />
        {days.map((d, i) => {
          const isToday = sameDay(d, today);
          return (
            <div key={i} className="py-3 text-center">
              <p className="text-xs font-semibold text-ink/40 ">{DAYS_PT[d.getDay()]}</p>
              <span onClick={() => onDayClick(ymd(d))}
                className={`mt-1 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-lg font-semibold transition-colors hover:bg-brand-strong/20
                  ${isToday ? "bg-brand-strong text-white" : "text-ink"}`}>
                {d.getDate()}
              </span>
            </div>
          );
        })}
      </div>
      {/* Time grid */}
      <div className="overflow-y-auto max-h-[600px]">
        {hours.map(h => (
          <div key={h} className="grid grid-cols-8 border-b">
            <div className="py-2 pr-3 text-right text-xs text-ink/35 font-medium">{h}:00</div>
            {days.map((d, di) => {
              const dayEvents = events.filter(e => {
                const ed = eventDate(e);
                return sameDay(ed, d) && ed.getHours() === h;
              });
              return (
                <div key={di} onClick={() => onDayClick(ymd(d))}
                  className="min-h-[52px] border-l p-1 cursor-pointer hover:bg-brand-strong/10 transition-colors">
                  {dayEvents.map(e => (
                    <EventChip key={e.id} event={e} onClick={ev => { ev.stopPropagation(); onEventClick(e); }} />
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── Visualização: Dia ──────────────────────────────────────────────────── */
function DayView({ cursor, events, onEventClick, onNewEvent }:
  { cursor: Date; events: AgendaEvent[]; onEventClick: (e: AgendaEvent) => void; onNewEvent: (d: string) => void }) {
  const dayEvents = events.filter(e => sameDay(eventDate(e), cursor));
  const hours = Array.from({ length: 24 }, (_, i) => i);

  return (
    <div className="overflow-hidden rounded-2xl border bg-surface shadow-sm">
      <div className="border-b bg-cream px-6 py-3 flex items-center justify-between">
        <p className="font-semibold text-ink">{fmtDate(cursor.toISOString())}</p>
        <p className="text-sm text-ink/50">{dayEvents.length} evento{dayEvents.length !== 1 ? "s" : ""}</p>
      </div>
      {/* All-day / sem horário */}
      {dayEvents.filter(e => !e.starts_at.includes("T") || e.starts_at.endsWith("00:00:00+00")).map(e => (
        <div key={e.id} onClick={() => onEventClick(e)} className="border-b px-6 py-3 cursor-pointer hover:bg-brand-strong/10">
          <EventChip event={e} />
        </div>
      ))}
      {/* Hourly slots */}
      <div className="overflow-y-auto max-h-[600px]">
        {hours.map(h => {
          const slotEvents = dayEvents.filter(e => eventDate(e).getHours() === h);
          return (
            <div key={h} className="flex border-b min-h-[60px]" onClick={() => onNewEvent(ymd(cursor))}>
              <div className="w-20 shrink-0 py-2 pr-3 text-right text-xs text-ink/35 font-medium">{h}:00</div>
              <div className="flex-1 border-l p-2 cursor-pointer hover:bg-brand-strong/10 transition-colors space-y-1">
                {slotEvents.map(e => (
                  <div key={e.id} onClick={ev => { ev.stopPropagation(); onEventClick(e); }}>
                    <EventChip event={e} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── EventChip ──────────────────────────────────────────────────────────── */
function EventChip({ event, onClick }: { event: AgendaEvent; onClick?: (e: React.MouseEvent) => void }) {
  const cfg = TYPE_CONFIG[event.type] ?? TYPE_CONFIG.tarefa;
  const cancelled = event.status === "cancelado";
  return (
    <div onClick={onClick}
      className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold border cursor-pointer transition-opacity hover:opacity-80 ${cfg.bg} ${cfg.color} ${cancelled ? "opacity-40 line-through" : ""}`}>
      <span className="truncate max-w-[140px]">
        {event.starts_at.includes("T") ? fmtTime(event.starts_at) + " " : ""}{event.title}
      </span>
    </div>
  );
}

/* ─── Modal: Visualizar evento ───────────────────────────────────────────── */
function EventModal({ event, people, onClose, onMove, onStatusChange }:
  { event: AgendaEvent; people: string[]; onClose: () => void; onMove: (change: AgendaMove) => void; onStatusChange: (id: string, status: string) => void }) {
  const cfg = TYPE_CONFIG[event.type] ?? TYPE_CONFIG.tarefa;
  const statusCfg = statusConfig(event.status);
  // Endereço, telefone e observações vêm da medição/instalação/cliente ao abrir.
  const [details, setDetails] = useState<AgendaDetails | null>(null);
  const [detailsError, setDetailsError] = useState("");
  useEffect(() => {
    let alive = true;
    setDetails(null); setDetailsError("");
    getAgendaEventDetails(event.id, event.source)
      .then((d) => { if (alive) setDetails(d); })
      .catch((e) => { if (alive) setDetailsError(e instanceof Error ? e.message : "Não foi possível carregar o local."); });
    return () => { alive = false; };
  }, [event.id, event.source]);
  const maps = agendaMapLinks(details?.address ?? null);
  const contact = agendaContactLinks(details?.phone ?? null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-surface shadow-xl" onClick={e => e.stopPropagation()}>
        <div className={`rounded-t-2xl px-6 py-4 ${cfg.bg}`}>
          <div className="flex items-start justify-between">
            <div>
              <span className={`text-xs font-semibold ${cfg.color}`}>{cfg.label}</span>
              <h2 className="mt-1 text-xl font-semibold text-ink">{event.title}</h2>
              {event.subtitle && <p className="mt-0.5 text-sm text-ink/60">{event.subtitle}</p>}
            </div>
            <button onClick={onClose} className="rounded-xl p-1.5 hover:bg-black/10"><X className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="space-y-3 px-6 py-4">
          {(details?.clientName || event.client_name) && (
            <div>
              <Row icon={<User className="h-4 w-4" />} label="Cliente" value={details?.clientName || event.client_name || ""} />
              {details?.clientId && <Link href={`/clientes/${details.clientId}`} className="ml-6 text-xs font-semibold text-forest hover:underline">Ver cadastro e histórico →</Link>}
            </div>
          )}
          <div>
            <Row icon={<MapPin className="h-4 w-4" />} label="Local" value={details ? (details.address || "Endereço não informado") : detailsError || "Carregando…"} />
            {maps && (
              <div className="ml-6 mt-1.5 flex flex-wrap gap-2">
                <a href={maps.google} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg bg-cream px-2.5 py-1.5 text-xs font-semibold"><Navigation className="h-3.5 w-3.5" /> Google Maps</a>
                <a href={maps.waze} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-cream px-2.5 py-1.5 text-xs font-semibold">Waze</a>
              </div>
            )}
          </div>
          {contact && (
            <div>
              <Row icon={<Phone className="h-4 w-4" />} label="Telefone" value={details?.phone ?? ""} />
              <div className="ml-6 mt-1.5 flex flex-wrap gap-2">
                <a href={contact.call} className="flex items-center gap-1 rounded-lg bg-cream px-2.5 py-1.5 text-xs font-semibold"><Phone className="h-3.5 w-3.5" /> Ligar</a>
                <a href={contact.whatsapp} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg bg-green-600/15 px-2.5 py-1.5 text-xs font-semibold text-green-700"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a>
              </div>
            </div>
          )}
          <Row icon={<Clock className="h-4 w-4" />} label="Data/hora" value={
            fmtDate(event.starts_at) + (event.starts_at.includes("T") ? " às " + fmtTime(event.starts_at) : "")
          } />
          {event.responsible_name && (
            <Row icon={<User className="h-4 w-4" />} label="Responsável" value={event.responsible_name} />
          )}
          {(details?.notes || event.description) && (
            <Row icon={<Tag className="h-4 w-4" />} label="Observações" value={details?.notes || event.description || ""} />
          )}
          {details?.relatedHref && (
            <Link href={details.relatedHref} className="inline-flex items-center gap-1 rounded-xl bg-forest px-3 py-2 text-xs font-semibold text-white">{details.relatedLabel} <ChevronRight className="h-3.5 w-3.5" /></Link>
          )}
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-ink/40" />
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusCfg.color}`}>{statusCfg.label}</span>
          </div>
          {canMoveEvent(event) && <div className="border-t pt-3"><AgendaMoveForm event={event} people={people} onMove={onMove} /></div>}
        </div>
        {/* Ações rápidas */}
        <div className="flex flex-wrap gap-2 border-t px-6 py-4">
          {!AGENDA_FINAL_STATUSES.includes(event.status) && (
            <button onClick={() => onStatusChange(event.id, "concluido")}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
              <CheckCircle2 className="h-4 w-4" /> Concluir
            </button>
          )}
          {!AGENDA_FINAL_STATUSES.includes(event.status) && (
            <button onClick={async () => { if (await confirmAction({ message: "Cancelar este compromisso?", confirmLabel: "Cancelar compromisso" })) onStatusChange(event.id, "cancelado"); }}
              className="flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100">
              <XCircle className="h-4 w-4" /> Cancelar
            </button>
          )}
          {event.status === "agendado" && (
            <button onClick={() => onStatusChange(event.id, "confirmado")}
              className="flex items-center gap-1.5 rounded-xl bg-green-50 px-3 py-2 text-xs font-semibold text-green-700 hover:bg-green-100">
              <CheckCircle2 className="h-4 w-4" /> Confirmar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 text-ink/40 shrink-0">{icon}</span>
      <div>
        <p className="text-xs font-semibold text-ink/40 ">{label}</p>
        <p className="text-sm font-medium text-ink">{value}</p>
      </div>
    </div>
  );
}

/* ─── Modal: Criar evento ────────────────────────────────────────────────── */
function CreateEventModal({ date, onClose, onCreated }: { date: string; onClose: () => void; onCreated: () => void }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError("");
    startTransition(async () => {
      try {
        const result = await createAgendaEvent(fd);
        if (result?.error) { setError(result.error); return; }
        onCreated();
      } catch { setError("Não foi possível salvar o evento. Tente novamente."); }
    });
  };

  return (
    <div className="agenda-create-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Novo evento" className="agenda-create-dialog w-full max-w-lg rounded-2xl bg-surface shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between rounded-t-2xl bg-brand-strong px-6 py-4">
          <div className="flex items-center gap-2">
            <Calendar className="h-5 w-5 text-white/70" />
            <h2 className="text-lg font-semibold text-white">Novo evento</h2>
          </div>
          <button onClick={onClose} className="rounded-xl p-1.5 hover:bg-surface/10"><X className="h-5 w-5 text-white" /></button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label">Título *</label>
              <input className="field" name="title" required placeholder="Ex: Medição João da Silva" />
            </div>
            <div>
              <label className="label">Tipo *</label>
              <select className="field" name="type" required>
                {Object.entries(TYPE_CONFIG).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Status</label>
              <select className="field" name="status">
                {Object.entries(STATUS_CONFIG).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Data *</label>
              <input className="field" name="date" type="date" defaultValue={date} required />
            </div>
            <div>
              <label className="label">Horário</label>
              <input className="field" name="time" type="time" defaultValue="08:00" />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Cliente (opcional)</label>
              <input className="field" name="client_name" placeholder="Nome do cliente" />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Responsável</label>
              <input className="field" name="responsible_name" placeholder="Nome do responsável" />
            </div>
            <div className="sm:col-span-2"><label className="label">Endereço do compromisso</label><input className="field" name="address" placeholder="Rua, número, bairro e cidade" maxLength={1000}/></div>
            <div className="sm:col-span-2"><label className="label">Telefone / WhatsApp</label><input className="field" name="phone" type="tel" inputMode="tel" placeholder="(47) 99999-9999" maxLength={40}/></div>
            <div className="sm:col-span-2">
              <label className="label">Descrição</label>
              <textarea className="field" name="description" rows={2} placeholder="Observações sobre o evento" />
            </div>
          </div>
          <div className="flex justify-end gap-3 border-t pt-4">
            <button type="button" onClick={onClose} className="button-ghost">Cancelar</button>
            <button type="submit" disabled={isPending} className="button">
              {isPending ? "Salvando..." : "Criar evento"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
