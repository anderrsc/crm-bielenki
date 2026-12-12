import Link from "next/link";
import { CalendarClock, MapPin, UserRound } from "lucide-react";
import { getRequestClient } from "@/lib/supabase/server";

export type InstallationRow = {
  id: string; origin: "instalacao" | "agenda"; order_id: string | null; order_number: string | null; client_name: string | null;
  phone: string | null; address: string | null; scheduled_at: string | null; responsible_name: string | null; title: string;
  situation: "sem_data" | "agendada" | "em_andamento" | "concluida" | "cancelada";
};

const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
const when = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export const installationHref = (r: InstallationRow) =>
  r.origin === "instalacao" ? `/instalacoes/${r.id}` : r.order_id ? `/pedidos/${r.order_id}` : `/agenda?evento=${r.id}&origem=operational_events`;

/** Separa o que falta instalar por urgência; as encerradas ficam em aba própria. */
export function groupInstallations(rows: InstallationRow[], today: string) {
  const open = rows.filter((r) => r.situation !== "concluida" && r.situation !== "cancelada");
  const byDate = (a: InstallationRow, b: InstallationRow) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? "");
  return [
    { title: "Atrasadas", rows: open.filter((r) => r.scheduled_at && dayOf(r.scheduled_at) < today).sort(byDate) },
    { title: "Hoje", rows: open.filter((r) => r.scheduled_at && dayOf(r.scheduled_at) === today).sort(byDate) },
    { title: "Próximas", rows: open.filter((r) => r.scheduled_at && dayOf(r.scheduled_at) > today).sort(byDate) },
    { title: "Sem data", rows: open.filter((r) => !r.scheduled_at) },
  ];
}

function Card({ row }: { row: InstallationRow }) {
  return <li><Link href={installationHref(row)} className="card block space-y-1 p-4 transition hover:border-forest">
    <div className="flex items-start justify-between gap-2"><p className="font-semibold">{row.client_name ?? "Cliente não informado"}</p>
      {row.situation === "em_andamento" && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">Em andamento</span>}</div>
    <p className="text-xs text-ink/55">{row.order_number ? `Pedido ${row.order_number}` : row.title}</p>
    <p className="flex items-center gap-2 text-sm"><CalendarClock size={14} />{row.scheduled_at ? when(row.scheduled_at) : "Sem data"}</p>
    <p className="flex items-center gap-2 text-sm text-ink/65"><UserRound size={14} />{row.responsible_name ?? "Sem responsável"}</p>
    {row.address && <p className="flex items-start gap-2 text-sm text-ink/65"><MapPin size={14} className="mt-0.5 shrink-0" />{row.address}</p>}
  </Link></li>;
}

export function InstallationList({ rows, done, today }: { rows: InstallationRow[]; done: boolean; today: string }) {
  const closed = rows.filter((r) => r.situation === "concluida" || r.situation === "cancelada");
  const groups = done
    ? [{ title: "Concluídas", rows: closed.filter((r) => r.situation === "concluida") }, { title: "Canceladas", rows: closed.filter((r) => r.situation === "cancelada") }]
    : groupInstallations(rows, today);
  return <div className="space-y-5">{groups.map((g) => <section key={g.title} aria-label={g.title}>
    <h2 className={`mb-2 font-semibold ${g.title === "Atrasadas" && g.rows.length ? "text-red-700" : ""}`}>{g.title} · {g.rows.length}</h2>
    {g.rows.length ? <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{g.rows.map((r) => <Card key={`${r.origin}-${r.id}`} row={r} />)}</ul> : <p className="text-sm text-ink/45">Nada aqui.</p>}
  </section>)}</div>;
}

export async function InstallationBoard({ done, week = false }: { done: boolean; week?: boolean }) {
  const db = await getRequestClient();
  let query = db.from("v_installation_board").select("*");
  query = done ? query.in("situation", ["concluida", "cancelada"]).order("scheduled_at", { ascending: false }).limit(100)
    : query.in("situation", ["sem_data", "agendada", "em_andamento"]).order("scheduled_at").limit(300);
  const { data, error } = await query;
  const today = dayOf(new Date().toISOString());
  const weekEnd = dayOf(new Date(Date.now() + 6 * 86_400_000).toISOString());
  // "Esta semana" = a mesma janela e situações do painel Decisões do dia (agendadas ou em andamento, de hoje a +6 dias).
  const rows = ((data ?? []) as unknown as InstallationRow[]).filter((r) => !week || (!done && (r.situation === "agendada" || r.situation === "em_andamento") && !!r.scheduled_at && dayOf(r.scheduled_at) >= today && dayOf(r.scheduled_at) <= weekEnd));
  return <div className="mx-auto max-w-[1500px] space-y-4">
    <header><h1 className="text-2xl font-semibold">Instalações</h1><p className="text-sm text-ink/55">Tudo que está marcado na Agenda e nas fichas de instalação.</p></header>
    <nav aria-label="Situação das instalações" className="flex flex-wrap gap-2">
      <Link href="/instalacoes" className={done ? "button-ghost" : "button"}>Para fazer</Link>
      <Link href="/instalacoes?situacao=encerradas" className={done ? "button" : "button-ghost"}>Encerradas</Link>
      <Link href="/agenda" className="button-ghost">Marcar na Agenda</Link>
    </nav>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">Não foi possível carregar as instalações.</p>}
    {week && <p className="text-sm text-ink/60" data-testid="week-filter">Mostrando só as instalações dos próximos 7 dias. <Link className="underline" href="/instalacoes">Ver todas</Link></p>}
    <InstallationList rows={rows} done={done} today={today} />
  </div>;
}
