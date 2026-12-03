"use server";
// Pós-instalação: aprovar mensagens, registrar a confirmação do cliente e preparar o pagamento.
// O banco só deixa administrador e gerente.
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";
import { deliverOsMessage, osAdmin, paymentMessage, type OsMessage } from "@/lib/os-messages";
import { loadSystemTexts } from "@/lib/system-texts";

const PAGE = "/ordens-servico/pos-instalacao";
const uuid = z.uuid();
const back = (kind: "ok" | "erro", text: string): never => { revalidatePath(PAGE); redirect(`${PAGE}?${kind}=${encodeURIComponent(text.slice(0, 280))}`); };

async function send(ids: string[], bodies: Map<string, string>) {
  const db = await createClient(), admin = osAdmin();
  if (!admin) return { sent: 0, errors: ["Envio pelo WhatsApp não está configurado no servidor."] };
  let sent = 0; const errors: string[] = [];
  for (const id of ids) {
    // A trava devolve vazio se a mensagem já foi enviada (ou está sendo).
    const { data, error } = await db.rpc("os_claim_message", { p_id: id, p_body: bodies.get(id) ?? null });
    if (error) { errors.push(friendlyError(error.message) ?? "Sem permissão."); break; }
    const message = data as (OsMessage & { id: string | null }) | null;
    if (!message?.id) continue;
    const failure = await deliverOsMessage(admin, message);
    if (failure) errors.push(`${message.client_name}: ${failure}`); else sent++;
  }
  return { sent, errors };
}

export async function sendOsMessage(form: FormData) {
  const id = String(form.get("id") ?? ""), body = String(form.get("body") ?? "").trim();
  if (!uuid.safeParse(id).success || !body) back("erro", "Escreva a mensagem antes de enviar.");
  const r = await send([id], new Map([[id, body]]));
  if (r.errors.length) back("erro", r.errors.join(" · "));
  back("ok", r.sent ? "Mensagem enviada ao cliente." : "Essa mensagem já tinha sido enviada.");
}

export async function sendSelectedOsMessages(form: FormData) {
  const ids = [...new Set(form.getAll("ids").map(String))].filter(id => uuid.safeParse(id).success).slice(0, 30);
  if (!ids.length) back("erro", "Marque ao menos uma mensagem.");
  const r = await send(ids, new Map());
  if (r.errors.length) back("erro", `${r.sent} enviada(s). ${r.errors.join(" · ")}`);
  back("ok", `${r.sent} mensagem(ns) enviada(s).`);
}

export async function dismissOsMessage(form: FormData) {
  const db = await createClient();
  const { error } = await db.rpc("os_dismiss_message", { p_id: String(form.get("id") ?? "") });
  back(error ? "erro" : "ok", error ? friendlyError(error.message) ?? "Não foi possível." : "Mensagem descartada. Nada foi enviado.");
}

export async function confirmSatisfaction(form: FormData) {
  const db = await createClient();
  const { data, error } = await db.rpc("os_confirm_satisfaction", { p_closing_id: String(form.get("closing_id") ?? ""), p_without_reply: form.get("without_reply") === "1" });
  if (error) back("erro", friendlyError(error.message) ?? "Não foi possível.");
  back("ok", data === "concluido" ? "Registrado. Como não há saldo, o pedido foi concluído." : "Registrado. Agora está aguardando pagamento.");
}

export async function preparePaymentMessage(form: FormData) {
  const closing = String(form.get("closing_id") ?? ""), account = String(form.get("account_id") ?? "");
  if (!uuid.safeParse(closing).success) back("erro", "Registro inválido.");
  const db = await createClient();
  // O valor vem do banco, não do formulário.
  const { data: board, error } = await db.rpc("os_closing_board");
  const row = ((board ?? []) as { id: string; client_name: string; reference: string; balance: number }[]).find(r => r.id === closing);
  if (error || !row) back("erro", "Acompanhamento não encontrado.");
  const chosen = uuid.safeParse(account).success ? (await db.from("receiving_accounts").select("name,pix_key,holder_name").eq("id", account).maybeSingle()).data : null;
  const body = paymentMessage({ client: row!.client_name, reference: row!.reference, amount: Number(row!.balance), account: chosen }, (await loadSystemTexts(db)).msg_pagamento);
  const added = await db.rpc("os_add_payment_message", { p_closing_id: closing, p_body: body });
  back(added.error ? "erro" : "ok", added.error ? friendlyError(added.error.message) ?? "Não foi possível." : "Mensagem de pagamento pronta para você conferir e enviar.");
}
