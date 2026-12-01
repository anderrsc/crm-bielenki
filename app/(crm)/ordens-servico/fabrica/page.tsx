import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { BOARD_STAGES, brDate, phaseName } from "@/lib/factory-os";

export const metadata = { title: "Painel da fábrica — Marquinhos" };

type Row = { order_id: string; order_number: string; client_name: string; phase: number; split: boolean; stage: string; since: string; paint_due: string | null; paint_late: boolean; open_issues: number; deadline: string | null };
const since = (v: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v));

export default async function Page() {
  const db = await getRequestClient();
  const { data, error } = await db.rpc("factory_board");
  const rows = (data ?? []) as Row[];
  const late = rows.filter(r => r.paint_late), problems = rows.filter(r => Number(r.open_issues) > 0);
  return <div className="mx-auto max-w-6xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Operação</p><h1 className="text-2xl font-semibold">Painel da fábrica</h1>
        <p className="mt-1 text-sm text-ink/60">Em que etapa está cada pedido, conforme o QR da OS.</p></div>
      <div className="flex flex-wrap gap-2"><Link href="/ordens-servico/pos-instalacao" className="button-ghost">Pós-instalação</Link><Link href="/ordens-servico" className="button-ghost">Ordens de serviço</Link><Link href="/configuracoes/equipe-fabrica" className="button-ghost">Cadastros</Link></div>
    </header>
    {error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">{/factory_board|function/.test(error.message) ? "Falta aplicar a atualização do banco 20261202090000_os_qr_fabrica.sql." : "Não foi possível carregar o painel."}</p>}
    {late.length > 0 && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm font-semibold text-red-700">Pintura atrasada: {late.map(r => `${r.order_number} (${r.client_name}, previsto ${brDate(r.paint_due)})`).join("; ")}</p>}
    {problems.length > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm font-semibold text-amber-900">{problems.length} pedido(s) com problema em aberto.</p>}
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {Object.entries(BOARD_STAGES).map(([stage, title]) => {
        const list = rows.filter(r => r.stage === stage);
        if (!list.length) return null;
        return <section key={stage} className="space-y-2"><h2 className="font-semibold">{title} <span className="text-ink/40">({list.length})</span></h2>
          {list.map(r => <Link key={`${r.order_id}-${r.phase}`} href={`/ordens-servico/fabrica/${r.order_id}`} className={`card block p-4 ${r.paint_late ? "border-red-300" : ""}`}>
            <p className="font-semibold">{r.order_number} · {r.client_name}</p>
            {r.split && <p className="text-xs text-ink/60">{phaseName(r.phase, true)}</p>}
            <p className="mt-1 text-xs text-ink/60">Desde {since(r.since)} · Prazo: {r.deadline || "a combinar"}</p>
            {r.paint_due && r.stage === "na_pintura" && <p className={`text-xs font-semibold ${r.paint_late ? "text-red-700" : "text-ink/70"}`}>Volta prevista: {brDate(r.paint_due)}{r.paint_late ? " — atrasada" : ""}</p>}
            {Number(r.open_issues) > 0 && <p className="mt-1 text-xs font-semibold text-amber-800">⚠ {r.open_issues} problema(s) em aberto</p>}
          </Link>)}
        </section>;
      })}
    </div>
    {!error && !rows.length && <p className="card p-8 text-center text-ink/60">Nenhum pedido na fábrica.</p>}
  </div>;
}
