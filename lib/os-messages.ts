// Mensagens do pós-instalação ao cliente. Nada sai sozinho: alguém aprova na tela ou manda a Lia enviar.
import { createClient as createAdmin, type SupabaseClient } from "@supabase/supabase-js";
import { getOrCreateConversation, recordOutbound } from "@/lib/whatsapp/inbox-store";
import { sendOutcomeUnknown, sendWhatsAppText } from "@/lib/whatsapp/send";
import { channelCredentials, defaultChannel } from "@/lib/whatsapp/channels";
import { waDigits } from "@/lib/whatsapp/phone";
import { money } from "@/lib/utils";
import { SYSTEM_TEXT_DEFAULTS, fillTemplate, greeting } from "@/lib/system-texts";

export type OsMessage = { id: string; company_id: string; kind: string; client_name: string; phone: string | null; reference: string; body: string };
export const MESSAGE_KINDS: Record<string, string> = { concluido: "Serviço concluído", nao_concluido: "Não concluído", pagamento: "Dados do pagamento" };

export function osAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createAdmin(url, key, { auth: { persistSession: false } }) : null;
}

export function paymentMessage(p: { client: string; reference: string; amount: number; account: { pix_key: string | null; holder_name: string | null; name: string } | null }, template = SYSTEM_TEXT_DEFAULTS.msg_pagamento) {
  const first = p.client.trim().split(/\s+/)[0];
  const name = first && !/^contato$/i.test(first) ? first : "";
  const pix = p.account?.pix_key ? `Chave Pix: ${p.account.pix_key}${p.account.holder_name ? `\nTitular: ${p.account.holder_name}` : ""}` : "";
  return fillTemplate(template, { saudacao: greeting(name), nome: name, referencia: p.reference, valor: money(p.amount), pix });
}

/** Envia uma mensagem já travada ("enviando") pelo número principal, registra no Atendimento e grava o resultado. */
export async function deliverOsMessage(db: SupabaseClient, message: OsMessage): Promise<string | null> {
  const done = async (error: string | null) => {
    const { error: saveError } = await db.rpc("os_message_result", { p_id: message.id, p_error: error });
    if (saveError) console.error("Pós-instalação: resultado do envio não gravado:", saveError.message);
    return error;
  };
  try {
    const { data: optedOut } = await db.rpc("os_message_client_optout", { p_id: message.id });
    if (optedOut === true) return done("Cliente optou por não receber mensagens automáticas.");
    const phone = waDigits(message.phone);
    if (phone.length < 12) return done("Cliente sem WhatsApp válido no cadastro.");
    const [{ data: cfg }, { data: company }] = await Promise.all([
      db.from("ai_agent_config").select("*").eq("company_id", message.company_id).maybeSingle(),
      db.from("companies").select("whatsapp_phone_number_id").eq("id", message.company_id).maybeSingle(),
    ]);
    const channel = await defaultChannel(db, message.company_id).catch(() => null);
    const credentials = channelCredentials(cfg, channel, { companyPhoneNumberId: company?.whatsapp_phone_number_id });
    let externalId: string | null = null; let failure: string | null = null;
    try { externalId = await sendWhatsAppText(credentials, phone, message.body); }
    catch (error) {
      failure = sendOutcomeUnknown(error) ? "Sem confirmação do WhatsApp: confira a conversa antes de enviar de novo." : error instanceof Error ? error.message : String(error);
    }
    try {
      const conversation = await getOrCreateConversation(db, message.company_id, phone, message.client_name, { aiPaused: true, channelId: channel?.id ?? null });
      await recordOutbound(db, { companyId: message.company_id, conversationId: conversation.id, body: message.body, author: "automacao", senderName: "Pós-instalação", externalId, deliveryStatus: failure ? "falhou" : "enviada", error: failure });
    } catch (error) { console.error("Pós-instalação: falha ao registrar no Atendimento:", error instanceof Error ? error.message : error); }
    return done(failure);
  } catch (error) {
    console.error("Pós-instalação:", error instanceof Error ? error.message : error);
    return done("Não foi possível enviar agora.");
  }
}
