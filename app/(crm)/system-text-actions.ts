"use server";
// Textos padrão: salva o que o dono mudou. A permissão (administrador ou gerente) é conferida no banco.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";
import { PAYMENT_OPTIONS, SYSTEM_TEXT_DEFAULTS, SYSTEM_TEXT_GROUPS, isCompanyColumn, loadSystemTexts } from "@/lib/system-texts";

const PAGE = "/configuracoes/textos";

export async function saveSystemTexts(formData: FormData) {
  const group = SYSTEM_TEXT_GROUPS.find((g) => g.id === formData.get("grupo"));
  if (!group) redirect(`${PAGE}?erro=${encodeURIComponent("Grupo de textos desconhecido")}`);
  const restore = group.restorable && formData.get("restaurar") === "1";
  const values: Record<string, string> = {};
  for (const field of group.fields) {
    let value = field.kind === "pagamentos"
      ? PAYMENT_OPTIONS.map((o) => o.value).filter((v) => formData.getAll(field.key).includes(v)).join(",")
      : String(formData.get(field.key) ?? "").replace(/\r\n/g, "\n").trim().slice(0, field.max);
    if (field.key === "validade_dias" && !value) value = SYSTEM_TEXT_DEFAULTS.validade_dias;
    // Igual ao original não vira registro: assim o texto acompanha o sistema.
    values[field.key] = restore || (!isCompanyColumn(field.key) && value === SYSTEM_TEXT_DEFAULTS[field.key]) ? "" : value;
  }
  const db = await createClient();
  const { error } = await db.rpc("save_system_texts", { p_values: values });
  if (error) {
    const message = /save_system_texts|schema cache/i.test(error.message)
      ? "Falta rodar a atualização do banco 20261210090000_textos_padrao.sql." : friendlyError(error.message) ?? error.message;
    redirect(`${PAGE}?grupo=${group.id}&erro=${encodeURIComponent(message)}#${group.id}`);
  }
  revalidatePath(PAGE); revalidatePath("/orcamentos", "layout"); revalidatePath("/clientes", "layout");
  redirect(`${PAGE}?salvo=${group.id}#${group.id}`);
}

/** Modelo da cobrança Pix para o botão do Atendimento. */
export async function getPixTemplate() {
  return (await loadSystemTexts(await createClient())).msg_pix;
}
