"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";
import { q, safeBack } from "@/lib/back-url";
import { CONDUCTOR_OPTIONS, SCREWS, SUPPORTS, buildHeadcaps } from "@/lib/factory-os";
import { whatsappTarget } from "@/lib/whatsapp/phone";

const uuid = z.uuid();
const CONFIG = "/configuracoes/equipe-fabrica";
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

function back(form: FormData) {
  const url = safeBack(form.get("_back"), "/ordens-servico/fabrica");
  return /^\/(ordens-servico|configuracoes|servicos)(\/|$|\?)/.test(url) ? url : "/ordens-servico/fabrica";
}
function done(url: string, error: { message: string; code?: string } | null, ok: string): never {
  if (error) redirect(`${q(url)}erro=${encodeURIComponent(error.code === "23505" ? "Já está cadastrado." : friendlyError(error.message) ?? "Não foi possível concluir.")}`);
  revalidatePath(url.split("?")[0]);
  redirect(`${q(url)}ok=${encodeURIComponent(ok)}`);
}
function orderId(form: FormData) {
  const value = text(form, "order_id");
  if (!uuid.safeParse(value).success) redirect(`${q(back(form))}erro=Pedido+inválido`);
  return value;
}

export async function saveFactorySheet(form: FormData) {
  const order = orderId(form);
  const conductors = CONDUCTOR_OPTIONS.concat("outro").flatMap((_, i) => {
    const qty = text(form, `cond_qty_${i}`).slice(0, 20), note = text(form, `cond_note_${i}`).slice(0, 80);
    const item = i < CONDUCTOR_OPTIONS.length ? CONDUCTOR_OPTIONS[i] : text(form, "cond_other").slice(0, 60);
    // Nos itens da lista vale a quantidade ou a observação; o "outro" vale só pelo nome.
    return item && (qty || note || i === CONDUCTOR_OPTIONS.length) ? [{ item, qty, note }] : [];
  });
  const caps: { label: string; value: string }[] = [];
  for (let i = 0; i < 30; i++) {
    const label = text(form, `headcap_label_${i}`);
    if (!label) break;
    caps.push({ label: label.slice(0, 90), value: text(form, `headcap_${i}`).slice(0, 120) });
  }
  const headcaps = buildHeadcaps(caps, text(form, "headcaps")).slice(0, 1000);
  const paint = text(form, "needs_paint");
  const support = text(form, "support_type"), screws = text(form, "screws"), color = text(form, "paint_color_id");
  const db = await createClient();
  const { error } = await db.rpc("save_factory_sheet", {
    p_order_id: order,
    p_data: {
      split_phases: form.get("split_phases") === "on", pickup: text(form, "pickup") === "sim",
      needs_paint: paint === "sim" ? true : paint === "nao" ? false : null,
      support_type: (SUPPORTS as readonly string[]).includes(support) ? support : null,
      screws: (SCREWS as readonly string[]).includes(screws) ? screws : null,
      paint_color_id: uuid.safeParse(color).success ? color : null,
      paint_notes: text(form, "paint_notes"), headcaps, chimney: text(form, "chimney"), special_notes: text(form, "special_notes"),
      conductors,
    },
  });
  done(back(form), error, "OS da fábrica salva.");
}

export async function releaseFactoryPhase(form: FormData) {
  const order = orderId(form);
  const db = await createClient();
  const { error } = await db.rpc("factory_release_phase", { p_order_id: order, p_phase: Number(form.get("phase")) === 2 ? 2 : 1 });
  done(back(form), error, "Corte autorizado.");
}

export async function resolveFactoryIssue(form: FormData) {
  const db = await createClient();
  const { error } = await db.rpc("factory_resolve_issue", { p_issue_id: text(form, "issue_id") });
  done(back(form), error, "Problema marcado como resolvido.");
}

export async function changeQrLink(form: FormData) {
  const order = orderId(form);
  const cancel = form.get("cancel") === "1";
  const db = await createClient();
  const { error } = cancel ? await db.rpc("os_qr_revoke", { p_order_id: order }) : await db.rpc("os_qr_link", { p_order_id: order, p_renew: true });
  done(back(form), error, cancel ? "Link cancelado: o QR já impresso não abre mais." : "Novo link criado. Imprima a OS de novo.");
}

// ───── Instalação, retirada e manutenção ─────
export async function setOsPriority(form: FormData) {
  const order = orderId(form);
  const db = await createClient();
  const { error } = await db.rpc("set_os_priority", { p_order_id: order, p_priority: text(form, "priority") });
  done(back(form), error, "Prioridade salva.");
}

