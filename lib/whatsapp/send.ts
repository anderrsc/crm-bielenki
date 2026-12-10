// Envio de texto pelo WhatsApp (Meta oficial ou Evolution). Somente no servidor.
import { decryptSecret } from "@/lib/encrypt";
import { safeExternalUrl } from "@/lib/safe-url";
import { brMobileAlternative, digitsOnly, whatsappTarget } from "@/lib/whatsapp/phone";
import { decideOutbound, logOutboundDecision, redirectNotice, waBlockMode, waTestEnv, waWhitelisted } from "@/lib/whatsapp/guard";
import { randomUUID } from "node:crypto";

export type WhatsAppProvider = "meta" | "evolution";
export type WhatsAppCredentials = {
  provider: WhatsAppProvider;
  phoneNumberId: string;
  metaToken: string;
  evolutionUrl: string;
  evolutionKey: string;
  evolutionInstance: string;
};

const GRAPH_VERSION = () => process.env.WHATSAPP_API_VERSION || "v23.0";
const secret = (value?: unknown) => (typeof value === "string" && value ? decryptSecret(value) : "");
const text = (value?: unknown) => (typeof value === "string" ? value : "");

/** Credenciais a partir da config do agente + variáveis do servidor. */
export function whatsappCredentials(
  agentConfig: Record<string, unknown> | null | undefined,
  opts: { provider?: WhatsAppProvider; phoneNumberId?: string; companyPhoneNumberId?: string | null } = {},
): WhatsAppCredentials {
  const cfg = agentConfig ?? {};
  const evolutionUrl = text(cfg.evolution_api_url) || process.env.EVOLUTION_API_URL || "";
  const evolutionInstance = text(cfg.evolution_instance) || process.env.EVOLUTION_INSTANCE || "";
  const phoneNumberId = opts.phoneNumberId || opts.companyPhoneNumberId || text(cfg.whatsapp_number_id) || process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  const metaToken = secret(cfg.whatsapp_token) || process.env.WHATSAPP_ACCESS_TOKEN || "";
  // Sem canal informado: usa o que estiver configurado (Meta tem preferência).
  const provider: WhatsAppProvider = opts.provider
    ?? (cfg.wpp_provider === "evolution" && evolutionUrl && evolutionInstance ? "evolution"
      : phoneNumberId && metaToken ? "meta" : evolutionUrl && evolutionInstance ? "evolution" : cfg.wpp_provider === "evolution" ? "evolution" : "meta");
  return {
    provider,
    phoneNumberId,
    metaToken,
    evolutionUrl,
    evolutionKey: secret(cfg.evolution_api_key) || process.env.EVOLUTION_API_KEY || "",
    evolutionInstance,
  };
}

export class WhatsAppSendError extends Error {}

/**
 * Trava de homologação (lib/whatsapp/guard.ts): todo envio passa por aqui antes de sair.
 * Em produção devolve o destino como veio. Em teste troca o destino, simula ou recusa.
 */
function guardOutbound(kind: string, to: string): { to: string; notice: string; mockId: string | null; redirected: boolean } {
  const decision = decideOutbound(to);
  logOutboundDecision(decision, kind);
  if (decision.action === "block") throw new WhatsAppSendError("Envio bloqueado no ambiente de teste: este número não está na lista permitida (WA_WHITELIST).");
  if (decision.action === "mock") return { to, notice: "", mockId: `mock-${randomUUID()}`, redirected: false };
  if (decision.action === "redirect") return { to: decision.to, notice: redirectNotice(decision.original), mockId: null, redirected: true };
  return { to: decision.to, notice: "", mockId: null, redirected: false };
}

/** Recibo de leitura, apagar e "não lida" mexem na conversa real: em teste, só em número da whitelist. */
const realChatAllowed = (phone: string) => !waTestEnv() || (waBlockMode() !== "mock" && waWhitelisted(phone));

/** Tempo esgotado / conexão caiu: a mensagem pode ter saído. Não presume falha (nem reenvia). */
export function sendOutcomeUnknown(error: unknown, message = error instanceof Error ? error.message : String(error)) {
  return /timeout|aborted|fetch failed|ECONNRESET|socket|network/i.test(message) || (error instanceof Error && /TimeoutError|AbortError/.test(error.name));
}

/** Envia texto. Devolve o id da mensagem no WhatsApp (quando o provedor informa). */
/** Mensagem citada na resposta (como o "Responder" do WhatsApp). */
export type QuotedMessage = { id: string; fromMe: boolean; text: string };

