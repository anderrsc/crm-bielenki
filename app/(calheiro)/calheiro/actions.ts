"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CALHEIRO_BUCKET, loadCompanyPricing, requireCalheiro, serviceClient } from "@/lib/calheiro/server";
import { customerTotal, defaultCustomerLines, priceCalheiroItems, sanitizeCalheiroItems, sanitizeCustomer, type CalheiroItem } from "@/lib/calheiro/pricing";

const text = (fd: FormData, key: string, max = 160) => String(fd.get(key) ?? "").trim().slice(0, max) || null;
const back = (path: string, msg: string, kind: "erro" | "ok" = "erro") => redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function ownQuote(id: string, calheiroId: string) {
  if (!isUuid(id)) return null;
  const { data } = await serviceClient().from("calheiro_quotes").select("*").eq("id", id).eq("calheiro_id", calheiroId).maybeSingle();
  return data as null | { id: string; status: string; items: CalheiroItem[]; customer: Record<string, unknown>; number: number };
}

/** Pré-visualização dos preços enquanto o calheiro monta (nada é gravado). */
export async function previewCalheiroPrices(rawItems: unknown) {
  const { calheiro, discount, pix } = await requireCalheiro();
  const { prices, rates } = await loadCompanyPricing(calheiro.company_id);
  return priceCalheiroItems(sanitizeCalheiroItems(rawItems), prices, rates, discount, pix);
}

export async function saveCalheiroQuote(formData: FormData) {
  const { calheiro, discount, pix } = await requireCalheiro();
  const id = String(formData.get("id") ?? "");
  let raw: unknown = [];
  try { raw = JSON.parse(String(formData.get("items") ?? "[]")); } catch { /* lista vazia */ }
  const input = sanitizeCalheiroItems(raw);
  if (!input.length) back(id ? `/calheiro/${id}` : "/calheiro/novo", "Adicione pelo menos uma peça ou acessório");
  const { prices, rates } = await loadCompanyPricing(calheiro.company_id);
  const priced = priceCalheiroItems(input, prices, rates, discount, pix);
  const row = {
    title: text(formData, "title"), customer_name: text(formData, "customer_name"), customer_phone: text(formData, "customer_phone", 40),
    customer_address: text(formData, "customer_address", 300), items: priced.items, discount_percent: discount, pix_percent: pix,
    cost_total: priced.total, cost_total_pix: priced.totalPix,
  };
  const admin = serviceClient();
  let quoteId = id;
  if (id) {
    const current = await ownQuote(id, calheiro.id);
    if (!current) back("/calheiro", "Orçamento não encontrado");
    if (current!.status !== "rascunho") back(`/calheiro/${id}`, "Pedido já fechado: não dá mais para mudar as peças");
    const { error } = await admin.from("calheiro_quotes").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id).eq("calheiro_id", calheiro.id);
    if (error) back(`/calheiro/${id}`, "Não foi possível salvar: " + error.message);
  } else {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: last } = await admin.from("calheiro_quotes").select("number").eq("calheiro_id", calheiro.id).order("number", { ascending: false }).limit(1).maybeSingle();
      const { data, error } = await admin.from("calheiro_quotes")
        .insert({ ...row, company_id: calheiro.company_id, calheiro_id: calheiro.id, number: (last?.number ?? 0) + 1 })
        .select("id").single();
      if (!error && data) { quoteId = data.id; break; }
      if (error && error.code !== "23505") back("/calheiro/novo", "Não foi possível salvar: " + error.message);
    }
    if (!quoteId) back("/calheiro/novo", "Não foi possível salvar. Tente de novo.");
  }
  revalidatePath("/calheiro");
  redirect(`/calheiro/${quoteId}?ok=${encodeURIComponent("Orçamento salvo")}`);
}

