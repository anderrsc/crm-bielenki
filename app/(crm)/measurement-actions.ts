"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { agendaTimestamp } from "@/lib/agenda";
import { friendlyError } from "@/lib/friendly-error";
import { createClient } from "@/lib/supabase/server";

const uuid = z.uuid();
const text = (value: FormDataEntryValue | null, max: number) => String(value ?? "").trim().slice(0, max) || null;

function fail(path: string, message: string): never {
  redirect(`${path}?erro=${encodeURIComponent(message)}`);
}
function done(id: string, message: string, anchor = ""): never {
  for (const path of ["/medicoes", `/medicoes/${id}`, "/agenda", "/pendencias", "/pedidos"]) revalidatePath(path);
  redirect(`/medicoes/${id}?ok=${encodeURIComponent(message)}${anchor}`);
}
async function load(form: FormData) {
  const id = String(form.get("measurement_id") || "");
  if (!uuid.safeParse(id).success) fail("/medicoes", "Medição inválida.");
  const db = await createClient();
  const { data } = await db.from("v_measurements_board").select("id,company_id,order_id,check_id,check_status,scheduled_at,responsible_id").eq("id", id).maybeSingle();
  if (!data) fail("/medicoes", "Medição não encontrada ou sem permissão.");
  const row = data as { id: string; company_id: string; order_id: string | null; check_id: string | null; check_status: string | null; scheduled_at: string | null; responsible_id: string | null };
  return { db, id, row, path: `/medicoes/${id}`, openCheck: !!row.check_id && ["pendente", "agendada"].includes(String(row.check_status)) };
}

export async function saveMeasurement(form: FormData) {
  const { db, id, row, path, openCheck } = await load(form);
  const date = String(form.get("date") || ""), time = String(form.get("time") || "") || "08:00";
  const person = String(form.get("responsible_id") || "");
  if (person && !uuid.safeParse(person).success) fail(path, "Medidor inválido.");
  const kind = String(form.get("service_kind") || "");
  let at: string | null = null;
  if (date) { try { at = agendaTimestamp(date, time); } catch { fail(path, "Data ou horário inválidos."); } }
  if (!at && row.scheduled_at) fail(path, "Para desmarcar, cancele a medição. Para mudar o dia, informe a nova data.");
  const values: Record<string, unknown> = {
    service_kind: ["calhas", "esquadrias"].includes(kind) ? kind : null,
    service_type: text(form.get("service_type"), 120),
    neighborhood: text(form.get("neighborhood"), 120),
    address: text(form.get("address"), 500),
    phone: text(form.get("phone"), 40),
    notes: text(form.get("notes"), 4000),
    sketch_notes: text(form.get("sketch_notes"), 4000),
  };
  const moved = !!at && (!row.scheduled_at || Date.parse(at) !== Date.parse(row.scheduled_at));
  const changedPerson = (person || null) !== row.responsible_id;
  // Conferência de pedido marca pela mesma função do pedido, que cria o compromisso na Agenda.
  if (openCheck && at && (moved || changedPerson)) {
    const { error } = await db.rpc("order_schedule_measure_check", { p_order_id: row.order_id, p_at: at, p_responsible: person || null, p_notes: values.notes });
    if (error) fail(path, friendlyError(error.message) ?? error.message);
  } else {
    if (moved) values.scheduled_at = at;
    values.responsible_id = person || null;
  }
  const { data, error } = await db.from("measurements").update(values).eq("id", id).select("id");
  if (error || !data?.length) fail(path, friendlyError(error?.message) ?? "Sem permissão para alterar esta medição.");
  done(id, "Medição salva.");
}

export async function changeMeasurementStep(form: FormData) {
  const { db, id, row, path, openCheck } = await load(form);
  const step = String(form.get("step") || "");
  if (openCheck && step === "feita") {
    const result = String(form.get("result") || "");
    if (!["conferidas", "alteradas", "revisar_orcamento", "nova_visita"].includes(result)) fail(path, "Escolha o resultado da conferência.");
    const { error } = await db.rpc("order_finish_measure_check", { p_order_id: row.order_id, p_result: result, p_notes: text(form.get("result_notes"), 2000) });
    if (error) fail(path, friendlyError(error.message) ?? error.message);
    done(id, "Resultado registrado no pedido.");
  }
  if (openCheck && step === "cancelar") fail(path, "Esta é a conferência de um pedido: para dispensar, responda na tela do pedido.");
  const status = ({ iniciar: "em_medicao", feita: "medicao_concluida", cancelar: "cancelado", reabrir: "agendado" } as Record<string, string>)[step];
  if (!status) fail(path, "Ação inválida.");
  // Quem mediu precisa constar (QA-017): sem responsável a medição não inicia nem conclui.
  if ((step === "feita" || step === "iniciar") && !row.responsible_id) fail(path, "Escolha o responsável pela medição antes de iniciar ou concluir.");
  const { data, error } = await db.from("measurements").update({ status, completed_at: status === "medicao_concluida" ? new Date().toISOString() : null }).eq("id", id).select("id");
  if (error || !data?.length) fail(path, friendlyError(error?.message) ?? error?.message ?? "Sem permissão para alterar esta medição.");
  done(id, step === "cancelar" ? "Medição cancelada." : step === "feita" ? "Medida marcada como feita." : step === "iniciar" ? "Medição iniciada." : "Medição reaberta.");
}

const PHOTO_TYPES = ["jpg", "jpeg", "png", "webp", "heic"];
export async function addMeasurementPhotos(form: FormData) {
  const { db, id, row, path } = await load(form);
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) fail(path, "Escolha pelo menos uma foto.");
  if (files.length > 6) fail(path, "Envie até 6 fotos por vez.");
  for (const file of files) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!PHOTO_TYPES.includes(ext)) fail(path, "Envie fotos em JPG, PNG, WEBP ou HEIC.");
    if (file.size > 8 * 1024 * 1024) fail(path, "Cada foto deve ter até 8 MB.");
    const filePath = `${row.company_id}/${id}/${randomUUID()}.${ext}`;
    const { error: uploadError } = await db.storage.from("measurement-photos").upload(filePath, Buffer.from(await file.arrayBuffer()), { contentType: file.type || "application/octet-stream", upsert: false });
    if (uploadError) fail(path, "Falha ao enviar a foto: " + uploadError.message);
    const { error } = await db.from("measurement_photos").insert({ measurement_id: id, file_path: filePath, original_name: file.name.replace(/[\x00-\x1f\\/]/g, "_").slice(0, 180), size_bytes: file.size });
    if (error) { await db.storage.from("measurement-photos").remove([filePath]); fail(path, friendlyError(error.message) ?? "Falha ao registrar a foto."); }
  }
  done(id, files.length === 1 ? "Foto enviada." : `${files.length} fotos enviadas.`, "#fotos");
}

export async function removeMeasurementPhoto(form: FormData) {
  const { db, id, path } = await load(form);
  const photo = String(form.get("photo_id") || "");
  if (!uuid.safeParse(photo).success) fail(path, "Foto inválida.");
  const { data, error } = await db.from("measurement_photos").delete().eq("id", photo).eq("measurement_id", id).select("file_path");
  if (error || !data?.length) fail(path, "Não foi possível remover a foto.");
  await db.storage.from("measurement-photos").remove([data[0].file_path]);
  done(id, "Foto removida.", "#fotos");
}
