// Comandos da Lia para o pós-instalação: /avisar (envia mensagens que aguardam aprovação) e /confirmou.
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliverOsMessage, MESSAGE_KINDS, type OsMessage } from "@/lib/os-messages";
import { fold } from "./parse";

type Plan = { text: string; fields: Record<string, unknown> | null };

/** "envia mensagem para os clientes Ana, João e Maria" → ["ana", "joao", "maria"]. Vazio = nenhum nome. */
export function namesFrom(rest: string): string[] {
  // "o cliente Ana confirmou" e "confirmou o cliente Ana": o nome é o lado que tem alguém.
  const [before, after = ""] = fold(rest).split(/\bconfirmou\b/);
  const side = before.replace(/\b(?:o|a|clientes?|lia)\b/g, "").trim() ? before : after;
  const cleaned = side
    .replace(/^[\s\S]*?\b(?:mensagens|mensagem|avisar|avise|avisa)\b/, "")
    .trim()
    .replace(/^(?:(?:para|pra|pro|ao|aos|que|o|a|os|as|clientes?)\b\s*)+/, "")
    .trim();
  if (/^(todos|todas|tudo|geral)?$/.test(cleaned)) return [];
  return cleaned.split(/\s*(?:,|;|\be\b)\s*/).map(s => s.replace(/^(?:(?:para|pra|pro|ao|o|a|cliente)\b\s*)+/, "").trim()).filter(s => s.length >= 2);
}

/** Todas as palavras ditas precisam aparecer inteiras no nome do cliente ("ana" não é "Mariana"). */
const matches = (client: string, name: string) => { const words = fold(client).split(/[^a-z0-9]+/); return name.split(/\s+/).every(w => words.includes(w)); };

const FILLER = new Set(["de", "da", "do", "das", "dos", "e", "ltda", "me", "sa", "eireli", "epp", "cia"]);
/** Quantas palavras ditas batem com o nome (inteira ou começo com 3+ letras), sem contar "de", "e", "Ltda". */
const score = (client: string, name: string) => {
  const words = fold(client).split(/[^a-z0-9]+/).filter(Boolean);
  return name.split(/\s+/).filter(w => w && !FILLER.has(w)).filter(w => words.some(c => c === w || (w.length >= 3 && c.startsWith(w)))).length;
};
/** Clientes que mais combinam quando o nome não bate exato ("GB Incorporadora de bens" → "Gb Incorporadora e Construtora"). */
function closest(names: string[], name: string): string[] {
  const said = name.split(/\s+/).filter(w => w && !FILLER.has(w)).length;
  const scored = names.map(n => ({ n, s: score(n, name) })).filter(x => x.s > 0 && x.s >= Math.ceil(said / 2));
  const best = Math.max(0, ...scored.map(x => x.s));
  return scored.filter(x => x.s === best).map(x => x.n);
}

/** "GB Incorporadora com nome de Jeferson" → nome do cliente + nome para a saudação. */
export function splitGreetingName(rest: string): { rest: string; greetingName: string | null } {
  const m = /\s+(?:com|usando)\s+(?:o\s+)?nome\s+(?:de\s+|do\s+|da\s+)?([^\n,;]+?)\s*$/i.exec(rest) ?? /\s+chamando\s+(?:de\s+|como\s+|o\s+|a\s+)?([^\n,;]+?)\s*$/i.exec(rest);
  if (!m) return { rest, greetingName: null };
  const name = m[1].trim().replace(/\s+/g, " ").split(" ").map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
  return { rest: rest.slice(0, m.index).trim(), greetingName: name.slice(0, 60) || null };
}

/** Troca o nome da saudação do início ("Olá, Gb!" → "Olá, Jeferson!"). */
export function renameGreeting(body: string, name: string): string {
  const m = /^(Olá|Oi|Bom dia|Boa tarde|Boa noite)(?:,\s*[^!\n]{1,60})?!/i.exec(body);
  return m ? `${m[1]}, ${name}!${body.slice(m[0].length)}` : `Olá, ${name}! ${body}`;
}

