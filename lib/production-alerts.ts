// Fila de avisos de produção. Apenas o agendador autenticado com service_role consome.
import type { SupabaseClient } from "@supabase/supabase-js";
import { channelCredentials, defaultChannel } from "@/lib/whatsapp/channels";
import { sendOutcomeUnknown, sendWhatsAppText } from "@/lib/whatsapp/send";

export function productionAlertFailure(error: unknown, attempts: number) {
  const msg = error instanceof Error ? error.message : String(error);
  // Falhas ambíguas podem ter sido aceitas pelo provedor. Não repetir automaticamente.
  if (sendOutcomeUnknown(error) || /HTTP 5\d\d/.test(msg)) return { state: "unknown", last_error: "Resultado do envio não confirmado" };
  if (attempts < 4) return { state: "pending", last_error: "Envio recusado; nova tentativa programada", available_at: new Date(Date.now() + attempts * 120_000).toISOString() };
  return { state: "failed", last_error: "Limite de tentativas atingido" };
}

/** Consome no máximo um envio por rodada para não comprometer o watchdog do WhatsApp. */
export async function runProductionAlerts(db: SupabaseClient, deadline: number) {
  const stale = new Date(Date.now() - 5 * 60_000).toISOString();
  // Um processo que caiu pode ter enviado antes de gravar a confirmação.
  const recovered = await db.from("production_whatsapp_outbox").update({ state: "unknown", last_error: "Envio interrompido; confirmação necessária" })
    .eq("state", "sending").lt("claimed_at", stale);
  if (recovered.error) {
    if (!/PGRST205|42P01/.test(recovered.error.code ?? "")) console.error("Fila de produção indisponível", recovered.error.code);
    return;
  }
  if (Date.now() > deadline - 25000) return;
  const { data: jobs, error } = await db.from("production_whatsapp_outbox")
    .select("id,company_id,order_id,phone,message,attempts").eq("state", "pending")
    .lte("available_at", new Date().toISOString()).order("available_at").order("id").limit(1);
  if (error) throw error;
  for (const job of jobs ?? []) {
    const attempts = Number(job.attempts) + 1;
    const claim = await db.from("production_whatsapp_outbox").update({ state: "sending", attempts, claimed_at: new Date().toISOString() })
      .eq("id", job.id).eq("state", "pending").eq("attempts", job.attempts).select("id");
    if (claim.error) throw claim.error;
    if (!claim.data?.length) continue;
    const finish = async (values: Record<string, unknown>) => {
      const result = await db.from("production_whatsapp_outbox").update(values).eq("id", job.id).eq("state", "sending").eq("attempts", attempts);
      if (result.error) throw result.error;
    };
    let outcome: Record<string, unknown>;
    try {
      const [recipient, order, cfg, company, channel] = await Promise.all([
        db.from("os_alert_phones").select("id").eq("company_id", job.company_id).eq("phone", job.phone).eq("active", true).maybeSingle(),
        db.from("orders").select("operational_status").eq("id", job.order_id).eq("company_id", job.company_id).maybeSingle(),
        db.from("ai_agent_config").select("*").eq("company_id", job.company_id).maybeSingle(),
        db.from("companies").select("whatsapp_phone_number_id").eq("id", job.company_id).maybeSingle(),
        defaultChannel(db, job.company_id),
      ]);
      if (recipient.error || order.error || cfg.error || company.error) throw new Error("Consulta de configuração indisponível");
      if (!recipient.data || !order.data || order.data.operational_status === "cancelado") {
        outcome = { state: "cancelled", last_error: "Destinatário inativo ou pedido cancelado" };
      } else {
        const credentials = channelCredentials(cfg.data, channel, { companyPhoneNumberId: company.data?.whatsapp_phone_number_id });
        const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
        const message = [job.message, site ? `${site}/pedidos/${job.order_id}` : ""].filter(Boolean).join("\n");
        const id = await sendWhatsAppText(credentials, job.phone, message);
        outcome = id ? { state: "sent", sent_at: new Date().toISOString(), provider_id: id, last_error: null }
          : { state: "unknown", last_error: "Provedor não retornou identificador" };
      }
    } catch (e) { outcome = productionAlertFailure(e, attempts); }
    // Não transformar uma falha de gravação após o envio em uma segunda tentativa.
    await finish(outcome);
  }
}
