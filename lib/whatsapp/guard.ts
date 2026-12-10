// Trava do WhatsApp fora da produção (homologação/testes). Somente no servidor.
//
// Em produção (WA_ENV ausente ou "production") nada muda. Com qualquer outro valor de WA_ENV:
//   - SAÍDA: só chega a quem está em WA_WHITELIST. O resto é redirecionado para WA_REDIRECT_TO
//     (modo "redirect"), simulado sem enviar (modo "mock") ou recusado (modo "block", o padrão).
//   - ENTRADA: só entram no CRM mensagens de números da whitelist ou de números fictícios
//     (WA_INBOUND_TEST_PREFIXES, padrão "5500": DDD 00 não existe). O número pareado na
//     homologação é pessoal: as conversas reais dele não podem virar dado de teste (LGPD).
import { brMobileAlternative, digitsOnly } from "@/lib/whatsapp/phone";

export type BlockMode = "block" | "redirect" | "mock";
export type SendDecision =
  | { action: "send"; to: string }
  | { action: "redirect"; to: string; original: string }
  | { action: "mock"; original: string }
  | { action: "block"; original: string; reason: string };

type Env = Record<string, string | undefined>;

const list = (value: string | undefined) => (value ?? "").split(",").map((s) => digitsOnly(s)).filter(Boolean);
const normalize = (to: string) => digitsOnly(String(to ?? "").split("@")[0]).replace(/^0+/, "");

/** Ambiente de teste ativo: WA_ENV definido e diferente de "production". */
export function waTestEnv(env: Env = process.env): boolean {
  const value = (env.WA_ENV ?? "").trim().toLowerCase();
  return value !== "" && value !== "production";
}

export function waBlockMode(env: Env = process.env): BlockMode {
  const mode = (env.WA_BLOCK_MODE ?? "").trim().toLowerCase();
  return mode === "redirect" || mode === "mock" ? mode : "block";
}

/** Mesmo número, com ou sem o 9 depois do DDD. */
function inList(numbers: string[], n: string): boolean {
  if (!n) return false;
  const alt = brMobileAlternative(n);
  return numbers.some((w) => w === n || (!!alt && w === alt));
}

export function waWhitelisted(to: string, env: Env = process.env): boolean {
  // Contato "@lid" não é telefone: nunca está na whitelist.
  if (/@lid$/.test(String(to ?? ""))) return false;
  return inList(list(env.WA_WHITELIST), normalize(to));
}

/** O que fazer com um envio para `to`. Em produção, sempre "send" com o destino original. */
export function decideOutbound(to: string, env: Env = process.env): SendDecision {
  if (!waTestEnv(env)) return { action: "send", to };
  const original = /@lid$/.test(String(to ?? "")) ? String(to) : normalize(to);
  const mode = waBlockMode(env);
  if (mode === "mock") return { action: "mock", original };
  if (waWhitelisted(to, env)) return { action: "send", to: original };
  if (mode === "redirect") {
    const target = normalize(env.WA_REDIRECT_TO ?? "");
    // Redirecionar para fora da whitelist seria um vazamento: sem destino seguro, bloqueia.
    if (!target || !inList(list(env.WA_WHITELIST), target)) return { action: "block", original, reason: "redirect-target-not-in-whitelist" };
    return { action: "redirect", to: target, original };
  }
  return { action: "block", original, reason: "not-in-whitelist" };
}

/** Final do número, para o log não guardar o telefone inteiro. */
export const maskPhone = (value: string) => {
  const d = normalize(value);
  return d.length > 4 ? `***${d.slice(-4)}` : "***";
};

/** Uma linha de log por decisão (sem texto da mensagem nem telefone completo). */
export function logOutboundDecision(decision: SendDecision, kind: string, log: (line: string) => void = console.warn) {
  if (decision.action === "send") return;
  const base = `[wa-guard] ${kind} action=${decision.action} original=${maskPhone(decision.original)}`;
  log(decision.action === "redirect" ? `${base} to=${maskPhone(decision.to)}` : decision.action === "block" ? `${base} reason=${decision.reason}` : base);
}

