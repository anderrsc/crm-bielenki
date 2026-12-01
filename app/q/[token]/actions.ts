"use server";
// Ações da página do QR (sem login). Quem manda é o link secreto da OS: o banco confere o link e cada regra.
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { alertFactoryIssue, factoryAdmin, loadQrState, qrErrorText, validToken } from "@/lib/factory-os-server";
import { ISSUE_KINDS } from "@/lib/factory-os";
import { matchesAttachment } from "@/lib/whatsapp/attachments";

const base = { token: z.string().refine(validToken), phase: z.coerce.number().int().min(1).max(2), worker: z.string().trim().min(2).max(60) };
const stepSchema = z.object({
  ...base, step: z.enum(["dobrado", "pintura_enviada", "pintura_voltou", "finalizar"]),
  checks: z.array(z.string().max(20)).max(20).default([]), paintDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

export async function qrStep(input: z.input<typeof stepSchema>): Promise<{ error: string | null }> {
  const parsed = stepSchema.safeParse(input);
  const db = factoryAdmin();
  if (!parsed.success || !db) return { error: "Confira o seu nome e os campos e tente de novo." };
  const p = parsed.data;
  const { error } = await db.rpc("factory_qr_step", { p_token: p.token, p_step: p.step, p_phase: p.phase, p_worker: p.worker, p_checks: p.checks, p_paint_due: p.paintDue ?? null });
  if (error) return { error: qrErrorText(error.message) };
  revalidatePath(`/q/${p.token}`);
  return { error: null };
}

const issueSchema = z.object({ ...base, kind: z.enum(Object.keys(ISSUE_KINDS) as [string, ...string[]]), description: z.string().max(800).default(""), key: z.uuid() });
const MAX_PHOTO = 3 * 1024 * 1024;

/** "retry" diz ao celular para guardar e tentar de novo (falha de rede ou do servidor, não de preenchimento). */
export async function qrIssue(form: FormData): Promise<{ error: string | null; retry?: boolean }> {
  const parsed = issueSchema.safeParse(Object.fromEntries([...form.entries()].filter(([k]) => k !== "photos")));
  const db = factoryAdmin();
  if (!parsed.success || !db) return { error: "Confira o seu nome e a descrição e tente de novo." };
  const p = parsed.data;
  const { state, error: stateError, retry } = await loadQrState(p.token);
  if (!state) return { error: stateError, retry };
  // Confere os limites antes de subir fotos (aviso repetido não conta).
  const today = state.issues.filter(i => Date.now() - Date.parse(i.created_at) < 86_400_000).length;
  if (today >= 20) return { error: "Muitos avisos neste pedido hoje. Fale com o escritório." };
  if (p.kind === "outro" && !p.description.trim()) return { error: "Escreva o que aconteceu." };
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 4);
  const paths: string[] = [];
  for (const [index, file] of files.entries()) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[file.type];
    if (!ext || file.size > MAX_PHOTO || !matchesAttachment(bytes, file.type)) return { error: "Use apenas fotos (JPG, PNG ou WebP) de até 3 MB." };
    // Caminho fixo pela chave do envio: reenviar não cria cópias.
    const path = `${state.company_id}/${state.order.id}/${p.key}-${index}.${ext}`;
    const { error } = await db.storage.from("factory-photos").upload(path, bytes, { contentType: file.type, upsert: true });
    if (error) return { error: "A foto não subiu. Vamos tentar de novo.", retry: true };
    paths.push(path);
  }
  const { data, error } = await db.rpc("factory_qr_issue", { p_token: p.token, p_phase: p.phase, p_worker: p.worker, p_kind: p.kind, p_description: p.description, p_photos: paths, p_client_key: p.key });
  // P0001 = regra do sistema (não adianta repetir). Qualquer outra falha fica guardada no celular.
  if (error) return { error: qrErrorText(error.message), retry: error.code !== "P0001" };
  // data nulo: esse mesmo aviso já tinha chegado, não avisa de novo.
  if (data) after(() => alertFactoryIssue(state, { worker: p.worker, kind: p.kind, description: p.description, photos: paths.length }).catch(e => console.error("Aviso de problema:", e)));
  revalidatePath(`/q/${p.token}`);
  return { error: null };
}