export async function handoverPickup(form: FormData) {
  const order = orderId(form);
  const db = await createClient();
  const { error } = await db.rpc("os_pickup_handover", { p_order_id: order, p_received_by: text(form, "received_by"), p_note: text(form, "note") || null });
  done(back(form), error, "Retirada registrada.");
}

export async function changeInstallLink(form: FormData) {
  const order = uuid.safeParse(text(form, "order_id")).data ?? null, service = uuid.safeParse(text(form, "service_id")).data ?? null;
  if (!order === !service) redirect(`${q(back(form))}erro=Registro+inválido`);
  const db = await createClient();
  // Cancelar = gerar um link novo e já marcar como cancelado: o antigo para de abrir e nenhum fica ativo.
  if (form.get("cancel") === "1") {
    const { error } = await db.rpc("os_install_revoke", { p_order_id: order, p_service_id: service });
    done(back(form), error, "Link cancelado: o QR já impresso não abre mais.");
  }
  const { error } = await db.rpc("os_install_link", { p_order_id: order, p_service_id: service, p_renew: true });
  done(back(form), error, "Novo link criado. Imprima a OS de novo.");
}

export async function removeOsMedia(form: FormData) {
  const db = await createClient();
  const { data, error } = await db.from("os_media").delete().eq("id", text(form, "media_id")).select("file_path");
  if (data?.length) await db.storage.from("os-media").remove(data.map(m => m.file_path as string));
  done(back(form), error ?? (data?.length ? null : { message: "permission denied" }), "Arquivo removido.");
}

// ───── Cadastros (funcionários, cores e quem recebe os avisos). O banco só deixa administrador e gerente. ─────
export async function addFieldWorker(form: FormData) {
  const name = text(form, "name").replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) redirect(`${CONFIG}?erro=Informe+o+nome`);
  const db = await createClient();
  const { error } = await db.from("field_workers").insert({ name, name_key: name });
  done(CONFIG, error, "Funcionário cadastrado.");
}

export async function updateFieldWorker(form: FormData) {
  const id = text(form, "id"), name = text(form, "name").replace(/\s+/g, " ");
  if (!uuid.safeParse(id).success || name.length < 2 || name.length > 60) redirect(`${CONFIG}?erro=Informe+o+nome`);
  const db = await createClient();
  const { data, error } = await db.from("field_workers").update({ name, active: form.get("active") === "on" }).eq("id", id).select("id");
  done(CONFIG, error ?? (data?.length ? null : { message: "permission denied" }), "Funcionário salvo.");
}

export async function addPaintColor(form: FormData) {
  const name = text(form, "name").slice(0, 60), ral = text(form, "ral").replace(/^ral\s*/i, "");
  if (name.length < 2 || (ral && !/^\d{4}$/.test(ral))) redirect(`${CONFIG}?erro=${encodeURIComponent("Informe o nome da cor e, se tiver, o RAL com 4 números.")}`);
  const db = await createClient();
  const { error } = await db.from("paint_colors").insert({ name, ral: ral || null });
  done(CONFIG, error, "Cor cadastrada.");
}

export async function togglePaintColor(form: FormData) {
  const db = await createClient();
  const { data, error } = await db.from("paint_colors").update({ active: form.get("active") === "1" }).eq("id", text(form, "id")).select("id");
  done(CONFIG, error ?? (data?.length ? null : { message: "permission denied" }), "Cor salva.");
}

export async function addAlertPhone(form: FormData) {
  const label = text(form, "label").slice(0, 60);
  const typed = text(form, "phone").replace(/\D/g, "");
  const phone = whatsappTarget(typed.length === 10 || typed.length === 11 ? `55${typed}` : typed) ?? "";
  if (label.length < 2 || !/^\d{12,15}$/.test(phone)) redirect(`${CONFIG}?erro=${encodeURIComponent("Informe o nome e o WhatsApp com DDD.")}`);
  const db = await createClient();
  const { error } = await db.from("os_alert_phones").insert({ label, phone });
  done(CONFIG, error, "Número cadastrado para receber os avisos.");
}

export async function removeAlertPhone(form: FormData) {
  const db = await createClient();
  const { data, error } = await db.from("os_alert_phones").delete().eq("id", text(form, "id")).select("id");
  done(CONFIG, error ?? (data?.length ? null : { message: "permission denied" }), "Número removido.");
}