export async function deleteCalheiroQuote(formData: FormData) {
  const { calheiro } = await requireCalheiro();
  const id = String(formData.get("id") ?? "");
  const current = await ownQuote(id, calheiro.id);
  if (!current) back("/calheiro", "Orçamento não encontrado");
  if (current!.status !== "rascunho") back(`/calheiro/${id}`, "Pedido fechado não pode ser apagado. Fale com a empresa.");
  const customer = sanitizeCustomer(current!.customer);
  if (customer.photos?.length) await serviceClient().storage.from(CALHEIRO_BUCKET).remove(customer.photos);
  await serviceClient().from("calheiro_quotes").delete().eq("id", id).eq("calheiro_id", calheiro.id).eq("status", "rascunho");
  revalidatePath("/calheiro");
  redirect("/calheiro?ok=" + encodeURIComponent("Orçamento apagado"));
}

export async function saveCustomerVersion(formData: FormData) {
  const { calheiro } = await requireCalheiro();
  const id = String(formData.get("id") ?? "");
  const current = await ownQuote(id, calheiro.id);
  if (!current) back("/calheiro", "Orçamento não encontrado");
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(String(formData.get("customer") ?? "{}")); } catch { /* vazio */ }
  // Fotos só mudam pelos botões de foto: mantém as que já estão gravadas.
  const customer = sanitizeCustomer({ ...raw, photos: sanitizeCustomer(current!.customer).photos });
  const { error } = await serviceClient().from("calheiro_quotes")
    .update({ customer, customer_total: customerTotal(customer), customer_name: text(formData, "customer_name"), customer_phone: text(formData, "customer_phone", 40), customer_address: text(formData, "customer_address", 300), updated_at: new Date().toISOString() })
    .eq("id", id).eq("calheiro_id", calheiro.id);
  if (error) back(`/calheiro/${id}/cliente`, "Não foi possível salvar: " + error.message);
  revalidatePath(`/calheiro/${id}`);
  const next = String(formData.get("next") ?? "");
  redirect(next === "pdf" ? `/calheiro/${id}/pdf` : `/calheiro/${id}/cliente?ok=${encodeURIComponent("Versão do cliente salva")}`);
}

/** Começa a versão do cliente a partir das peças, com a margem escolhida. */
export async function startCustomerVersion(formData: FormData) {
  const { calheiro } = await requireCalheiro();
  const id = String(formData.get("id") ?? "");
  const current = await ownQuote(id, calheiro.id);
  if (!current) back("/calheiro", "Orçamento não encontrado");
  const margin = Math.max(0, Math.min(500, Number(String(formData.get("margin") ?? "0").replace(",", ".")) || 0));
  const old = sanitizeCustomer(current!.customer);
  const customer = { ...old, lines: defaultCustomerLines(current!.items ?? [], margin) };
  await serviceClient().from("calheiro_quotes").update({ customer, customer_total: customerTotal(customer), updated_at: new Date().toISOString() }).eq("id", id).eq("calheiro_id", calheiro.id);
  redirect(`/calheiro/${id}/cliente`);
}

export async function uploadCustomerPhoto(formData: FormData) {
  const { calheiro } = await requireCalheiro();
  const id = String(formData.get("id") ?? "");
  const current = await ownQuote(id, calheiro.id);
  if (!current) back("/calheiro", "Orçamento não encontrado");
  const customer = sanitizeCustomer(current!.customer);
  const files = formData.getAll("photo").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) back(`/calheiro/${id}/cliente`, "Escolha uma foto");
  const admin = serviceClient();
  for (const file of files) {
    if ((customer.photos?.length ?? 0) >= 12) break;
    const ext = IMAGE_TYPES[file.type];
    if (!ext || file.size > 5 * 1024 * 1024) back(`/calheiro/${id}/cliente`, "Foto precisa ser JPG, PNG ou WebP de até 5 MB");
    const path = `${calheiro.id}/${randomUUID()}.${ext}`;
    const { error } = await admin.storage.from(CALHEIRO_BUCKET).upload(path, file, { contentType: file.type });
    if (error) back(`/calheiro/${id}/cliente`, "Não foi possível enviar a foto: " + error.message);
    customer.photos = [...(customer.photos ?? []), path];
  }
  await admin.from("calheiro_quotes").update({ customer, updated_at: new Date().toISOString() }).eq("id", id).eq("calheiro_id", calheiro.id);
  redirect(`/calheiro/${id}/cliente?ok=${encodeURIComponent("Foto adicionada")}`);
}

