"use server";
// CRM-001: administrador liga "mostrar testes" e marca clientes/orçamentos como teste. A permissão é conferida no banco.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";

const PAGE = "/configuracoes/testes";

export async function setShowTests(formData: FormData) {
  const db = await createClient();
  const { error } = await db.rpc("set_show_tests", { p_value: formData.get("valor") === "1" });
  if (error) redirect(`${PAGE}?erro=${encodeURIComponent(friendlyError(error.message) ?? error.message)}`);
  revalidatePath("/", "layout");
  redirect(PAGE);
}

export async function markAsTest(formData: FormData) {
  const db = await createClient();
  const kind = formData.get("tipo") === "quote" ? "quote" : "client";
  const numero = String(formData.get("codigo") ?? "").trim();
  if (!numero) redirect(`${PAGE}?erro=${encodeURIComponent("Digite o número do orçamento (ex.: ORC-2026-00280) ou o nome exato do cliente.")}`);
  const col = kind === "quote" ? "quote_number" : "name";
  const { data: found } = await db.from(kind === "quote" ? "quotes" : "clients").select("id").eq(col, numero).limit(2);
  if (found?.length !== 1) redirect(`${PAGE}?erro=${encodeURIComponent(found?.length ? "Há mais de um registro com esse nome. Use o número do orçamento." : "Não encontrei esse registro. Confira o número ou o nome exato. Se ele já é de teste, ligue \"mostrar testes\" antes.")}`);
  const value = formData.get("valor") !== "0";
  const { data, error } = await db.rpc("set_test_flag", { p_entity: kind, p_id: found[0].id, p_value: value });
  if (error) redirect(`${PAGE}?erro=${encodeURIComponent(friendlyError(error.message) ?? error.message)}`);
  revalidatePath("/", "layout");
  redirect(`${PAGE}?ok=${encodeURIComponent(`${data} registro(s) ${value ? "marcados como teste" : "voltaram a ser reais"}.`)}`);
}
