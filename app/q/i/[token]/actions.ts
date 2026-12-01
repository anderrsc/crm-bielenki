"use server";
// Ações da página do QR de instalação/manutenção (sem login). O banco confere o link e cada regra.
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { factoryAdmin, issueLines, qrErrorText, sendOsAlert, validToken } from "@/lib/factory-os-server";
import { alertInstall, loadInstallState } from "@/lib/install-os-server";
import { ISSUE_KINDS } from "@/lib/factory-os";
import { FAIL_REASONS } from "@/lib/install-os";
import { matchesAttachment } from "@/lib/whatsapp/attachments";

const token = z.string().refine(validToken);
const worker = z.string().trim().min(2).max(60);
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp" };
type Result = { error: string | null; retry?: boolean };

const uploadSchema = z.object({ token, key: z.uuid(), types: z.array(z.string().max(40)).min(1).max(6) });
/** Libera o envio das fotos/vídeos direto para o armazenamento, só para este pedido. */
export async function installUploads(input: z.input<typeof uploadSchema>): Promise<Result & { uploads?: { path: string; token: string }[] }> {
  const parsed = uploadSchema.safeParse(input);
  const db = factoryAdmin();
  if (!parsed.success || !db) return { error: "Envie no máximo 6 fotos ou vídeos." };
  const p = parsed.data;
  if (p.types.some(t => !EXT[t])) return { error: "Use somente fotos (JPG, PNG) ou vídeos (MP4, MOV)." };
  const { state, error, retry } = await loadInstallState(p.token);
  if (!state) return { error, retry };
  // Limite por pedido: quem tem o link não consegue encher o armazenamento.
  const folder = `${state.company_id}/${state.order_id ?? state.service_id}/campo`;
  const sent = await db.storage.from("os-media").list(folder, { limit: 100 });
  if ((sent.data?.length ?? 0) >= 60) return { error: "Este pedido já tem muitos arquivos. Fale com o escritório." };
  const uploads: { path: string; token: string }[] = [];
  for (const [i, type] of p.types.entries()) {
    const path = `${folder}/${p.key}-${i}.${EXT[type]}`;
    const signed = await db.storage.from("os-media").createSignedUploadUrl(path, { upsert: true });
    if (signed.error || !signed.data) return { error: "Não foi possível preparar o envio. Vamos tentar de novo.", retry: true };
    uploads.push({ path, token: signed.data.token });
  }
  return { error: null, uploads };
}

const stepSchema = z.object({
  token, worker, key: z.uuid(), phase: z.number().int().min(1).max(2), step: z.enum(["conferido", "agendar", "saindo", "concluido", "nao_concluido"]),
  checks: z.array(z.string().max(20)).max(10).default([]), at: z.iso.datetime({ offset: true }).nullish(),
  reason: z.enum(FAIL_REASONS).nullish(), note: z.string().max(800).nullish(), media: z.array(z.string().max(300)).max(6).default([]),
});
export async function installStep(input: z.input<typeof stepSchema>): Promise<Result> {
  const parsed = stepSchema.safeParse(input);
  const db = factoryAdmin();
  if (!parsed.success || !db) return { error: "Confira o seu nome e os campos e tente de novo." };
  const p = parsed.data;
  const { state, error: stateError, retry } = await loadInstallState(p.token);
  if (!state) return { error: stateError, retry };
  const { data, error } = await db.rpc("install_qr_step", {
    p_token: p.token, p_step: p.step, p_phase: p.phase, p_worker: p.worker, p_key: p.key, p_checks: p.checks,
    p_at: p.at ?? null, p_reason: p.reason ?? null, p_note: p.note ?? null, p_media: p.media,
  });
  if (error) return { error: qrErrorText(error.message), retry: error.code !== "P0001" };
  const result = (data ?? {}) as { repeated?: boolean; final?: boolean; waiting_office?: boolean };
  if (!result.repeated && (p.step === "concluido" || p.step === "nao_concluido")) {
    after(() => alertInstall(state, { done: p.step === "concluido", worker: p.worker, reason: p.reason, note: p.note, final: result.final, waitingOffice: result.waiting_office, media: p.media.length })
      .catch(e => console.error("Aviso de instalação:", e)));
  }
  revalidatePath(`/q/i/${p.token}`);
  return { error: null };
}

const issueSchema = z.object({ token, worker, kind: z.enum(Object.keys(ISSUE_KINDS) as [string, ...string[]]), description: z.string().max(800).default(""), key: z.uuid() });
export async function installIssue(form: FormData): Promise<Result> {
  const parsed = issueSchema.safeParse(Object.fromEntries([...form.entries()].filter(([k]) => k !== "photos")));
  const db = factoryAdmin();
  if (!parsed.success || !db) return { error: "Confira o seu nome e a descrição e tente de novo." };
  const p = parsed.data;
  const { state, error: stateError, retry } = await loadInstallState(p.token);
  if (!state) return { error: stateError, retry };
  if (state.issues.filter(i => Date.now() - Date.parse(i.created_at) < 86_400_000).length >= 20) return { error: "Muitos avisos neste pedido hoje. Fale com o escritório." };
  if (p.kind === "outro" && !p.description.trim()) return { error: "Escreva o que aconteceu." };
  const paths: string[] = [];
  for (const [i, file] of form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 4).entries()) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = file.type.startsWith("image/") ? EXT[file.type] : undefined;
    if (!ext || file.size > 3 * 1024 * 1024 || !matchesAttachment(bytes, file.type)) return { error: "Use apenas fotos (JPG, PNG ou WebP) de até 3 MB." };
    const path = `${state.company_id}/${state.order_id ?? state.service_id}/${p.key}-${i}.${ext}`;
    const { error } = await db.storage.from("factory-photos").upload(path, bytes, { contentType: file.type, upsert: true });
    if (error) return { error: "A foto não subiu. Vamos tentar de novo.", retry: true };
    paths.push(path);
  }
  const { data, error } = await db.rpc("install_qr_issue", { p_token: p.token, p_worker: p.worker, p_kind: p.kind, p_description: p.description, p_photos: paths, p_client_key: p.key });
  if (error) return { error: qrErrorText(error.message), retry: error.code !== "P0001" };
  if (data) after(() => sendOsAlert(state.company_id, issueLines("na instalação", state.number, state.client.name, { worker: p.worker, kind: p.kind, description: p.description, photos: paths.length }),
    state.order_id ? `/ordens-servico/fabrica/${state.order_id}` : `/servicos/${state.service_id}`, "problema").catch(e => console.error("Aviso de problema:", e)));
  revalidatePath(`/q/i/${p.token}`);
  return { error: null };
}