export async function removeCustomerPhoto(formData: FormData) {
  const { calheiro } = await requireCalheiro();
  const id = String(formData.get("id") ?? ""), path = String(formData.get("path") ?? "");
  const current = await ownQuote(id, calheiro.id);
  if (!current) back("/calheiro", "Orçamento não encontrado");
  const customer = sanitizeCustomer(current!.customer);
  if (!customer.photos?.includes(path)) back(`/calheiro/${id}/cliente`, "Foto não encontrada");
  customer.photos = customer.photos!.filter(p => p !== path);
  const admin = serviceClient();
  await admin.storage.from(CALHEIRO_BUCKET).remove([path]);
  await admin.from("calheiro_quotes").update({ customer, updated_at: new Date().toISOString() }).eq("id", id).eq("calheiro_id", calheiro.id);
  redirect(`/calheiro/${id}/cliente`);
}

/** Cliente do calheiro fechou: vira pedido para a empresa produzir. Preço confere de novo na hora. */
export async function closeCalheiroOrder(formData: FormData) {
  const { calheiro, discount, pix } = await requireCalheiro();
  const id = String(formData.get("id") ?? "");
  const current = await ownQuote(id, calheiro.id);
  if (!current) back("/calheiro", "Orçamento não encontrado");
  if (current!.status !== "rascunho") redirect(`/calheiro/${id}/op`);
  const { prices, rates } = await loadCompanyPricing(calheiro.company_id);
  const priced = priceCalheiroItems(sanitizeCalheiroItems(current!.items), prices, rates, discount, pix);
  if (!priced.items.length) back(`/calheiro/${id}`, "Orçamento sem peças");
  if (priced.items.some(i => i.missing_price)) back(`/calheiro/${id}`, "Tem item sem preço na tabela. Fale com a empresa antes de fechar.");
  const { error } = await serviceClient().from("calheiro_quotes")
    .update({ items: priced.items, cost_total: priced.total, cost_total_pix: priced.totalPix, discount_percent: discount, pix_percent: pix, status: "fechado", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id).eq("calheiro_id", calheiro.id).eq("status", "rascunho");
  if (error) back(`/calheiro/${id}`, "Não foi possível fechar: " + error.message);
  revalidatePath("/calheiro");
  redirect(`/calheiro/${id}/op`);
}

export async function saveCalheiroProfile(formData: FormData) {
  const { calheiro } = await requireCalheiro();
  const admin = serviceClient();
  const update: Record<string, unknown> = {
    business_name: text(formData, "business_name"), phone: text(formData, "phone", 40), document: text(formData, "document", 30),
    updated_at: new Date().toISOString(),
  };
  const logo = formData.get("logo");
  if (logo instanceof File && logo.size > 0) {
    const ext = IMAGE_TYPES[logo.type];
    if (!ext || logo.size > 2 * 1024 * 1024) back("/calheiro/perfil", "Logo precisa ser JPG, PNG ou WebP de até 2 MB");
    const path = `${calheiro.id}/logo-${randomUUID()}.${ext}`;
    const { error } = await admin.storage.from(CALHEIRO_BUCKET).upload(path, logo, { contentType: logo.type });
    if (error) back("/calheiro/perfil", "Não foi possível enviar o logo: " + error.message);
    if (calheiro.logo_path) await admin.storage.from(CALHEIRO_BUCKET).remove([calheiro.logo_path]);
    update.logo_path = path;
  }
  if (formData.get("remove_logo") === "1" && calheiro.logo_path) {
    await admin.storage.from(CALHEIRO_BUCKET).remove([calheiro.logo_path]);
    update.logo_path = null;
  }
  const { error } = await admin.from("calheiros").update(update).eq("id", calheiro.id);
  if (error) back("/calheiro/perfil", "Não foi possível salvar: " + error.message);
  revalidatePath("/calheiro", "layout");
  back("/calheiro/perfil", "Dados salvos", "ok");
}
