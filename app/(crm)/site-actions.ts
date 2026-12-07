"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { selectOwnProfile } from "@/lib/own-profile";

const optional = (max: number) => z.string().trim().max(max).transform(v => v || null).optional();
const site = z.object({
  client_id: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  address: optional(200), neighborhood: optional(120), city: optional(120),
  state: z.string().trim().toUpperCase().max(2).transform(v => v || null).optional(),
  postal_code: z.string().trim().regex(/^(?:\d{5}-?\d{3})?$/).transform(v => v.replace("-", "") || null).optional(),
  location_url: z.string().trim().max(500).regex(/^(?:https?:\/\/.*)?$/i).transform(v => v || null).optional(),
});
const back = (clientId: string, error?: string) =>
  `/clientes/${clientId}${error ? `?erro=${encodeURIComponent(error)}` : ""}#obras`;

/** Cadastra uma obra (ou edita, com `id`) de um cliente. */
export async function saveClientSite(form: FormData) {
  const clientId = String(form.get("client_id") ?? "");
  const parsed = site.safeParse(Object.fromEntries(form));
  if (!z.string().uuid().safeParse(clientId).success) redirect("/clientes");
  if (!parsed.success) redirect(back(clientId, "Informe o nome da obra e confira o CEP e o link, se preenchidos."));
  const db = await createClient();
  const id = String(form.get("id") ?? "");
  let error;
  if (id) {
    if (!z.string().uuid().safeParse(id).success) redirect(back(clientId, "Obra inválida."));
    ({ error } = await db.from("client_sites").update({ ...parsed.data, updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", clientId));
  } else {
    const { data: profile } = await selectOwnProfile<{ company_id: string }>(db, "company_id");
    if (!profile?.company_id) redirect(back(clientId, "Empresa não encontrada."));
    ({ error } = await db.from("client_sites").insert({ ...parsed.data, company_id: profile!.company_id }));
  }
  if (error) redirect(back(clientId, "Não foi possível salvar a obra. Tente de novo."));
  revalidatePath(`/clientes/${clientId}`);
  redirect(back(clientId));
}

export async function deleteClientSite(form: FormData) {
  const clientId = String(form.get("client_id") ?? ""), id = String(form.get("id") ?? "");
  if (!z.string().uuid().safeParse(clientId).success || !z.string().uuid().safeParse(id).success) redirect("/clientes");
  const db = await createClient();
  const { error } = await db.from("client_sites").delete().eq("id", id).eq("client_id", clientId);
  if (error) redirect(back(clientId, "Não foi possível apagar a obra."));
  revalidatePath(`/clientes/${clientId}`);
  redirect(back(clientId));
}

/** Escolhe a obra de um orçamento ou de um pedido (vazio = endereço do cadastro). */
export async function setRecordSite(form: FormData) {
  const table = form.get("table") === "orders" ? "orders" : form.get("table") === "quotes" ? "quotes" : null;
  const id = String(form.get("id") ?? ""), siteId = String(form.get("client_site_id") ?? "");
  const path = `/${table === "orders" ? "pedidos" : "orcamentos"}/${id}`;
  if (!table || !z.string().uuid().safeParse(id).success || (siteId && !z.string().uuid().safeParse(siteId).success)) redirect("/");
  const db = await createClient();
  const { data: record } = await db.from(table).select("client_id").eq("id", id).maybeSingle();
  if (!record) redirect(`${path}?erro=${encodeURIComponent("Registro não encontrado.")}`);
  if (siteId) {
    const { data: found } = await db.from("client_sites").select("id").eq("id", siteId).eq("client_id", record!.client_id).maybeSingle();
    if (!found) redirect(`${path}?erro=${encodeURIComponent("Essa obra não é deste cliente.")}`);
  }
  const patch = table === "quotes" ? { client_site_id: siteId || null, pdf_generated_at: null } : { client_site_id: siteId || null };
  const { error } = await db.from(table).update(patch).eq("id", id);
  if (error) redirect(`${path}?erro=${encodeURIComponent("Não foi possível salvar a obra.")}`);
  revalidatePath(path);
  redirect(path);
}