/** Aviso no começo da mensagem redirecionada: quem recebe sabe para quem ela iria. */
export const redirectNotice = (original: string) => `[TESTE] Destino original: ${maskPhone(original)}\n`;

// ── Entrada ──────────────────────────────────────────────────────────────────────────────

/** Em teste, só entram números da whitelist ou fictícios (prefixos de WA_INBOUND_TEST_PREFIXES). */
export function inboundAllowed(phone: string | null | undefined, env: Env = process.env): boolean {
  if (!waTestEnv(env)) return true;
  const raw = String(phone ?? "");
  if (!raw || /@lid$|@g\.us$|@broadcast$|@newsletter$/.test(raw)) return false;
  const n = normalize(raw);
  if (!n) return false;
  const prefixes = env.WA_INBOUND_TEST_PREFIXES === undefined ? ["5500"] : list(env.WA_INBOUND_TEST_PREFIXES);
  return inList(list(env.WA_WHITELIST), n) || prefixes.some((p) => n.startsWith(p));
}

type EvoRecord = { key?: Record<string, unknown> | null; remoteJid?: unknown; id?: unknown; from?: unknown } | null | undefined;

/** Telefone de um registro da Evolution (mensagem, chat ou contato); null se não der para saber. */
export function evolutionRecordPhone(record: EvoRecord): string | null {
  const key = (record?.key ?? {}) as Record<string, unknown>;
  // Mensagem: key.remoteJid. Chat/contato: remoteJid ou id. Ligação: from.
  const jid = String(key.remoteJid ?? record?.remoteJid ?? (typeof record?.from === "string" ? record.from : null) ?? (typeof record?.id === "string" && record.id.includes("@") ? record.id : ""));
  if (/@s\.whatsapp\.net$|@c\.us$/.test(jid)) return jid.split("@")[0];
  if (jid.endsWith("@lid")) {
    const alt = [key.senderPn, key.remoteJidAlt, key.participantPn].find((v) => typeof v === "string" && /@s\.whatsapp\.net$/.test(v));
    return alt ? String(alt).split("@")[0] : null;
  }
  return null;
}

/** Em teste, tira de uma lista de registros da Evolution os que não são de números permitidos. */
export function filterEvolutionRecords<T>(records: T[], env: Env = process.env): T[] {
  if (!waTestEnv(env)) return records;
  return records.filter((r) => inboundAllowed(evolutionRecordPhone(r as EvoRecord), env));
}

const EVOLUTION_CONTENT_EVENT = /^(messages[._]upsert|messages[._]set|contacts[._](upsert|update|set)|chats[._](upsert|update|set)|call)$/i;

/**
 * Filtra o corpo do webhook em ambiente de teste. Devolve o payload (com os registros não
 * permitidos removidos) ou null quando nada pode entrar. Recibos, conexão e QR passam direto.
 */
export function filterInboundPayload<T extends Record<string, any>>(payload: T, env: Env = process.env): T | null {
  if (!waTestEnv(env) || !payload || typeof payload !== "object") return payload;
  const isEvolution = !!(payload.data?.key || payload.event);
  if (isEvolution) {
    if (!EVOLUTION_CONTENT_EVENT.test(String(payload.event ?? ""))) return payload;
    if (Array.isArray(payload.data)) {
      const kept = filterEvolutionRecords(payload.data, env);
      return kept.length ? { ...payload, data: kept } : null;
    }
    return inboundAllowed(evolutionRecordPhone(payload.data), env) ? payload : null;
  }
  // Meta: mensagens têm remetente; status de entrega não trazem conteúdo de terceiros.
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  let hadMessage = false;
  let kept = 0;
  const filtered = entries.map((entry: any) => ({
    ...entry,
    changes: (Array.isArray(entry?.changes) ? entry.changes : []).map((change: any) => {
      const messages = change?.value?.messages;
      if (!Array.isArray(messages)) return change;
      hadMessage = true;
      const ok = messages.filter((m: any) => inboundAllowed(String(m?.from ?? ""), env));
      kept += ok.length;
      return { ...change, value: { ...change.value, messages: ok } };
    }),
  }));
  if (!hadMessage) return payload;
  return kept ? { ...payload, entry: filtered } : null;
}