export async function sendWhatsAppText(c: WhatsAppCredentials, to: string, body: string, opts: { quoted?: QuotedMessage | null } = {}): Promise<string | null> {
  const guard = guardOutbound("text", to);
  if (guard.mockId) return guard.mockId;
  to = guard.to;
  // A mensagem citada pertence à conversa original, não à do número de teste.
  if (guard.redirected) { body = guard.notice + body; opts = { ...opts, quoted: null }; }
  if (c.provider === "evolution") {
    if (!c.evolutionUrl || !c.evolutionInstance) throw new WhatsAppSendError("WhatsApp (Evolution) não configurado.");
    const base = safeExternalUrl(c.evolutionUrl);
    if (!base) throw new WhatsAppSendError("URL da Evolution API inválida: use um endereço HTTPS público.");
    const send = (number: string) => fetch(`${base}/message/sendText/${encodeURIComponent(c.evolutionInstance)}`, {
      redirect: "error",
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { apikey: c.evolutionKey, "Content-Type": "application/json" },
      body: JSON.stringify({ number, text: body,
        ...(opts.quoted ? { quoted: { key: { id: opts.quoted.id, fromMe: opts.quoted.fromMe }, message: { conversation: opts.quoted.text } } } : {}) }),
    });
    let response = await send(to);
    // "Número não existe no WhatsApp": muitos celulares (DDD 47 e outros) estão no WhatsApp
    // sem o 9, ou o cadastro está sem ele. Tenta uma vez com o 9 a mais/a menos.
    if (response.status === 400) {
      const detail = await response.text().catch(() => "");
      const alternative = /"exists"\s*:\s*false/.test(detail) ? brMobileAlternative(digitsOnly(to)) : null;
      if (!alternative) throw new WhatsAppSendError(`Evolution API HTTP 400${/"exists"\s*:\s*false/.test(detail) ? ": este número não tem WhatsApp" : ""}`);
      response = await send(alternative);
      if (response.status === 400) throw new WhatsAppSendError("Este número não tem WhatsApp (tentei com e sem o 9). Confira o telefone no cadastro do cliente.");
    }
    if (!response.ok) throw new WhatsAppSendError(`Evolution API HTTP ${response.status}`);
    const data = await response.json().catch(() => null);
    return data?.key?.id ?? null;
  }

  if (!c.metaToken || !c.phoneNumberId) throw new WhatsAppSendError("WhatsApp (Meta) não configurado: falta o token ou o Phone Number ID.");
  const response = await fetch(`https://graph.facebook.com/${GRAPH_VERSION()}/${c.phoneNumberId}/messages`, {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${c.metaToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body }, ...(opts.quoted ? { context: { message_id: opts.quoted.id } } : {}) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const code = data?.error?.code;
    // 131047: passou de 24h desde a última mensagem do cliente (exige modelo aprovado).
    if (code === 131047) throw new WhatsAppSendError("Passaram 24h desde a última mensagem do cliente: o WhatsApp só deixa enviar modelo aprovado. Peça para o cliente mandar uma mensagem ou use um modelo.");
    throw new WhatsAppSendError(`WhatsApp (Meta): ${data?.error?.message ?? `HTTP ${response.status}`}`);
  }
  return data?.messages?.[0]?.id ?? null;
}

/** Uploads private media directly to the provider. No public permanent download URL. */
export async function sendWhatsAppMedia(c:WhatsAppCredentials,to:string,p:{bytes:Buffer;mime:string;name:string;caption:string;kind:'document'|'image'|'audio'|'video'}):Promise<string|null>{
 const guard=guardOutbound(`media:${p.kind}`,to);
 if(guard.mockId)return guard.mockId;
 to=guard.to;
 if(guard.redirected)p={...p,caption:guard.notice+p.caption};
 if(c.provider==='evolution'){
  const base=safeExternalUrl(c.evolutionUrl);
  if(!base||!c.evolutionInstance||!c.evolutionKey)throw new WhatsAppSendError('WhatsApp (Evolution) não configurado.');
  const response=await fetch(`${base}/message/sendMedia/${encodeURIComponent(c.evolutionInstance)}`,{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(40_000),headers:{apikey:c.evolutionKey,'Content-Type':'application/json'},
   body:JSON.stringify({number:to,mediatype:p.kind,mimetype:p.mime,fileName:p.name,caption:p.kind==='audio'?undefined:p.caption,media:p.bytes.toString('base64')})
  });
  if(!response.ok)throw new WhatsAppSendError(`Evolution API HTTP ${response.status}: arquivo não enviado.`);
  const data=await response.json();if(!data?.key?.id)throw new WhatsAppSendError('O WhatsApp não confirmou o envio do arquivo. Confira a conversa antes de tentar novamente.');
  return data.key.id;
 }
 if(!c.metaToken||!c.phoneNumberId)throw new WhatsAppSendError('WhatsApp (Meta) não configurado.');
 const form=new FormData();form.append('messaging_product','whatsapp');form.append('type',p.mime);
 form.append('file',new Blob([new Uint8Array(p.bytes)],{type:p.mime}),p.name);
 const headers={Authorization:`Bearer ${c.metaToken}`};
 const upload=await fetch(`https://graph.facebook.com/${GRAPH_VERSION()}/${c.phoneNumberId}/media`,{method:'POST',headers,body:form,signal:AbortSignal.timeout(40_000)});
 const media=await upload.json();if(!upload.ok||!media?.id)throw new WhatsAppSendError(media?.error?.message||'Falha ao enviar arquivo ao WhatsApp.');
 const response=await fetch(`https://graph.facebook.com/${GRAPH_VERSION()}/${c.phoneNumberId}/messages`,{
  method:'POST',headers:{...headers,'Content-Type':'application/json'},signal:AbortSignal.timeout(20_000),body:JSON.stringify({messaging_product:'whatsapp',to,type:p.kind,
   [p.kind]:{id:media.id,...(p.kind==='document'?{filename:p.name}:{}),...(p.kind!=='audio'?{caption:p.caption}:{})}})
 });
 const data=await response.json();
 if(!response.ok||!data?.messages?.[0]?.id)throw new WhatsAppSendError(data?.error?.code===131047?'Passaram 24h da última mensagem do cliente. O WhatsApp oficial exige modelo aprovado.':data?.error?.message||'WhatsApp não confirmou o envio do arquivo.');
 return data.messages[0].id;
}

/** Read receipts, never a customer-facing message. */
export async function markWhatsAppRead(c: WhatsAppCredentials, phone: string, ids: string[]) {
  if (!ids.length || !realChatAllowed(phone)) return;
  if (c.provider === "evolution") {
    const base = safeExternalUrl(c.evolutionUrl);
    if (!base || !c.evolutionInstance || !c.evolutionKey) throw new Error("WhatsApp não conectado.");
    const r = await fetch(`${base}/chat/markMessageAsRead/${encodeURIComponent(c.evolutionInstance)}`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { apikey: c.evolutionKey, "Content-Type": "application/json" },
      body: JSON.stringify({ readMessages: ids.map(id => ({ id, fromMe: false, remoteJid: evolutionChatJid(phone) })) }),
    });
    if (!r.ok) throw new Error(`Confirmação de leitura: HTTP ${r.status}`);
  } else {
    for (const id of ids.slice(-1)) {
      const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION()}/${c.phoneNumberId}/messages`, {
        method: "POST", signal: AbortSignal.timeout(8000), headers: { Authorization: `Bearer ${c.metaToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: id }),
      });
      if (!r.ok) throw new Error(`Confirmação de leitura: HTTP ${r.status}`);
    }
  }
}

