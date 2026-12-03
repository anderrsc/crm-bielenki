"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";
import { safeBack, q } from "@/lib/back-url";
import { parseNumbers } from "@/lib/work-trail";

const changesSchema = z.array(z.object({
  stage: z.string().regex(/^[a-z_]{3,30}$/),
  action: z.enum(["concluir", "pular", "reabrir", "andamento", "aguardar"]),
  reason: z.enum(["alvenaria", "cliente", "fornecedor", "outro"]).optional(),
  note: z.string().max(300).optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
})).min(1).max(13);

function target(form: FormData) {
  const back = safeBack(form.get("_back"), "/obras");
  return /^\/(pedidos|obras)(\/|$|\?)/.test(back) ? back : "/obras";
}
function refresh() { for (const p of ["/obras", "/pedidos", "/producao", "/agenda", "/vendas", "/dashboard"]) revalidatePath(p, "layout"); }
const order = (form: FormData) => {
  const value = String(form.get("order_id") || "");
  if (!z.uuid().safeParse(value).success) redirect(`${q(target(form))}erro=Pedido+inválido`);
  return value;
};
async function run(form: FormData, fn: string, args: Record<string, unknown>, ok: string) {
  const back = target(form);
  const db = await createClient();
  const { error } = await db.rpc(fn, args);
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(friendlyError(error.message) ?? "Não foi possível concluir.")}#checklist-operacional`);
  refresh();
  redirect(`${q(back)}ok=${encodeURIComponent(ok)}#checklist-operacional`);
}

export async function setWorkStages(form: FormData) {
  const orderId = order(form);
  let raw: unknown;
  try {
    // O formulário de "aguardando" manda os campos soltos; os demais mandam a lista pronta.
    raw = form.get("reason")
      ? [{ stage: String(form.get("stage")), action: "aguardar", reason: String(form.get("reason")), note: String(form.get("note") || ""), until: String(form.get("until") || "") }]
      : JSON.parse(String(form.get("changes") || "[]"));
  } catch { raw = null; }
  const changes = changesSchema.safeParse(raw);
  if (!changes.success) redirect(`${q(target(form))}erro=${encodeURIComponent("Escolha as etapas e a ação.")}#checklist-operacional`);
  await run(form, "set_work_stages", { p_order_id: orderId, p_changes: changes.data }, changes.data.length === 1 ? "Etapa atualizada." : `${changes.data.length} etapas atualizadas.`);
}

export async function saveWvetroNumbers(form: FormData) {
  const orderId = order(form);
  await run(form, "set_wvetro_numbers", {
    p_order_id: orderId, p_number: String(form.get("number") || "").trim().slice(0, 30),
    p_previous: parseNumbers(String(form.get("previous") || "")).slice(0, 20),
  }, "Número WVetro salvo.");
}
