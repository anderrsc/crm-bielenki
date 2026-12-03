import type { SupabaseClient } from "@supabase/supabase-js";
import { describeChanges, situationOf, type SituationKey, type WorkStage } from "@/lib/work-trail";

const STAGE_COLUMNS = "stage_key,title,sort_order,status,skipped,state_source,completed_at,waiting_reason,waiting_note,waiting_until";

export type WorkTrailData = {
  orderId: string; orderNumber: string; wvetroNumber: string | null; wvetroPrevious: string[];
  stages: WorkStage[]; paid: number | null; missingMaterial: boolean; canUpdate: boolean; canEditNumber: boolean; canContract?: boolean;
  previous: { titulo: string; status: string; concluido_em?: string | null }[];
  history: { action: string; at: string; who: string | null; detail: string | null }[];
};

/** Trilha de um pedido; null quando o pedido não usa trilha (calhas) ou o banco ainda não a tem. */
export async function loadWorkTrail(db: SupabaseClient, orderId: string): Promise<WorkTrailData | null> {
  const items = await db.from("order_checklist_items").select(`${STAGE_COLUMNS},completed_by_profile:profiles!order_checklist_items_completed_by_fkey(full_name)`)
    .eq("order_id", orderId).not("stage_key", "is", null).order("sort_order");
  if (items.error || !items.data?.length) return null;
  const [order, list, logs, production, itemUpdate, orderUpdate, finance] = await Promise.all([
    db.from("orders").select("order_number,wvetro_number,wvetro_previous_numbers,sale:sales(paid_amount)").eq("id", orderId).maybeSingle(),
    db.from("order_checklists").select("previous_items").eq("order_id", orderId).maybeSingle(),
    db.from("audit_logs").select("action,created_at,new_data,profile:profiles(full_name)").eq("table_name", "order_operations").eq("record_id", orderId)
      .in("action", ["ETAPAS_OBRA", "NUMERO_WVETRO"]).order("created_at", { ascending: false }).limit(20),
    db.from("production_orders").select("materials:production_materials(required,required_quantity,received_quantity)").eq("order_id", orderId).neq("status", "cancelado"),
    db.rpc("has_table_access", { resource: "order_checklist_items", action: "update" }),
    db.rpc("has_table_access", { resource: "orders", action: "update" }),
    db.rpc("has_table_access", { resource: "financial_entries", action: "select" }),
  ]);
  const info = order.data as unknown as { order_number: string; wvetro_number: string | null; wvetro_previous_numbers: string[] | null; sale: { paid_amount: number } | null } | null;
  const materials = ((production.data ?? []) as unknown as { materials: { required: boolean; required_quantity: number; received_quantity: number | null }[] | null }[])
    .flatMap((p) => p.materials ?? []);
  return {
    orderId, orderNumber: info?.order_number ?? "", wvetroNumber: info?.wvetro_number ?? null, wvetroPrevious: info?.wvetro_previous_numbers ?? [],
    stages: (items.data as unknown as (WorkStage & { completed_by_profile: { full_name?: string } | null })[])
      .map(({ completed_by_profile, ...s }) => ({ ...s, completed_by_name: completed_by_profile?.full_name ?? null })),
    paid: info?.sale ? Number(info.sale.paid_amount) : null,
    missingMaterial: materials.some((m) => m.required && Number(m.received_quantity ?? 0) < Number(m.required_quantity)),
    canUpdate: itemUpdate.data === true || orderUpdate.data === true, canEditNumber: orderUpdate.data === true, canContract: finance.data === true,
    previous: ((list.data as { previous_items?: WorkTrailData["previous"] | null } | null)?.previous_items) ?? [],
    history: ((logs.data ?? []) as unknown as { action: string; created_at: string; new_data: Record<string, unknown> | null; profile: { full_name?: string } | null }[]).map((l) => ({
      action: l.action === "NUMERO_WVETRO" ? "Atualizou o número WVetro" : "Marcou etapas", at: l.created_at, who: l.profile?.full_name ?? null,
      detail: l.action === "NUMERO_WVETRO" ? (String(l.new_data?.numero ?? "") || "sem número") : describeChanges(l.new_data?.mudancas),
    })),
  };
}

export type WorkSummary = {
  id: string; orderNumber: string; saleId: string | null; client: string; place: string; type: string;
  wvetroNumber: string | null; wvetroPrevious: string[]; situation: SituationKey; stages: WorkStage[];
};

/** Obras em aberto que estão na trilha. */
export async function loadOpenWorks(db: SupabaseClient): Promise<{ works: WorkSummary[]; error: boolean }> {
  const result = await db.from("orders")
    .select(`id,order_number,sale_id,installation_status,wvetro_number,wvetro_previous_numbers,client:clients(name,neighborhood,city),sale_type:sale_types(name),stages:order_checklist_items!inner(${STAGE_COLUMNS})`)
    .not("operational_status", "in", "(finalizado,cancelado)").not("stages.stage_key", "is", null)
    .order("created_at", { ascending: false }).limit(300);
  if (result.error) return { works: [], error: true };
  const rows = (result.data ?? []) as unknown as {
    id: string; order_number: string; sale_id: string | null; installation_status: string; wvetro_number: string | null; wvetro_previous_numbers: string[] | null;
    client: { name?: string; neighborhood?: string | null; city?: string | null } | null; sale_type: { name?: string } | null; stages: WorkStage[];
  }[];
  const events = rows.length
    ? await db.from("operational_events").select("order_id").eq("event_type", "instalacao").not("status", "in", "(concluido,cancelado)").in("order_id", rows.map((r) => r.id))
    : { data: [] };
  const scheduled = new Set(((events.data ?? []) as { order_id: string }[]).map((e) => e.order_id));
  return {
    error: false,
    works: rows.map((r) => {
      const stages = [...r.stages].sort((a, b) => a.sort_order - b.sort_order);
      const installationScheduled = scheduled.has(r.id) || r.installation_status === "agendada" || r.installation_status === "em_andamento";
      return {
        id: r.id, orderNumber: r.order_number, saleId: r.sale_id, client: r.client?.name ?? "Cliente",
        place: [r.client?.neighborhood, r.client?.city].filter(Boolean).join(" · "), type: r.sale_type?.name ?? "",
        wvetroNumber: r.wvetro_number, wvetroPrevious: r.wvetro_previous_numbers ?? [], stages,
        situation: situationOf(stages, { installationScheduled }),
      };
    }),
  };
}