export async function prepareNotice(db: SupabaseClient, companyId: string, rest: string): Promise<Plan> {
  const { data, error } = await db.from("os_messages").select("id,kind,client_name,reference,body").eq("company_id", companyId).in("status", ["pendente", "falhou"]).order("created_at").limit(40);
  if (error) return { text: "O pós-instalação ainda não está disponível.", fields: null };
  const pending = (data ?? []) as { id: string; kind: string; client_name: string; reference: string; body: string }[];
  if (!pending.length) return { text: "Não há mensagem aguardando envio.", fields: null };
  const split = splitGreetingName(rest);
  rest = split.rest;
  const names = namesFrom(rest);
  const wantsAll = !names.length && /\btod[oa]s\b/.test(fold(rest));
  if (!names.length && !wantsAll) return { text: `Aguardando envio:\n${pending.map(m => `• ${m.client_name} (${MESSAGE_KINDS[m.kind].toLowerCase()})`).join("\n")}\n\nMande /avisar com os nomes, ou /avisar todos.`, fields: null };
  const chosen = new Map<string, (typeof pending)[number]>(), problems: string[] = [];
  if (wantsAll) pending.forEach(m => chosen.set(m.id, m));
  for (const name of names) {
    let found = pending.filter(m => matches(m.client_name, name));
    // Nome curto ou com palavra trocada: fica com o cliente que mais combina (empate = pergunta).
    if (!found.length) { const near = closest([...new Set(pending.map(m => m.client_name))], name); found = pending.filter(m => near.includes(m.client_name)); }
    const clients = [...new Set(found.map(m => m.client_name))];
    if (!found.length) problems.push(`Não achei mensagem pendente para "${name}".`);
    else if (clients.length > 1) problems.push(`"${name}" pode ser: ${clients.join(", ")}. Mande o nome completo.`);
    else found.forEach(m => chosen.set(m.id, m));
  }
  // Com qualquer dúvida em um nome, nada é preparado: evita mandar para o cliente errado.
  if (problems.length) return { text: problems.join("\n"), fields: null };
  const list = [...chosen.values()];
  if (split.greetingName && list.length !== 1) return { text: "Para trocar o nome da saudação, avise um cliente por vez.", fields: null };
  const body = split.greetingName ? renameGreeting(list[0].body, split.greetingName) : null;
  const detail = list.length === 1 ? `${list[0].client_name} · ${list[0].reference}\n\n${body ?? list[0].body}` : list.map(m => `• ${m.client_name} · ${m.reference} · ${MESSAGE_KINDS[m.kind]}`).join("\n");
  return { text: detail, fields: { message_ids: list.map(m => m.id), ...(body ? { body } : {}) } };
}

export async function sendAfterYes(db: SupabaseClient, companyId: string, profileId: string, ids: string[], body?: string | null): Promise<string> {
  const sent: string[] = [], failed: string[] = [];
  for (const id of ids) {
    // Texto editado (nome da saudação) só vale quando é um cliente só.
    const { data, error } = await db.rpc("os_lia_claim_message", { p_company: companyId, p_profile: profileId, p_id: id, ...(body && ids.length === 1 ? { p_body: body } : {}) });
    if (error) { failed.push("não consegui preparar uma das mensagens"); continue; }
    const message = data as (OsMessage & { id: string | null }) | null;
    if (!message?.id) continue; // já enviada pela tela
    const failure = await deliverOsMessage(db, message);
    if (failure) failed.push(`${message.client_name}: ${failure}`); else sent.push(message.client_name);
  }
  if (!sent.length && !failed.length) return "Essas mensagens já tinham sido enviadas.";
  return [sent.length ? `✅ Enviado para: ${sent.join(", ")}.` : "", failed.length ? `❌ Não enviado:\n${failed.join("\n")}` : ""].filter(Boolean).join("\n");
}

export async function prepareConfirmed(db: SupabaseClient, companyId: string, rest: string): Promise<Plan> {
  const { data, error } = await db.from("os_closings").select("id,order:orders(order_number,client:clients(name)),service:service_orders(service_number,client:clients(name))")
    .eq("company_id", companyId).eq("stage", "aguardando_confirmacao").limit(100);
  if (error) return { text: "O pós-instalação ainda não está disponível.", fields: null };
  type Row = { id: string; order: { order_number: string; client: { name: string } | null } | null; service: { service_number: string; client: { name: string } | null } | null };
  const waiting = ((data ?? []) as unknown as Row[]).map(r => ({ id: r.id, name: r.order?.client?.name ?? r.service?.client?.name ?? "Cliente", number: r.order?.order_number ?? r.service?.service_number ?? "" }));
  if (!waiting.length) return { text: "Nenhum cliente aguardando confirmação.", fields: null };
  const name = namesFrom(rest)[0];
  const found = name ? waiting.filter(w => matches(w.name, name)) : [];
  if (found.length !== 1) return { text: `${found.length ? "Há mais de um. Diga o nome completo" : "Diga qual cliente confirmou"}:\n${(found.length ? found : waiting).map(w => `• ${w.name} (${w.number})`).join("\n")}`, fields: null };
  return { text: `${found[0].name} · ${found[0].number}`, fields: { closing_id: found[0].id, cliente: found[0].name } };
}

export async function confirmAfterYes(db: SupabaseClient, companyId: string, profileId: string, closingId: string, client: string): Promise<string> {
  const { data, error } = await db.rpc("os_lia_confirm", { p_company: companyId, p_profile: profileId, p_closing_id: closingId });
  if (error) throw new Error(error.message);
  return data === "concluido" ? `✅ ${client} confirmou. Sem saldo em aberto: concluído.` : `✅ ${client} confirmou. Agora está aguardando pagamento (veja em Pós-instalação).`;
}
