import Link from "next/link";
import { Timeline } from "./timeline";
import { RelatedConversations } from "./related-conversations";
import { OriginBack } from "./origin-memory";
import { CheckCircle2, ClipboardCheck, FileText, Printer, Ruler } from "lucide-react";
import { getRequestClient } from "@/lib/supabase/server";
import { loadSaleWorkspace, type SaleWorkspaceData, type SaleEntry } from "@/lib/sales/workspace";
import { money, shortDate } from "@/lib/utils";
import { StatusBadge } from "./status-badge";
import { PaymentDialog } from "./payment-dialog";
import { SaleCorrection } from "./sale-correction";
import { ConfirmButton } from "./confirm-button";
import { toggleChecklistItem } from "@/app/(crm)/actions";
import { OrderOperationCard } from "./order-operation-card";
import { OrderStageCard } from "./order-stage-card";
import { loadOrderOperation, type OrderOperationData } from "@/lib/order-operation";
import { OrderAluminumCost } from "./aluminum-cost-summary";
import { OrderStockPanel } from "./stock-panels";
import { isEsquadria } from "@/lib/order-os";

export async function SaleDetail({ id, error, received, notice }: { id: string; error?: string; received?: boolean; notice?: string }) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return <MissingSale />;
  const db = await getRequestClient();
  const data = await loadSaleWorkspace(db, id);
  if (!data) return <MissingSale />;
  // Consultas independentes: não bloquear uma na outra.
  const [operation, aluminumCost, correction, conversations, stageCard] = await Promise.all([
    data.order ? loadOrderOperation(db, data.order.id).catch(() => null) : null,
    data.order ? Promise.all([OrderAluminumCost({ orderId: data.order.id }).catch(() => null), OrderStockPanel({ orderId: data.order.id, back: `/vendas/${id}` }).catch(() => null)]).then(([cost, stock]) => cost || stock ? <>{cost}{stock}</> : null) : null,
    SaleCorrection({ saleId: id }),
    data.access["clients:select"] ? RelatedConversations({db,companyId:data.sale.company_id,clientId:data.sale.client_id}).catch(()=>null) : null,
    data.order ? OrderStageCard({ orderId: data.order.id, back: `/vendas/${id}`, pickup: (data.order as { sale_type?: { requires_installation?: boolean | null } | null }).sale_type?.requires_installation === false }).catch(() => null) : null,
  ]);
  return <><SaleWorkspace data={data} error={error} received={received} notice={notice} operation={operation} aluminumCost={aluminumCost} conversations={conversations} stageCard={stageCard} />{correction}</>;
}

