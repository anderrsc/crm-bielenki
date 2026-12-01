// Grava conversas e mensagens do WhatsApp para a tela de Atendimento.
// Funciona com o cliente do Supabase do webhook (service role) ou do usuário.
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanContactName, digitsOnly, phoneKey, samePhone } from "@/lib/whatsapp/phone";

export type MessageAuthor = "cliente" | "ana" | "equipe" | "automacao";
export type InboxConversation = { id: string; client_id: string | null; ai_paused: boolean; unread_count: number; contact_name?: string | null; generation?: string; channel_id?: string | null };

const preview = (body: string) => body.replace(/^\*[^*\n]{1,40}:\*\s*\n?/, "").replace(/\s+/g, " ").trim().slice(0, 120);

/** Cliente do cadastro com o mesmo telefone (DDD + 8 últimos dígitos). */
export async function findClientByPhone(db: SupabaseClient, companyId: string, phone: string): Promise<{ id: string; name: string } | null> {
  // Contato "@lid" nao tem numero: nao da para achar cliente pelo telefone.
  if (/@lid$/.test(phone)) return null;
  const last4 = digitsOnly(phone).slice(-4);
  if (last4.length < 4) return null;
  const { data } = await db.from("clients")
    .select("id,name,phone,whatsapp")
    .eq("company_id", companyId)
    .or(`phone.ilike.%${last4},whatsapp.ilike.%${last4}`)
    .limit(50);
  const hit = (data ?? []).find((c: { phone?: string | null; whatsapp?: string | null }) => samePhone(c.phone, phone) || samePhone(c.whatsapp, phone));
  return hit ? { id: hit.id, name: hit.name } : null;
}

/**
 * Liga sozinho as conversas sem cliente ao cadastro com o mesmo telefone/WhatsApp.
 * Roda ao abrir o Atendimento: cliente cadastrado ou editado depois já aparece ligado.
 */
export async function autoLinkClients(db: SupabaseClient, companyId: string): Promise<number> {
  const [{ data: convs }, { data: clients }] = await Promise.all([
    db.from("conversations").select("id,phone,external_id").eq("company_id", companyId).eq("channel", "whatsapp").is("client_id", null).limit(3000),
    db.from("clients").select("id,phone,whatsapp").eq("company_id", companyId).limit(10000),
  ]);
  if (!convs?.length || !clients?.length) return 0;
  const byKey = new Map<string, string>();
  for (const c of clients as Array<{ id: string; phone: string | null; whatsapp: string | null }>) {
    for (const v of [c.whatsapp, c.phone]) {
      const k = phoneKey(v);
      if (k.length >= 10 && !byKey.has(k)) byKey.set(k, c.id);
    }
  }
  const links = (convs as Array<{ id: string; phone: string | null; external_id: string | null }>)
    .filter((c) => !/@lid$/.test(c.phone || c.external_id || ""))
    .map((c) => ({ id: c.id, client: byKey.get(phoneKey(c.phone || c.external_id)) }))
    .filter((l): l is { id: string; client: string } => !!l.client);
  for (let i = 0; i < links.length; i += 25) {
    await Promise.all(links.slice(i, i + 25).map((l) => db.from("conversations").update({ client_id: l.client }).eq("id", l.id).is("client_id", null)));
  }
  return links.length;
}

/** O mesmo celular brasileiro com e sem o 9 depois do DDD (só números puros, não "@lid"). */
export function brPhoneVariants(phone: string): string[] {
  if (!/^\d+$/.test(phone)) return [phone];
  const with9 = /^55(\d{2})9(\d{8})$/.exec(phone);
  if (with9) return [phone, `55${with9[1]}${with9[2]}`];
  const without9 = /^55(\d{2})([6-9]\d{7})$/.exec(phone);
  if (without9) return [phone, `55${without9[1]}9${without9[2]}`];
  return [phone];
}

