"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";
import { contractSchema, templateSchema } from "@/lib/contracts-schema";

const TEMPLATE = "/contratos/modelo";
const page = (orderId: string) => `/pedidos/${orderId}/contrato`;
const to = (path: string, kind: "ok" | "erro", message: string): never => redirect(`${path}?${kind}=${encodeURIComponent(message)}`);
const refresh = () => { for (const p of ["/pedidos", "/obras", "/vendas", "/financeiro", "/agenda", "/dashboard"]) revalidatePath(p, "layout"); revalidatePath(TEMPLATE); };

function orderOf(form: FormData) {
  const value = String(form.get("order_id") || "");
  if (!z.uuid().safeParse(value).success) to("/pedidos", "erro", "Pedido inválido.");
  return value;
}
function contractOf(form: FormData, back: string) {
  const value = String(form.get("contract_id") || "");
  if (!z.uuid().safeParse(value).success) to(back, "erro", "Contrato inválido.");
  return value;
}
function payload(form: FormData): unknown {
  try { return JSON.parse(String(form.get("payload") || "")); } catch { return null; }
}
async function run(back: string, fn: string, args: Record<string, unknown>, ok: string) {
  const db = await createClient();
  const { error } = await db.rpc(fn, args);
  if (error) to(back, "erro", friendlyError(error.message) ?? "Não foi possível concluir.");
  refresh();
  to(back, "ok", ok);
}

export async function saveContractTemplate(form: FormData) {
  const parsed = templateSchema.safeParse(payload(form));
  if (!parsed.success) to(TEMPLATE, "erro", "Revise o modelo: há texto longo demais ou campo inválido.");
  await run(TEMPLATE, "save_contract_template", { p_payload: parsed.data }, "Modelo salvo. Vale para os próximos contratos.");
}

export async function saveContractDraft(form: FormData) {
  const orderId = orderOf(form), parsed = contractSchema.safeParse(payload(form));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(" ");
    to(page(orderId), "erro", `Revise o contrato: confira datas, quantidades e valores${field ? ` (${field})` : ""}.`);
  }
  await run(page(orderId), "save_contract", { p_order_id: orderId, p_data: parsed.data }, "Rascunho salvo.");
}

export async function deleteContractDraft(form: FormData) {
  const back = page(orderOf(form));
  await run(back, "delete_contract_draft", { p_contract_id: contractOf(form, back) }, "Rascunho apagado.");
}

const FILES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

export async function signContract(form: FormData) {
  const orderId = orderOf(form), back = page(orderId), id = contractOf(form, back);
  const date = String(form.get("signed_on") || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) to(back, "erro", "Informe a data da assinatura.");
  const file = form.get("file");
  const db = await createClient();
  let path: string | null = null, name: string | null = null;
  if (file instanceof File && file.size > 0) {
    const extension = FILES[file.type];
    if (!extension) to(back, "erro", "Anexe o contrato assinado em PDF, JPG ou PNG.");
    if (file.size > 10 * 1024 * 1024) to(back, "erro", "O arquivo passa de 10 MB.");
    const { data: row } = await db.from("contracts").select("company_id").eq("id", id).eq("order_id", orderId).maybeSingle();
    if (!row) to(back, "erro", "Contrato não encontrado ou sem acesso.");
    path = `${(row as { company_id: string }).company_id}/${orderId}/${id}-${Date.now()}.${extension}`;
    name = file.name;
    const { error } = await db.storage.from("contracts").upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) to(back, "erro", friendlyError(error.message) ?? "Não foi possível enviar o arquivo.");
  }
  const { error } = await db.rpc("sign_contract", { p_contract_id: id, p_signed_on: date, p_path: path, p_name: name });
  if (error) {
    if (path) await db.storage.from("contracts").remove([path]);
    to(back, "erro", friendlyError(error.message) ?? "Não foi possível marcar como assinado.");
  }
  refresh();
  to(back, "ok", path ? "Contrato assinado e arquivo guardado." : "Contrato marcado como assinado, sem arquivo.");
}

export async function unsignContract(form: FormData) {
  const back = page(orderOf(form));
  await run(back, "unsign_contract", { p_contract_id: contractOf(form, back) }, "Assinatura desfeita: o contrato voltou a rascunho.");
}

export async function launchContractInstallments(form: FormData) {
  const back = page(orderOf(form));
  await run(back, "launch_contract_installments", { p_contract_id: contractOf(form, back) }, "Entrada e saldo lançados como parcelas no Financeiro.");
}