export function SaleWorkspace({ data, error, received, notice, operation, aluminumCost, conversations, stageCard }: { data: SaleWorkspaceData; error?: string; received?: boolean; notice?: string; operation?: OrderOperationData | null; aluminumCost?: React.ReactNode; conversations?: React.ReactNode; stageCard?: React.ReactNode }) {
  const { sale, order, quote, entries, checklist, measurements, access, warnings } = data;
  const back = `/vendas/${sale.id}`;
  const pendingEntries = entries.filter(entry => Number(entry.open_amount) > 0 && entry.status !== "cancelado");
  // Em aberto = o que falta nas contas da venda (desconto dado na baixa não fica "devendo").
  const liveEntries = entries.filter(entry => entry.status !== "cancelado");
  const openAmount = liveEntries.length ? liveEntries.reduce((sum, entry) => sum + Number(entry.open_amount || 0), 0) : Number(sale.open_amount);
  const canPay = access["financial_entries:select"] && access["financial_entries:update"] && access["payments:insert"];
  const measurementStep = checklist.find(item => /medidas?\s+conferid[ao]s?/i.test(item.title));
  const hasMeasurements = Boolean(measurementStep || measurements.length);
  const measurementPending = hasMeasurements && measurementStep?.status !== "concluido";
  const nextAction = order?.etapa_acao || order?.next_action;
  const history = [...(operation?.history ?? []),...checklist.filter(item=>item.status==="concluido"&&item.completed_at&&Number.isFinite(Date.parse(item.completed_at))).map(item=>({action:"Etapa concluída",at:item.completed_at!,who:item.executor?.full_name??"Sistema (automático)",detail:item.title}))].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const payment = (entry: SaleEntry, primary = false) => <PaymentDialog entryId={entry.id} openAmount={Number(entry.open_amount)}
    interestAmount={Number(entry.interest_amount ?? 0)} discountAmount={Number(entry.discount_amount ?? 0)}
    installmentCount={Number(entry.installment_count ?? 1)} firstDueDate={entry.first_installment_due_date ?? entry.due_date}
    backHref={back} label="Registrar pagamento" buttonClassName={primary ? "button" : "button-ghost"} />;

  return <div className="mx-auto max-w-6xl space-y-5" data-testid="sale-workspace">
    <OriginBack href="/vendas" label="Voltar às vendas" />
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {received && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">Pagamento registrado. Os saldos da venda e do pedido foram atualizados.</p>}
    {warnings.map(warning => <p role="alert" key={warning} className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">{warning} Atualize a página para tentar novamente.</p>)}
    <section id="topo-venda" className="mh-hero sale-hero scroll-mt-28">
      <div className="sale-hero-top"><div className="min-w-0"><p className="detail-kind">Venda</p><h1 className="mh-greeting">{sale.sale_number}</h1><p className="sale-hero-client">{sale.client?.name ?? "Cliente"}</p></div>{access["financial_entries:select"] && <StatusBadge value={sale.financial_status} />}</div>
      <div className="sale-hero-money">{[["Total da venda", sale.total], ["Recebido", sale.paid_amount], ["Em aberto", openAmount]].filter((_, index) => index === 0 || access["financial_entries:select"]).map(([title, amount], index) => <div className={`sale-money${index === 0 ? " is-total" : ""}`} key={String(title)}><p>{title}</p><p className="num">{money(Number(amount))}</p></div>)}</div>
      <div className="sale-next-action mt-4 rounded-xl border bg-surface p-4">
        <p className="text-xs font-semibold text-ink/60">Próxima ação</p>
        <p className="mt-1 font-semibold text-ink">{nextAction || (measurementPending ? "Conferir medidas" : pendingEntries.length ? "Acompanhar recebimentos" : "Acompanhar pedido")}</p>
        {order?.blocked_reason && <p className="mt-2 text-sm text-amber-800">{order.blocked_reason}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {measurementPending && <a className="button" href="#conferencia-medidas"><Ruler size={16} /> Conferir medidas</a>}
          {!measurementPending && order && <Link className="button" href={`/pedidos/${order.id}`}><ClipboardCheck size={16} /> Acompanhar pedido</Link>}
          {canPay && pendingEntries.length === 1 && payment(pendingEntries[0], !measurementPending && !order)}
          {canPay && pendingEntries.length > 1 && <a className="button-ghost" href="#contas-da-venda">Registrar pagamento</a>}
        </div>
      </div>
      {conversations && <div className="mt-3 flex flex-wrap gap-2">{conversations}</div>}
      <details className="mt-3 rounded-xl border bg-surface p-3">
        <summary className="cursor-pointer text-sm font-semibold text-ink">Mais ações e documentos</summary>
      <nav aria-label="Ações da venda" className="sale-hero-actions">
        {hasMeasurements && !measurementPending && <a className="button-ghost" href="#conferencia-medidas"><Ruler size={16} /> Ver conferência</a>}
        {order && !isEsquadria((order as { sale_type?: { name?: string } | null }).sale_type?.name) && <Link className="button-ghost" href={`/ordens-servico/fabrica/${order.id}`}><Printer size={16} /> Ordem de serviço</Link>}
        {order && <Link className="button-ghost" href={`/pedidos/${order.id}`}><ClipboardCheck size={16} /> Abrir pedido</Link>}
        {order && <Link className="button-ghost" href={`/servicos/novo?pedido=${order.id}`}>Abrir serviço ou manutenção</Link>}
        {quote && <Link className="button-ghost" href={`/orcamentos/${quote.id}`}><FileText size={16} /> Abrir orçamento</Link>}
      </nav>
      </details>
    </section>

    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice.slice(0, 200)}</p>}
    {aluminumCost}
    {stageCard}
    {operation && <OrderOperationCard op={operation.op} people={operation.people} canUpdate={operation.canUpdate} isManager={operation.isManager} back={back} />}
    {history.length > 0 && <details className="card p-5"><summary className="cursor-pointer text-sm font-semibold">Histórico operacional ({history.length})</summary>
      <p className="mt-2 text-xs text-ink/60">Eventos da operação e etapas atualmente concluídas. Não substitui a auditoria completa.</p>
      <Timeline events={history} />
    </details>}
    {order && <section className="card p-5 sm:p-7"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs text-ink/55">Pedido vinculado</p><h2 className="mt-1 text-xl font-semibold">{order.order_number}</h2></div>{order.etapa ? <span className="rounded-full bg-cream px-3 py-1.5 text-xs font-semibold">{order.etapa}</span> : <StatusBadge value={order.operational_status} />}</div>
      {(order.etapa ? order.etapa_acao : order.next_action) && <p className="mt-4 text-sm"><b>Próxima ação:</b> {order.etapa ? order.etapa_acao : order.next_action}</p>}
      {order.blocked_reason && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{order.blocked_reason}</p>}
      {access["order_checklist_items:select"] && <p className="mt-3 text-sm text-ink/55">{checklist.filter(item => item.status === "concluido").length} de {checklist.length} etapas concluídas</p>}
      <Link href={`/pedidos/${order.id}#checklist-operacional`} className="button-ghost mt-4">Acompanhar etapas do pedido</Link>
    </section>}

    {hasMeasurements && <section id="conferencia-medidas" className="card scroll-mt-28 p-5 sm:p-7"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-xl font-semibold"><Ruler size={20} /> Conferência de medidas</h2>{measurementStep && <StatusBadge value={measurementStep.status} />}</div>
      <p className="mt-3 text-sm text-ink/60">Confira as medidas da obra com o orçamento antes de liberar a produção.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        {quote && <Link href={`/orcamentos/${quote.id}`} className="button-ghost">Ver peças e medidas do orçamento</Link>}
        {access["clients:select"] && <Link href={`/clientes/${sale.client_id}/ficha-visita?venda=${sale.id}`} className="button-ghost">Emitir ficha de conferência</Link>}
      </div>
      {measurements.length > 0 && <ul className="mt-5 divide-y">{measurements.map(measurement => <li key={measurement.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-semibold">{measurement.measurement_number || "Medição vinculada"}</p><p className="mt-1 text-xs text-ink/55">{measurement.scheduled_at ? shortDate(measurement.scheduled_at) : "Sem agendamento"}</p></div><StatusBadge value={measurement.status} /><Link href={`/medicoes/${measurement.id}`} className="button-ghost">Abrir medição</Link></li>)}</ul>}
      {measurementStep && order && (access["order_checklist_items:update"] ? <form className="mt-5 border-t pt-5">
        <input type="hidden" name="id" value={measurementStep.id} /><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="status" value={measurementStep.status} /><input type="hidden" name="_back" value={back} />
        <ConfirmButton formAction={toggleChecklistItem} className={measurementStep.status === "concluido" ? "button-ghost" : "button"}
          message={measurementStep.status === "concluido" ? "Reabrir a conferência de medidas deste pedido?" : "Você conferiu as medidas da obra com o orçamento? Confirmar esta etapa do pedido?"}>
          <CheckCircle2 size={16} />{measurementStep.status === "concluido" ? "Reabrir conferência" : "Confirmar medidas conferidas"}
        </ConfirmButton>
      </form> : <p className="mt-5 text-sm text-ink/55">Seu acesso permite consultar esta etapa, mas não alterá-la.</p>)}
    </section>}

    {access["financial_entries:select"] && <section id="contas-da-venda" className="card scroll-mt-28 p-5 sm:p-7"><h2 className="text-xl font-semibold">Contas a receber desta venda</h2>
      {entries.length ? <div className="mt-5 divide-y">{entries.map(entry => <article key={entry.id} className="flex flex-wrap items-center justify-between gap-4 py-4"><div className="min-w-0"><h3 className="font-semibold">{entry.description}</h3><p className="mt-1 text-sm text-ink/55">Vencimento: {shortDate(entry.due_date)} · Recebido: {money(Number(entry.paid_amount))}</p><p className="mt-1 font-semibold">Em aberto: {money(Number(entry.open_amount))}</p></div><StatusBadge value={entry.status} />{canPay && Number(entry.open_amount) > 0 && entry.status !== "cancelado" && (pendingEntries.length === 1 ? <a href="#topo-venda" className="button-ghost">Ir para registrar pagamento</a> : payment(entry))}</article>)}</div> : <p className="mt-4 text-sm text-ink/55">Nenhuma conta a receber disponível para esta venda.</p>}
      {!canPay && pendingEntries.length > 0 && <p className="mt-4 text-sm text-ink/55">Seu acesso não permite registrar pagamentos.</p>}
    </section>}
  </div>;
}
function MissingSale() { return <div className="card mx-auto max-w-2xl p-8"><h1 className="text-2xl font-semibold">Venda não encontrada</h1><p className="mt-2 text-sm text-ink/55">Verifique o endereço e seu acesso à venda.</p><Link className="button-ghost mt-4" href="/vendas">Voltar às vendas</Link></div>; }