export async function getOrCreateConversation(db: SupabaseClient, companyId: string, phone: string, contactName?: string | null, opts: { aiPaused?: boolean; retried?: boolean; channelId?: string | null } = {}): Promise<InboxConversation> {
  // Conversa = empresa + número da empresa (canal) + contato. Sem canal informado,
  // vale o canal padrão (o banco preenche); conversas antigas sem canal são adotadas.
  // Celular com e sem o 9 é o mesmo contato (o WhatsApp costuma mandar sem o 9 no DDD 47).
  const variants = brPhoneVariants(phone);
  let q = db.from("conversations")
    .select("id,client_id,ai_paused,unread_count,contact_name,channel_id,external_id")
    .eq("company_id", companyId).eq("channel", "whatsapp");
  q = variants.length > 1 ? q.in("external_id", variants) : q.eq("external_id", phone);
  if (opts.channelId) q = q.or(`channel_id.eq.${opts.channelId},channel_id.is.null`);
  const { data: rows } = await q.order("created_at", { ascending: false }).limit(5);
  const list = ((rows ?? []) as Array<{ id: string; client_id: string | null; ai_paused: boolean | null; unread_count: number | null; contact_name: string | null; channel_id: string | null; external_id?: string | null }>)
    .sort((a, b) => Number(a.external_id !== phone) - Number(b.external_id !== phone));
  const found = opts.channelId ? (list.find((r) => r.channel_id === opts.channelId) ?? list.find((r) => !r.channel_id)) : list[0];
  if (found) {
    if (opts.channelId && !found.channel_id) {
      await db.from("conversations").update({ channel_id: opts.channelId }).eq("id", found.id).is("channel_id", null);
      found.channel_id = opts.channelId;
    }
    if (!found.client_id) {
      const client = await findClientByPhone(db, companyId, phone);
      if (client) {
        await db.from("conversations").update({ client_id: client.id }).eq("id", found.id);
        found.client_id = client.id;
      }
    }
    return { id: found.id, client_id: found.client_id, ai_paused: !!found.ai_paused, unread_count: found.unread_count ?? 0, contact_name: cleanContactName(found.contact_name), channel_id: found.channel_id };
  }
  const client = await findClientByPhone(db, companyId, phone);
  const { data: created, error } = await db.from("conversations").insert({
    company_id: companyId, channel: "whatsapp", external_id: phone, phone,
    contact_name: cleanContactName(contactName), client_id: client?.id ?? null, status: "aberta",
    ...(opts.channelId ? { channel_id: opts.channelId } : {}),
    ...(opts.aiPaused ? { ai_paused: true } : {}),
  }).select("id,client_id,ai_paused,unread_count,contact_name,channel_id").single();
  // Outra mensagem do mesmo contato criou a conversa ao mesmo tempo: usa a dela.
  if (error?.code === "23505" && !opts.retried) return getOrCreateConversation(db, companyId, phone, contactName, { ...opts, retried: true });
  if (error || !created) throw new Error(`Conversa não criada: ${error?.message}`);
  return { id: created.id, client_id: created.client_id, ai_paused: !!created.ai_paused, unread_count: 0, contact_name: cleanContactName(created.contact_name), channel_id: created.channel_id ?? null };
}

/** Mensagem do cliente. Devolve null se já tinha sido gravada (reenvio do provedor). */
export async function recordInbound(db: SupabaseClient, p: {
  companyId: string; phone: string; contactName?: string | null; body: string; externalId?: string | null; at?: string; historical?: boolean; channelId?: string | null;
}): Promise<InboxConversation | null> {
  const conversation = await getOrCreateConversation(db, p.companyId, p.phone, p.contactName, { channelId: p.channelId });
  const at = p.at ?? new Date().toISOString();
  const { error } = await db.from("messages").insert({
    company_id: p.companyId, conversation_id: conversation.id, channel_id:conversation.channel_id??null, direction: "inbound", author: "cliente",
    sender_name: p.contactName || null, body: p.body, external_id: p.externalId || null, sent_at: at,
  });
  if (error?.code === "23505") {
    // Reenvio. Se a primeira tentativa gravou a mensagem mas caiu antes de contar (o provedor
    // reenviou por causa do erro), termina o que faltou em vez de descartar.
    const { data: conv } = await db.from("conversations").select("last_inbound_at").eq("id", conversation.id).maybeSingle();
    const counted = conv?.last_inbound_at && new Date(conv.last_inbound_at as string).getTime() >= new Date(at).getTime();
    if (counted || p.historical) return null;
  } else if (error) throw new Error(`Mensagem não gravada: ${error.message}`);
  const generation = crypto.randomUUID();
  const { error: counterError } = await db.rpc("inbox_receive", {
    p_id: conversation.id, p_company: p.companyId, p_at: at, p_preview: preview(p.body),
    p_generation: generation, p_historical: !!p.historical,
  });
  if (counterError) throw new Error(`Contagem não atualizada: ${counterError.message}`);
  conversation.generation = generation;
  conversation.unread_count += p.historical ? 0 : 1;
  return conversation;
}

export async function recordOutbound(db: SupabaseClient, p: {
  companyId: string; conversationId: string; body: string; author: MessageAuthor; senderName?: string | null;
  sentBy?: string | null; externalId?: string | null; deliveryStatus?: "enviada" | "falhou" | "desconhecido"; error?: string | null; sentAt?: string;
}) {
  const at = p.sentAt ?? new Date().toISOString();
  const { data, error } = await db.from("messages").insert({
    company_id: p.companyId, conversation_id: p.conversationId, direction: "outbound", author: p.author,
    sender_name: p.senderName || null, sent_by: p.sentBy || null, body: p.body, external_id: p.externalId || null,
    delivery_status: p.deliveryStatus ?? "enviada", error_message: p.error || null, sent_at: at,
  }).select("id").single();
  if (error) throw new Error(`Mensagem não gravada: ${error.message}`);
  await db.from("conversations").update({ last_message_at: at, last_message_preview: preview(p.body), updated_at: new Date().toISOString() })
    .eq("id", p.conversationId).eq("company_id", p.companyId).or(`last_message_at.is.null,last_message_at.lte.${at}`);
  return data.id as string;
}
