// Estágio oficial do pedido (CRM-003/004): linha principal calculada no banco e cancelamento com motivo.
import { getRequestClient } from "@/lib/supabase/server";
import { ConfirmButton } from "@/components/confirm-button";
import { cancelOrder } from "@/app/(crm)/order-operation-actions";

export const ORDER_STAGES: Array<[string, string]> = [
  ["novo", "Novo"], ["aguardando_material", "Aguardando material"], ["liberado_producao", "Liberado para produção"],
  ["em_producao", "Em produção"], ["pronto", "Pronto"], ["em_instalacao", "Em instalação"], ["finalizado", "Finalizado"],
];
const LABEL: Record<string, string> = { ...Object.fromEntries(ORDER_STAGES), cancelado: "Cancelado" };
const LATE = new Set(["em_producao", "pronto", "em_instalacao"]);

export async function OrderStageCard({ orderId, back, pickup = false }: { orderId: string; back: string; pickup?: boolean }) {
  const db = await getRequestClient();
  const [{ data: stage, error }, { data: canUpdate }] = await Promise.all([
    db.rpc("order_stage", { p_order_id: orderId }),
    db.rpc("has_table_access", { resource: "orders", action: "update" }),
  ]);
  // Banco ainda sem a função (migration não aplicada): não mostra nada em vez de quebrar a tela.
  if (error || typeof stage !== "string") return null;
  // Retirada na empresa não passa por instalação.
  const line = pickup ? ORDER_STAGES.filter(([v]) => v !== "em_instalacao") : ORDER_STAGES;
  const index = line.findIndex(([v]) => v === stage);
  const open = stage !== "cancelado" && stage !== "finalizado";
  return <section className="card p-5" aria-label="Estágio do pedido">
    <h2 className="font-semibold">Estágio do pedido: {LABEL[stage] ?? stage}</h2>
    {stage === "cancelado"
      ? <p className="mt-1 text-sm text-ink/70">Pedido cancelado. O motivo e quem cancelou ficam no histórico.</p>
      : <ol className="mt-2 flex flex-wrap gap-1 text-sm" aria-label="Linha do pedido">{line.map(([v, label], i) =>
          <li key={v} aria-current={v === stage ? "step" : undefined} className={`rounded-full px-3 py-1 ${v === stage ? "bg-brand-strong font-semibold text-white" : i < index ? "bg-sand" : "border border-sand text-ink/60"}`}>{label}</li>)}</ol>}
    {open && canUpdate === true && <details className="mt-3">
      <summary className="cursor-pointer text-sm font-semibold">Cancelar pedido</summary>
      <form className="mt-2 grid max-w-xl gap-2">
        <input type="hidden" name="order_id" value={orderId} />
        <input type="hidden" name="_back" value={back} />
        <label className="text-sm">Motivo do cancelamento (obrigatório)
          <textarea name="reason" required minLength={5} maxLength={300} rows={2} className="field mt-1 w-full" placeholder="Ex.: cliente desistiu da obra" /></label>
        <p className="text-xs text-ink/60">{LATE.has(stage)
          ? "A produção já começou: só o gerente ou o administrador consegue cancelar."
          : "Cancela o pedido, a produção, a instalação e as contas a receber em aberto."} Pedido com pagamento recebido só cancela depois do estorno no financeiro.</p>
        <div><ConfirmButton formAction={cancelOrder} className="button-ghost" message="Cancelar este pedido? Isso encerra produção, instalação e contas a receber em aberto.">Cancelar pedido</ConfirmButton></div>
      </form>
    </details>}
  </section>;
}
