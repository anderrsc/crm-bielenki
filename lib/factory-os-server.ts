// Parte da página do QR que roda só no servidor: usa a chave de serviço, porque quem escaneia não faz login.
import { createClient as createAdmin } from "@supabase/supabase-js";
import { sendWhatsAppText } from "@/lib/whatsapp/send";
import { channelCredentials, defaultChannel } from "@/lib/whatsapp/channels";
import { ISSUE_KINDS, type FactoryState } from "@/lib/factory-os";

export function factoryAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createAdmin(url, key, { auth: { persistSession: false } }) : null;
}

export const validToken = (token: string) => /^[0-9a-f]{64}$/.test(token);

/** Mensagem para o celular. Erros de regra vêm do banco já em português. */
export function qrErrorText(message: string) {
  if (message.includes("LINK_INVALIDO")) return "Este QR code não vale mais. Peça uma OS nova no escritório.";
  if (message.includes("LINK_EXPIRADO")) return "Este pedido já foi concluído e o link expirou.";
  if (/function|relation|column|schema|fetch failed|timeout|violates|syntax|uuid/i.test(message)) {
    console.error("OS por QR:", message.slice(0, 400));
    return "Não foi possível concluir agora. Tente de novo ou avise o escritório.";
  }
  return message;
}

export async function loadQrState(token: string): Promise<{ state: (FactoryState & { company_id: string }) | null; error: string | null; retry?: boolean }> {
  const db = factoryAdmin();
  if (!db || !validToken(token)) return { state: null, error: qrErrorText("LINK_INVALIDO") };
  const { data, error } = await db.rpc("factory_qr_state", { p_token: token });
  if (error || !data) return { state: null, error: qrErrorText(error?.message ?? "LINK_INVALIDO"), retry: Boolean(error && error.code !== "P0001") };
  return { state: data as FactoryState & { company_id: string }, error: null };
}

/** Avisa no WhatsApp os números escolhidos. O aviso dentro do sistema já foi gravado pelo banco. */
export async function alertFactoryIssue(state: FactoryState & { company_id: string }, issue: { worker: string; kind: string; description: string; photos: number }) {
  const db = factoryAdmin();
  if (!db) return;
  const { data: phones } = await db.from("os_alert_phones").select("phone").eq("company_id", state.company_id).eq("active", true);
  if (!phones?.length) return;
  const [{ data: cfg }, { data: company }, channel] = await Promise.all([
    db.from("ai_agent_config").select("*").eq("company_id", state.company_id).maybeSingle(),
    db.from("companies").select("whatsapp_phone_number_id").eq("id", state.company_id).maybeSingle(),
    defaultChannel(db, state.company_id).catch(() => null),
  ]);
  const credentials = channelCredentials(cfg, channel, { companyPhoneNumberId: company?.whatsapp_phone_number_id });
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const body = [
    `⚠️ Problema na produção — ${state.order.number}`,
    `Cliente: ${state.client.name}`,
    `${ISSUE_KINDS[issue.kind] ?? issue.kind}, avisado por ${issue.worker}`,
    issue.description ? `“${issue.description}”` : "",
    issue.photos ? `Fotos: ${issue.photos}` : "",
    site ? `${site}/ordens-servico/fabrica/${state.order.id}` : "",
  ].filter(Boolean).join("\n");
  for (const { phone } of phones) {
    try { await sendWhatsAppText(credentials, String(phone), body); }
    catch (error) { console.error("Aviso de problema na produção não enviado:", error instanceof Error ? error.message : error); }
  }
}
