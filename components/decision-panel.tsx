import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";

type Item = { key: string; label: string; count: number; href: string; definition: string };

const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);

/** Janela "esta semana" das instalações: hoje até daqui a 6 dias (7 dias corridos), em horário de Brasília. */
export function weekWindow(now = new Date()) {
  const end = new Date(now.getTime() + 6 * 86_400_000);
  return { from: dayOf(now), to: dayOf(end) };
}

export async function DecisionPanel({ canViewFinancial }: { canViewFinancial: boolean }) {
  const db = await getRequestClient();
  const week = weekWindow();
  const count = async (p: PromiseLike<{ count: number | null; error: unknown }>) => { const r = await p; return r.error ? null : r.count ?? 0; };
  const [quotes, overdue, indicators, installs, stock] = await Promise.all([
    count(db.from("quotes").select("id", { count: "exact", head: true }).not("status", "in", "(aprovado,recusado,cancelado,perdido)")),
    canViewFinancial
      ? count(db.from("v_financial_entries").select("id", { count: "exact", head: true }).eq("entry_type", "receber").eq("display_status", "vencido").gt("open_amount", 0))
      : Promise.resolve(null),
    db.rpc("operational_indicators"),
    db.from("v_installation_board").select("scheduled_at,situation").in("situation", ["agendada", "em_andamento"]).limit(300),
    count(db.from("v_estoque_saldos").select("id", { count: "exact", head: true }).gt("comprar", 0)),
  ]);
  const late = Number((indicators.data as { producao_atrasada?: number } | null)?.producao_atrasada ?? NaN);
  const installRows = (installs.data ?? []) as { scheduled_at: string | null }[];
  const installCount = installs.error ? null : installRows.filter(r => r.scheduled_at && dayOf(new Date(r.scheduled_at)) >= week.from && dayOf(new Date(r.scheduled_at)) <= week.to).length;
  const items: Item[] = [
    { key: "aprovacoes", label: "Orçamentos aguardando decisão", count: quotes as number, href: "/orcamentos?status=pendentes", definition: "Orçamentos que não estão aprovados, recusados, cancelados nem perdidos (rascunhos inclusos). Total, sem limite de período." },
    ...(overdue === null ? [] : [{ key: "entradas", label: "Recebimentos vencidos", count: overdue, href: "/financeiro/receber?situacao=vencido", definition: "Lançamentos a receber com saldo em aberto e vencimento anterior a hoje." }]),
    ...(Number.isFinite(late) ? [{ key: "producao", label: "Produção atrasada", count: late, href: "/producao?atrasados=1", definition: "Ordens de produção em andamento com prazo anterior a hoje." }] : []),
    ...(installCount === null ? [] : [{ key: "instalacoes", label: "Instalações nesta semana", count: installCount, href: "/instalacoes?semana=1", definition: `Instalações agendadas ou em andamento de ${week.from.split("-").reverse().join("/")} a ${week.to.split("-").reverse().join("/")}.` }]),
    ...(stock === null ? [] : [{ key: "estoque", label: "Estoque abaixo do mínimo", count: stock, href: "/estoque?abaixo=1", definition: "Materiais cujo saldo disponível, somado ao que está para chegar, fica abaixo do mínimo cadastrado." }]),
  ].filter(i => i.count !== null && i.count !== undefined);
  if (!items.length) return null;
  return (
    <section aria-label="Decisões do dia" data-testid="decision-panel" className="mb-6">
      <h2 className="mb-3 text-base font-semibold">Decisões do dia</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {items.map(i => (
          <Link key={i.key} href={i.href} data-testid={`decision-${i.key}`} className={`card block p-4 transition hover:bg-cream ${i.count > 0 ? "" : "opacity-80"}`}>
            <p className="text-sm font-medium text-ink/70">{i.label}</p>
            <p className="mt-2 text-2xl font-semibold tracking-tight">{i.count}</p>
            <p className="mt-2 text-xs text-ink/60">{i.definition}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