function evolutionChatJid(phone: string) {
  const target = whatsappTarget(phone);
  if (!target) throw new Error("Contato inválido.");
  return target.endsWith("@lid") ? target : `${target}@s.whatsapp.net`;
}

/** Apaga para todos uma mensagem que o próprio número enviou (Evolution). A Meta oficial não permite. */
export async function deleteWhatsAppMessage(c: WhatsAppCredentials, phone: string, externalId: string): Promise<boolean> {
  if (c.provider !== "evolution" || !realChatAllowed(phone)) return false;
  const base = safeExternalUrl(c.evolutionUrl);
  if (!base || !c.evolutionInstance || !c.evolutionKey) throw new Error("WhatsApp não conectado.");
  const response = await fetch(`${base}/chat/deleteMessageForEveryone/${encodeURIComponent(c.evolutionInstance)}`, {
    method: "DELETE", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { apikey: c.evolutionKey, "Content-Type": "application/json" },
    body: JSON.stringify({ id: externalId, fromMe: true, remoteJid: evolutionChatJid(phone) }),
  });
  if (!response.ok) throw new Error(`Apagar mensagem: HTTP ${response.status}`);
  return true;
}

/** Marca para retorno também no celular; a Meta não oferece esta operação. */
export async function markWhatsAppUnread(c: WhatsAppCredentials, phone: string, externalId?: string | null) {
  if (c.provider !== "evolution" || !realChatAllowed(phone)) return;
  const base = safeExternalUrl(c.evolutionUrl);
  if (!base || !c.evolutionInstance || !c.evolutionKey) throw new Error("WhatsApp não conectado.");
  evolutionChatJid(phone);
  if (!externalId) throw new Error("A última mensagem ainda não está disponível para marcar no WhatsApp.");
  // Usa a chave original: a conversa pode ter sido vinculada a um telefone, mas ter chegado por @lid.
  const originalResponse = await fetch(`${base}/chat/findMessages/${encodeURIComponent(c.evolutionInstance)}`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { apikey: c.evolutionKey, "Content-Type": "application/json" },
    body: JSON.stringify({ where: { key: { id: externalId } }, page: 1, offset: 1 }),
  });
  if (!originalResponse.ok) throw new Error(`Mensagem original: HTTP ${originalResponse.status}`);
  const original = (await originalResponse.json())?.messages?.records?.[0];
  if (original?.key?.id !== externalId || !/^\d+@(lid|s\.whatsapp\.net|c\.us)$/.test(String(original?.key?.remoteJid)) || !(Number(original.messageTimestamp) > 0)) throw new Error("Mensagem original não encontrada no WhatsApp.");
  const response = await fetch(`${base}/chat/markChatUnread/${encodeURIComponent(c.evolutionInstance)}`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { apikey: c.evolutionKey, "Content-Type": "application/json" },
    body: JSON.stringify({ lastMessage: { key: original.key, messageTimestamp: original.messageTimestamp } }),
  });
  if (!response.ok) throw new Error(`Marcação no WhatsApp: HTTP ${response.status}`);
}
