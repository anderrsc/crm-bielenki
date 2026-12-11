"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/calheiro/server";

const PAGE = "/configuracoes/calheiros";
const back = (msg: string, kind: "erro" | "ok" = "erro"): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(msg)}`);
const text = (fd: FormData, key: string, max = 160) => String(fd.get(key) ?? "").trim().slice(0, max) || null;
const percent = (v: FormDataEntryValue | null, max: number) => {
  const raw = String(v ?? "").trim().replace(",", ".");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : NaN;
};

/** Só administrador ou gerente cuida dos calheiros. */
async function requireManager() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const [{ data: ok }, { data: profile }] = await Promise.all([
    db.rpc("has_role", { roles: ["administrador", "gerente"] }),
    db.from("profiles").select("company_id").eq("id", user.id).single(),
  ]);
  if (ok !== true || !profile?.company_id) back("Sem permissão");
  return { db, companyId: profile!.company_id as string };
}

async function ownCalheiro(companyId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) back("Calheiro não encontrado");
  const { data } = await serviceClient().from("calheiros").select("id,status").eq("id", id).eq("company_id", companyId).maybeSingle();
  if (!data) back("Calheiro não encontrado");
  return data!;
}

export async function createCalheiro(formData: FormData) {
  const { db, companyId } = await requireManager();
  const name = text(formData, "name"), email = text(formData, "email")?.toLowerCase() ?? null;
  const password = String(formData.get("password") ?? "").trim();
  const discount = percent(formData.get("discount_percent"), 90);
  if (!name || !email) back("Informe nome e e-mail");
  if (password.length < 6) back("Senha deve ter no mínimo 6 caracteres");
  if (Number.isNaN(discount)) back("Desconto inválido (0 a 90%)");
  const { data: employee } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
  if (employee) back("Este e-mail já é de um funcionário");
  const admin = serviceClient();
  // Sem company_id no app_metadata: o gatilho de novo usuário não cria perfil de funcionário.
  const { data: created, error } = await admin.auth.admin.createUser({
    email: email!, password, email_confirm: true,
    user_metadata: { full_name: name }, app_metadata: { calheiro: true },
  });
  if (error || !created.user) back(error?.message?.includes("already") ? "Este e-mail já tem cadastro" : "Não foi possível criar: " + (error?.message ?? ""));
  const userId = created.user!.id;
  const { error: insertError } = await admin.from("calheiros").insert({
    id: userId, company_id: companyId, name, email, phone: text(formData, "phone", 40), business_name: text(formData, "business_name"), discount_percent: discount,
  });
  if (insertError) {
    await admin.auth.admin.deleteUser(userId);
    back("Não foi possível concluir o cadastro: " + insertError.message);
  }
  revalidatePath(PAGE);
  back(`Calheiro ${name} criado. Passe o e-mail e a senha para ele entrar em /login.`, "ok");
}

export async function updateCalheiro(formData: FormData) {
  const { companyId } = await requireManager();
  const id = String(formData.get("id") ?? "");
  const current = await ownCalheiro(companyId, id);
  const status = formData.get("status") === "inativo" ? "inativo" : "ativo";
  const discount = percent(formData.get("discount_percent"), 90);
  if (Number.isNaN(discount)) back("Desconto inválido (0 a 90%)");
  const admin = serviceClient();
  const password = String(formData.get("password") ?? "").trim();
  if (password && password.length < 6) back("Senha nova deve ter no mínimo 6 caracteres");
  if (status !== current.status || password) {
    const { error } = await admin.auth.admin.updateUserById(id, { ...(status !== current.status ? { ban_duration: status === "inativo" ? "876000h" : "none" } : {}), ...(password ? { password } : {}) });
    if (error) back("Não foi possível atualizar o acesso: " + error.message);
  }
  const { error } = await admin.from("calheiros").update({ name: text(formData, "name") ?? undefined, phone: text(formData, "phone", 40), status, discount_percent: discount, updated_at: new Date().toISOString() }).eq("id", id).eq("company_id", companyId);
  if (error) back("Não foi possível salvar: " + error.message);
  revalidatePath(PAGE);
  back("Calheiro salvo", "ok");
}

export async function saveCalheiroPercents(formData: FormData) {
  const { companyId } = await requireManager();
  const discount = percent(formData.get("discount"), 90), pix = percent(formData.get("pix"), 50);
  if (discount === null || pix === null || Number.isNaN(discount) || Number.isNaN(pix)) back("Percentuais inválidos");
  const { error } = await serviceClient().from("companies").update({ calheiro_discount_percent: discount, calheiro_pix_percent: pix }).eq("id", companyId);
  if (error) back("Não foi possível salvar: " + error.message);
  revalidatePath(PAGE);
  back("Descontos salvos", "ok");
}

const STAGES = ["fechado", "em_producao", "pronto", "retirado", "cancelado"];
const ORDERS = "/pedidos/calheiros";
export async function setCalheiroOrderStage(formData: FormData) {
  const db = await createClient();
  const id = String(formData.get("id") ?? ""), status = String(formData.get("status") ?? "");
  const go = (msg: string, kind = "erro"): never => redirect(`${ORDERS}?${kind}=${encodeURIComponent(msg)}`);
  if (!STAGES.includes(status) || !/^[0-9a-f-]{36}$/i.test(id)) go("Etapa inválida");
  // Pela sessão do funcionário: o banco confere quem pode mexer em pedidos (RLS).
  const { data, error } = await db.from("calheiro_quotes").update({ status }).eq("id", id).neq("status", "rascunho").select("id");
  if (error || !data?.length) go("Sem permissão ou pedido não encontrado");
  revalidatePath(ORDERS);
  go("Etapa atualizada", "ok");
}
