import Link from "next/link";
import { ArrowRight, CheckCircle2, ClipboardList, Factory, FileText, MessageCircle, Printer, Ruler, Wrench } from "lucide-react";
import { getRequestClient } from "@/lib/supabase/server";
import { waitingLabel, waitingSince } from "@/lib/inbox-waiting";
import { phaseOf } from "@/lib/production-phase";
import { cn } from "@/lib/utils";

type Item = { key: string; icon: typeof MessageCircle; title: string; detail: string; href: string; urgent?: boolean; n: number; short: string };

/**
 * "O que preciso fazer agora": poucas ações reais, cada uma com contagem e link direto.
 * Usa o acesso de quem está logado (RLS): quem não vê um módulo simplesmente não recebe o item.
 */
export async function PriorityQueue() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  const db = await getRequestClient();
  const week = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const threeDays = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
  // Início e fim do dia de hoje em Brasília: medições e instalações marcadas para hoje.
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const dayStart = new Date(`${ymd}T00:00:00-03:00`).toISOString(), dayEnd = new Date(`${ymd}T23:59:59-03:00`).toISOString();
  const [convs, pending, quotes, measurements, installs, production, osQueue, osUnconfirmed, srvQueue, srvUnconfirmed] = await Promise.all([
    db.from("conversations").select("last_inbound_at,last_message_at,status,archived_at").eq("channel", "whatsapp").not("last_inbound_at", "is", null).gte("last_inbound_at", week).limit(1000),
    db.from("v_order_pending").select("order_id", { count: "exact", head: true }),
    db.from("quotes").select("id", { count: "exact", head: true }).eq("status", "enviado").is("sale_id", null).lte("sent_at", threeDays),
    db.from("measurements").select("id", { count: "exact", head: true }).is("completed_at", null).not("status", "in", "(medicao_concluida,cancelado)").gte("scheduled_at", dayStart).lte("scheduled_at", dayEnd),
    // Mesma lista da tela de Instalações: fichas e compromissos da Agenda.
    db.from("v_installation_board").select("id", { count: "exact", head: true }).in("situation", ["agendada", "em_andamento"]).gte("scheduled_at", dayStart).lte("scheduled_at", dayEnd),
    // Mesma consulta do quadro de /producao, para o painel contar o que a coluna mostra.
    db.from("production_orders").select("flow_type,current_step,status,order:orders(op_stage)").neq("status", "cancelado").order("created_at", { ascending: false }).limit(150),
    // Pedidos de venda cancelada não aparecem na lista de OS, então também não são contados.
    db.from("orders").select("id,sale:sales!inner(operational_status)", { count: "exact", head: true }).neq("sale.operational_status", "cancelado").is("os_removed_at", null).not("os_queued_at", "is", null).is("os_printed_at", null).is("os_print_sent_at", null),
    db.from("orders").select("id,sale:sales!inner(operational_status)", { count: "exact", head: true }).neq("sale.operational_status", "cancelado").is("os_removed_at", null).not("os_print_sent_at", "is", null).is("os_printed_at", null),
    db.from("service_orders").select("id", { count: "exact", head: true }).is("os_removed_at", null).not("status", "in", "(concluido,cancelado)").is("os_printed_at", null).is("os_print_sent_at", null),
    db.from("service_orders").select("id", { count: "exact", head: true }).is("os_removed_at", null).not("status", "in", "(concluido,cancelado)").not("os_print_sent_at", "is", null).is("os_printed_at", null),
  ]);
  // Pedidos e manutenções somam na mesma fila de impressão; sem acesso a um deles, conta só o outro.
  const sum = (...results: { error: unknown; count: number | null }[]) => results.reduce((n, r) => n + (r.error ? 0 : r.count ?? 0), 0);
  const toPrint = sum(osQueue, srvQueue), toConfirm = sum(osUnconfirmed, srvUnconfirmed);
  const items: Item[] = [];
  const waiting = ((convs.data ?? []) as Array<{ last_inbound_at: string; last_message_at: string | null; status: string | null; archived_at: string | null }>)
    .filter((c) => !c.archived_at && c.status !== "resolvida")
    .map((c) => waitingSince(c.last_inbound_at, c.last_message_at)).filter((w): w is string => !!w).sort();
  if (waiting.length) {
    const oldest = waitingLabel(waiting[0]);
    items.push({ key: "chat", icon: MessageCircle, n: waiting.length, short: "Sem resposta", title: `${waiting.length} cliente(s) esperando resposta`, detail: oldest ? `O mais antigo espera há ${oldest}` : "Responda para não perder a venda", href: "/atendimento", urgent: !!oldest && /h|dia/.test(oldest) });
  }
  if (!pending.error && (pending.count ?? 0) > 0) items.push({ key: "med", icon: ClipboardList, n: pending.count ?? 0, short: "Pendências", title: `${pending.count} pendência(s) de pedidos fechados`, detail: "Conferir medidas, agendar visita ou liberar corte", href: "/agenda" });
  if (!quotes.error && (quotes.count ?? 0) > 0) items.push({ key: "orc", icon: FileText, n: quotes.count ?? 0, short: "Sem retorno", title: `${quotes.count} orçamento(s) sem retorno há 3 dias ou mais`, detail: "Consulte o cliente para esclarecer dúvidas", href: "/orcamentos" });

  if (!measurements.error && (measurements.count ?? 0) > 0) items.push({ key: "hoje-med", icon: Ruler, n: measurements.count ?? 0, short: "Medições hoje", title: `${measurements.count} medição(ões) marcada(s) para hoje`, detail: "Confira endereço e horário antes de sair", href: "/medicoes" });
  if (!installs.error && (installs.count ?? 0) > 0) items.push({ key: "hoje-inst", icon: Wrench, n: installs.count ?? 0, short: "Instalações hoje", title: `${installs.count} instalação(ões) marcada(s) para hoje`, detail: "Veja checklist, fotos e endereço", href: "/instalacoes" });
  const waitingCut = ((production.data ?? []) as unknown as Parameters<typeof phaseOf>[0][]).filter((o) => phaseOf(o) === "medidas").length;
  if (waitingCut > 0) items.push({ key: "prod", icon: Factory, n: waitingCut, short: "Medidas ou corte", title: `${waitingCut} ordem(ns) de produção aguardando medidas ou corte`, detail: "Confirme as medidas e libere para corte", href: "/producao" });
  if (toConfirm > 0) items.push({ key: "os-conf", icon: Printer, n: toConfirm, short: "Confirmar impressão", title: `${toConfirm} ordem(ns) de serviço sem confirmar a impressão`, detail: "Confira se saíram da impressora e confirme", href: "/ordens-servico", urgent: true });
  if (toPrint > 0) items.push({ key: "os", icon: Printer, n: toPrint, short: "OS para imprimir", title: `${toPrint} ordem(ns) de serviço para imprimir`, detail: toPrint >= 4 ? "Já dá uma folha A4 completa (4 por folha)" : "Imprima 4 por folha A4", href: "/ordens-servico" });
  // Contas vencidas já aparecem nos avisos logo acima do painel: não repetir aqui.
  // Itens do dia e atrasos antes das demais pendências.
  const order = ["os-conf", "chat", "hoje-med", "hoje-inst", "prod", "med", "os", "orc"];
  items.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));

  return (
    <section aria-label="O que fazer agora" className="pq card mb-6 p-5">
      <h2 className="pq-heading font-semibold">O que fazer agora</h2>
      {items.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-ink/60"><CheckCircle2 className="h-4 w-4 text-green-600" /> Nada urgente no momento. Pendências novas aparecem aqui.</p>
      ) : (
        <ul className="pq-list mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((i) => (
            <li key={i.key}>
              <Link href={i.href} className={cn("pq-item flex h-full items-start gap-3 rounded-xl border p-3 hover:bg-cream", i.urgent ? "border-red-500/40" : "border-sand")} data-urgent={i.urgent ? "true" : undefined}>
                <i.icon className={cn("pq-icon mt-0.5 h-5 w-5 shrink-0", i.urgent ? "text-red-500" : "text-forest")} />
                <span className="pq-text min-w-0 flex-1"><b className="pq-title block text-sm">{i.title}</b><span className="pq-detail text-xs text-ink/60">{i.detail}</span><b className="pq-short">{i.short}</b></span>
                <span className="pq-count" aria-hidden>{i.n}</span>
                <ArrowRight className="pq-arrow mt-1 h-4 w-4 shrink-0 text-ink/40" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
