"use server";
import { scheduleReceipt } from "@/lib/receipts/process";
import { notifyInstalled } from "@/lib/whatsapp/notify-installed";
import { validIsoDate } from "@/lib/valid-date";
import { friendlyError } from "@/lib/friendly-error";
import { correctClientPhone } from "@/lib/client-phone";
import { normalizeRegistrationForm } from "@/lib/brazilian-input";
import { saveDraftQuoteAttachments } from "@/lib/quote-attachments";
import { safeBack, q } from "@/lib/back-url";


import { selectOwnProfile } from "@/lib/own-profile";
import { createClient } from "@/lib/supabase/server";
import { firstName } from "@/lib/seller-name";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { normalizeApprovalTerms } from "@/lib/approval-terms";
import { registrationProblem } from "@/lib/br-validation";
import { decryptSecret, encryptSecret } from "@/lib/encrypt";
import { safeExternalUrl } from "@/lib/safe-url";
import { aiChat, aiErrorMessage, aiProviderKey, DEFAULT_AI_MODEL, parseAiProvider } from "@/lib/ai/chat";
import { AiRateLimitError, consumeAiQuota } from "@/lib/ai/rate-limit";
import { ensureQuotePdfCached, requestContextFromHeaders } from "@/lib/quote-pdf-cache";
import { todayISO } from "@/lib/utils";
import { parseBRNumber } from "@/lib/br-number";
import { finishQuoteDraft, quoteDraftFrom, quoteFromDraft } from "@/lib/quote-draft-server";

const text = z.string().trim().min(1);

// So administrador mexe em conta de administrador (senha, e-mail, status, cargos)
// ou cria alguem como administrador. Gerente nao escala para admin.
async function actorIsAdmin(db: Awaited<ReturnType<typeof createClient>>) {
  const { data } = await db.rpc("has_role", { roles: ["administrador"] });
  return data === true;
}
async function targetIsAdmin(profileId: string) {
  const { createClient: createAdmin } = await import("@supabase/supabase-js");
  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await admin.from("user_roles").select("role").eq("profile_id", profileId).eq("role", "administrador").limit(1);
  // Na duvida (erro), trata como admin: bloqueia em vez de liberar.
  return !!error || (data?.length ?? 0) > 0;
}

// Pre-gera o PDF do orcamento em segundo plano assim que ele e salvo, para
// que o download (rota /api/orcamentos/[id]/pdf) ja encontre o arquivo
// pronto no storage. Roda via after() para nao atrasar o redirect.
async function schedulePdfPregeneration(db: Awaited<ReturnType<typeof createClient>>, quoteId: string) {
  const ctx = await requestContextFromHeaders();
  after(() => ensureQuotePdfCached(db, quoteId, ctx).catch((e) => console.error("Erro ao pre-gerar PDF do orcamento:", e)));
}

const clientAddressFields = {
  address: z.string().trim().optional(),
  neighborhood: z.string().trim().optional(),
  city: z.string().trim().optional(),
  state: z.string().trim().toUpperCase().max(2).optional(),
  postal_code: z.string().trim().regex(/^(?:\d{5}-?\d{3})?$/)
    .transform(value => value.replace("-", "") || null).optional(),
};

export async function createClientRecord(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient();
  const parsed = z.object({ name: text, phone: z.string().transform(correctClientPhone).optional(), email: z.string().email().or(z.literal("")).optional(), tax_id: z.string().optional(), ...clientAddressFields, notes: z.string().optional(), lead_source_id:z.string().uuid().or(z.literal("")).optional() }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect("/clientes/novo?erro=Revise os campos de nome, e-mail e CEP, se informado");
  { const problem = registrationProblem(parsed.data); if (problem) redirect(`/clientes/novo?erro=${encodeURIComponent(problem)}`); }
  const { data: profile } = await selectOwnProfile(db, "company_id");
  const { data, error } = await db.from("clients").insert({ ...parsed.data, lead_source_id:parsed.data.lead_source_id||null, company_id: profile?.company_id }).select("id").single();
  if (error) redirect(`/clientes/novo?erro=${encodeURIComponent(error.message)}`);
  // Já lança no pipeline a partir do cadastro (oportunidade, contato ou medição).
  const pipeline = pipelineLaunchSchema.safeParse(Object.fromEntries(formData));
  if (pipeline.success && pipeline.data.pipeline_mode !== "nao") {
    const p = pipeline.data;
    const { error: pipelineError } = await db.rpc("launch_client_pipeline", {
      p_client_id: data.id,
      p_mode: p.pipeline_mode,
      p_scheduled_at: p.pipeline_scheduled_at ? new Date(`${p.pipeline_scheduled_at}:00-03:00`).toISOString() : null,
      p_estimated_value: p.pipeline_estimated_value,
      p_next_action: p.pipeline_next_action || null,
      p_next_action_date: p.pipeline_next_action_date || null,
    });
    revalidatePath("/pipeline");
    if (pipelineError) redirect(`/clientes/${data.id}?erro=${encodeURIComponent("Cliente salvo, mas não entrou no pipeline: " + pipelineError.message)}`);
  }
  revalidatePath("/clientes"); redirect(`/clientes/${data.id}`);
}

const pipelineLaunchSchema = z.object({
  pipeline_mode: z.enum(["novo", "contato", "medicao", "nao"]).default("nao"),
  pipeline_scheduled_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).or(z.literal("")).optional(),
  pipeline_estimated_value: z.string().optional().transform(v => {
    const n = parseBRNumber(v);
    return n !== null && n >= 0 ? n : null;
  }),
  pipeline_next_action: z.string().trim().max(200).optional(),
  pipeline_next_action_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
});

export async function updateClientRecord(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient();
  const id=String(formData.get("id")||"");
  const parsed=z.object({name:text,phone:z.string().transform(correctClientPhone).optional(),email:z.string().email().or(z.literal("")).optional(),tax_id:z.string().optional(),...clientAddressFields,notes:z.string().optional(),lead_source_id:z.string().uuid().or(z.literal("")).optional()}).safeParse(Object.fromEntries(formData));
  if(!z.string().uuid().safeParse(id).success||!parsed.success)redirect(`/clientes/${id}/editar?erro=Revise os campos de nome, e-mail e CEP, se informado`);
  {const problem=registrationProblem(parsed.data);if(problem)redirect(`/clientes/${id}/editar?erro=${encodeURIComponent(problem)}`);}
  const {error}=await db.from("clients").update({...parsed.data,lead_source_id:parsed.data.lead_source_id||null,auto_messages_optout:formData.get("auto_messages_optout")==="on",updated_at:new Date().toISOString()}).eq("id",id);
  if(error)redirect(`/clientes/${id}/editar?erro=${encodeURIComponent(error.message)}`);
  // Endereco/nome do cliente no PDF: invalida o PDF em cache dos orcamentos dele.
  await db.from("quotes").update({pdf_generated_at:null}).eq("client_id",id);
  revalidatePath("/clientes");redirect(`/clientes/${id}`);
}

export async function deactivateClient(formData: FormData) {
  const db=await createClient();const id=String(formData.get("id")||"");
  if(!z.string().uuid().safeParse(id).success)redirect("/clientes?erro=Cliente inválido");
  const {error}=await db.from("clients").update({status:"inativo",updated_at:new Date().toISOString()}).eq("id",id);
  if(error)redirect(`/clientes/${id}?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/clientes");redirect("/clientes");
}

export async function reactivateClient(formData: FormData) {
  const db=await createClient();const id=String(formData.get("id")||"");
  if(!z.string().uuid().safeParse(id).success)redirect("/clientes?erro=Cliente inválido");
  const {error}=await db.from("clients").update({status:"ativo",updated_at:new Date().toISOString()}).eq("id",id);
  if(error)redirect(`/clientes/${id}?erro=${encodeURIComponent(friendlyError(error.message)??error.message)}`);
  // Auditoria: quem reativou e quando (o gatilho de auditoria do banco registra a mudança de status).
  revalidatePath("/clientes");revalidatePath(`/clientes/${id}`);redirect(`/clientes/${id}?ok=${encodeURIComponent("Cliente reativado.")}`);
}

export async function deleteClientRecord(formData: FormData) {
  const db=await createClient();const id=String(formData.get("id")||"");
  if(!z.string().uuid().safeParse(id).success)redirect("/clientes?erro=Cliente inválido");
  const {error}=await db.rpc("delete_client",{p_client_id:id});
  if(error)redirect(`/clientes/${id}?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/clientes");redirect("/clientes");
}

export async function registerPayment(formData: FormData) {
  const db = await createClient();
  const requestedBack = safeBack(formData.get("_back"), "/financeiro");
  const saleReturn = requestedBack.match(/^\/vendas\/([^/?#]+)$/);
  const back = saleReturn && z.string().uuid().safeParse(saleReturn[1]).success ? requestedBack : requestedBack.startsWith("/financeiro") ? requestedBack : "/financeiro";
  const entryId = String(formData.get("entry_id") || formData.get("financial_entry_id") || "");
  const amount = Number(formData.get("amount"));
  const interest = Number(formData.get("interest")||0);
  const discount = Number(formData.get("discount")||0);
  const installments = Number(formData.get("installments")||1);
  const paidAt = String(formData.get("paid_at") || todayISO());
  const firstDueDate = String(formData.get("first_due_date")||paidAt);
  const parsed = z.object({ entryId:z.string().uuid(), amount:z.number().finite().positive(), interest:z.number().finite().nonnegative(),discount:z.number().finite().nonnegative(),installments:z.number().int().min(1).max(60),paidAt:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),firstDueDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse({entryId,amount,interest,discount,installments,paidAt,firstDueDate});
  if(!parsed.success) redirect(`${q(back)}erro=Revise+os+dados+do+pagamento`);
  const accountId = String(formData.get("receiving_account_id") || "");
  // Conta a pagar de fornecedor aceita valor maior: o que passar vira crédito com o fornecedor.
  const validAccount = accountId && z.string().uuid().safeParse(accountId).success ? accountId : null;
  const { data: paymentId, error } = await db.rpc("register_payment_with_supplier_credit", { p_entry_id: entryId, p_amount: amount, p_paid_at: paidAt, p_method: String(formData.get("payment_method") || "pix"), p_notes: String(formData.get("notes") ?? ""),p_interest:interest,p_discount:discount,p_installments:installments,p_first_due_date:firstDueDate,p_account:validAccount });
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(error.message)}`);
  // Em qual conta caiu (Pix/banco): o pagamento já está gravado; se falhar, avisa sem perder a baixa.
  if (accountId && z.string().uuid().safeParse(accountId).success && paymentId) {
    const { error: accError } = await db.rpc("set_payment_account", { p_payment_id: paymentId, p_account_id: accountId });
    if (accError) { await scheduleReceipt(String(paymentId)); refreshPaymentViews(back); redirect(`${q(back)}erro=${encodeURIComponent("Pagamento registrado, mas a conta não foi gravada: " + accError.message)}`); }
  }
  await scheduleReceipt(paymentId ? String(paymentId) : null);
  refreshPaymentViews(back); redirect(`${q(back)}recebido=1`);
}

function refreshPaymentViews(back: string) {
  revalidatePath("/financeiro");
  revalidatePath("/vendas", "layout");
  revalidatePath("/pedidos", "layout");
  revalidatePath(back);
}

export async function rescheduleEntry(formData: FormData) {
  const db = await createClient();
  const entryId   = String(formData.get("entry_id") || "");
  const newDue    = String(formData.get("new_due_date") || "");
  const reason    = String(formData.get("reason") || "");
  const parsed = z.object({ entryId: z.string().uuid(), newDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse({ entryId, newDue });
  const requested = safeBack(formData.get("_back"), "/financeiro");
  const back = requested.startsWith("/financeiro") ? requested : "/financeiro";
  if (!parsed.success) redirect(`${q(back)}erro=Data+de+vencimento+inválida`);
  const { error } = await db.rpc("reschedule_entry", { p_entry_id: entryId, p_new_due_date: newDue, p_reason: reason });
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/financeiro");
  revalidatePath(back.split("?")[0]);
  redirect(`${q(back)}ok=Vencimento+renegociado`);
}

export async function toggleChecklistItem(formData: FormData) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const id = String(formData.get("id"));
  const orderId = String(formData.get("order_id"));
  const requestedBack = safeBack(formData.get("_back"), "");
  const saleReturn = requestedBack.match(/^\/vendas\/([^/?#]+)$/);
  const back = saleReturn && z.string().uuid().safeParse(saleReturn[1]).success ? requestedBack : `/pedidos/${orderId}/checklist`;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(orderId).success)
    redirect(`${q(back)}erro=Etapa+inválida`);
  const { data: step, error: stepError } = await db.from("order_checklist_items")
    .select("id,title,status,responsible_id").eq("id", id).eq("order_id", orderId).single();
  if (stepError || !step) redirect(`${q(back)}erro=Etapa+não+encontrada`);
  if (step.status !== String(formData.get("status"))) redirect(`${q(back)}erro=Etapa+já+alterada.+Atualize+a+página`);
  // Estas etapas são evidências financeiras, não tarefas manuais.
  if (["Entrada recebida", "Cobrança final", "Pagamento recebido"].includes(step.title))
    redirect(`${q(back)}erro=Atualize+esta+etapa+pelo+Financeiro`);
  const status = step.status === "concluido" ? "pendente" : "concluido";
  const values = status === "concluido"
    ? { status, completed_at: new Date().toISOString(), completed_by: user.id, responsible_id: step.responsible_id ?? user.id }
    : { status, completed_at: null, completed_by: null };
  // Uma ação conclui somente sua própria etapa. Nunca confirmar pagamentos ou outras etapas por cascata.
  let update = db.from("order_checklist_items").update(values).eq("id", id).eq("order_id", orderId).eq("status", step.status);
  if (status === "concluido") update = step.responsible_id ? update.eq("responsible_id", step.responsible_id) : update.is("responsible_id", null);
  const { data: changed, error } = await update.select("id");
  if (error || !changed?.length) redirect(`${q(back)}erro=${encodeURIComponent(error?.message ?? "Etapa alterada ou sem permissão.")}`);
  revalidatePath(`/pedidos/${orderId}`);
  revalidatePath("/vendas", "layout");
  if (saleReturn && back === requestedBack) redirect(`${back}#conferencia-medidas`);
}

const gutterItemSchema = z.object({
  category: z.string().default("Calhas"),
  product: text,
  thickness: text,
  cut: text,
  color: z.string().optional(),
  quantity: z.number().positive().max(100_000),
  meters: z.number().positive().max(10_000),
  unit_price: z.number().nonnegative().max(1_000_000),
});

const specialItemSchema = z.object({
  item_type: z.string().default("Itens Especiais"),
  product: text,
  description: z.string().default(""),
  unit: z.string().default("unidade"),
  quantity: z.number().positive().max(1_000_000),
  unit_price: z.number().nonnegative().max(1_000_000),
});

const gutterQuotePayloadSchema = z.object({
  installation_duration_minutes:z.number().int().min(1).max(14400).nullable().optional(),
  client_id: z.string().uuid(),
  discount: z.number().nonnegative(),
  freight: z.number().nonnegative(),
  notes: z.string(),
  hide_unit_prices: z.boolean().default(false),
  hide_travel_price: z.boolean().default(true),
  items: z.array(gutterItemSchema).default([]),
  special_items: z.array(specialItemSchema).default([]),
}).superRefine((payload, ctx) => {
  if (!payload.items.length && !payload.special_items.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe ao menos um item" });
  }
  const subtotal = payload.items.reduce((t, i) => t + i.quantity * i.meters * i.unit_price, 0) + payload.special_items.reduce((t, i) => t + i.quantity * i.unit_price, 0);
  if (payload.discount > subtotal + payload.freight) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Desconto maior que o subtotal" });
});

export async function saveGutterQuote(formData: FormData) {
  const db = await createClient();
  const draft = quoteDraftFrom(formData);
  const keep = draft ? `&rascunho=${draft.id}` : "";
  let payload: unknown;
  try { payload = JSON.parse(String(formData.get("payload"))); } catch { redirect(`/orcamentos/calhas?erro=Dados inválidos${keep}`); }
  const validUntil = String(formData.get("valid_until") || "").trim() || null;
  const installationDeadline = String(formData.get("installation_deadline") || "").trim() || null;
  const parsed = gutterQuotePayloadSchema.safeParse(payload);
  if (!parsed.success) redirect(`/orcamentos/calhas?erro=Revise os itens do orçamento${keep}`);
  const already = await quoteFromDraft(db, draft);
  if (already) redirect(`/orcamentos/${already}?rascunho-salvo=${draft!.id}`);
  const { data, error } = await db.rpc("save_gutter_quote_complete", {
    p_payload: { ...parsed.data, valid_until: validUntil, installation_deadline: installationDeadline },
    p_quote_id: null,
  });
  if (error || !data) redirect(`/orcamentos/calhas?erro=${encodeURIComponent(error?.message ?? "Não foi possível salvar o orçamento")}${keep}`);
  const saved = await finishQuoteDraft(db, draft, "calhas", String(data));
  if(data){const attachments=await saveDraftQuoteAttachments(String(data),formData);if(attachments.error)redirect(`/orcamentos/${data}?erro=${encodeURIComponent('Orçamento salvo. '+attachments.error)}${saved}`);}

  if (data) await schedulePdfPregeneration(db, data);
  revalidatePath("/orcamentos"); redirect(`/orcamentos/${data}${saved.replace("&", "?")}`);
}

export async function reversePayment(formData:FormData){const db=await createClient();const requested=safeBack(formData.get("_back"),"/financeiro");const back=requested.startsWith("/financeiro")?requested:"/financeiro";const id=String(formData.get("payment_id")||"");if(!z.string().uuid().safeParse(id).success)redirect(`${q(back)}erro=Pagamento inválido`);const {error}=await db.rpc("reverse_payment",{p_payment_id:id,p_notes:String(formData.get("notes")||"Estorno manual")});if(error)redirect(`${q(back)}erro=${encodeURIComponent(error.message)}`);refreshPaymentViews(back);redirect(`${q(back)}ok=Pagamento+estornado`);}

export async function updateGutterQuote(formData: FormData) {
  const db=await createClient();const quoteId=String(formData.get("quote_id")||"");let payload:unknown;
  if(!z.string().uuid().safeParse(quoteId).success)redirect("/orcamentos?erro=Orçamento inválido");
  const draft=quoteDraftFrom(formData);
  try{payload=JSON.parse(String(formData.get("payload")||"{}"));}catch{redirect(`/orcamentos/${quoteId}/editar?erro=Dados inválidos`);}
  const validUntil=String(formData.get("valid_until")||"");const installationDeadline=String(formData.get("installation_deadline")||"");
  if(typeof payload!=="object"||!payload)redirect(`/orcamentos/${quoteId}/editar?erro=Dados inválidos`);
  const p = payload as Record<string,unknown>;
  const parsed = gutterQuotePayloadSchema.safeParse(p);
  if(!parsed.success)redirect(`/orcamentos/${quoteId}/editar?erro=Revise os itens do orçamento`);
  const { data, error } = await db.rpc("save_gutter_quote_complete", {
    p_quote_id: quoteId,
    p_payload: { ...parsed.data, valid_until: validUntil.trim(), installation_deadline: installationDeadline },
  });
  if (error || !data) redirect(`/orcamentos/${quoteId}/editar?erro=${encodeURIComponent(error?.message ?? "Não foi possível salvar o orçamento")}`);
  const saved=await finishQuoteDraft(db,draft,"calhas",quoteId);
  if(data){const attachments=await saveDraftQuoteAttachments(String(data),formData);if(attachments.error)redirect(`/orcamentos/${data}?erro=${encodeURIComponent('Orçamento salvo. '+attachments.error)}${saved}`);}
  if (data) await schedulePdfPregeneration(db, String(data));
  revalidatePath("/orcamentos");redirect(`/orcamentos/${data}${saved.replace("&","?")}`);
}

// Copia vira do usuario que duplicou: vendedor = primeiro nome dele.
async function setSellerToCurrentUser(db:Awaited<ReturnType<typeof createClient>>,quoteId:string){const {data:{user}}=await db.auth.getUser();if(!user)return;const {data:p}=await db.from("profiles").select("full_name").eq("id",user.id).maybeSingle();const name=firstName(p?.full_name);if(name)await db.from("quotes").update({seller_name:name}).eq("id",quoteId);}
export async function duplicateQuote(formData:FormData){const db=await createClient();const id=String(formData.get("quote_id")||"");const {data,error}=await db.rpc("duplicate_quote",{p_quote_id:id});if(error)redirect(`/orcamentos/${id}?erro=${encodeURIComponent(error.message)}`);await setSellerToCurrentUser(db,String(data));
  // A cópia leva a forma de pagamento escolhida (CRM-007).
  const {data:src}=await db.from("quotes").select("payment_method").eq("id",id).maybeSingle();if(src?.payment_method)await db.from("quotes").update({payment_method:src.payment_method}).eq("id",String(data));revalidatePath("/orcamentos");redirect(`/orcamentos/${data}/editar`);}
export async function deleteQuote(formData:FormData){const db=await createClient();const id=String(formData.get("quote_id")||"");const {error}=await db.rpc("delete_draft_quote",{p_quote_id:id});if(error)redirect(`/orcamentos/${id}?erro=${encodeURIComponent(error.message)}`);revalidatePath("/orcamentos");redirect("/orcamentos");}

export async function updateCompanyIdentity(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!profile?.company_id) redirect("/configuracoes?erro=Empresa não encontrada");

  const values = {
    name: String(formData.get("name") ?? "").trim(),
    trade_name: String(formData.get("trade_name") ?? "").trim(),
    tax_id: String(formData.get("tax_id") ?? "").trim(),
    phone: String(formData.get("phone") ?? "").trim(),
    whatsapp: String(formData.get("whatsapp") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
    address: String(formData.get("address") ?? "").trim(),
    neighborhood: String(formData.get("neighborhood") ?? "").trim(),
    city: String(formData.get("city") ?? "").trim(),
    state: String(formData.get("state") ?? "").trim().slice(0, 2).toUpperCase(),
    website: String(formData.get("website") ?? "").trim(),
    primary_color: String(formData.get("primary_color") ?? "#234d3c"),
    accent_color: String(formData.get("accent_color") ?? "#b9d349"),
    whatsapp_phone_number_id: String(formData.get("whatsapp_phone_number_id") ?? "").trim() || null,
  };
  if (!values.name) redirect("/configuracoes?erro=Informe a razão social");

  let logoUrl: string | undefined;
  const logo = formData.get("logo");
  if (logo instanceof File && logo.size > 0) {
    if (logo.size > 2 * 1024 * 1024) redirect("/configuracoes?erro=A logo deve ter no máximo 2 MB");
    // So PNG/JPG/WEBP: SVG pode carregar script.
    const extension = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<string, string>)[logo.type];
    if (!extension) redirect("/configuracoes?erro=Envie a logo em PNG, JPG ou WEBP");
    const path = `${profile.company_id}/logo-${Date.now()}.${extension}`;
    const { error: uploadError } = await db.storage.from("company-assets").upload(path, logo, { contentType: logo.type, upsert: true });
    if (uploadError) redirect(`/configuracoes?erro=${encodeURIComponent(uploadError.message)}`);
    logoUrl = db.storage.from("company-assets").getPublicUrl(path).data.publicUrl;
  }

  const { error } = await db.from("companies").update({ ...values, ...(logoUrl ? { logo_url: logoUrl } : {}) }).eq("id", profile.company_id);
  if (error) redirect(`/configuracoes?erro=${encodeURIComponent(error.message)}`);
  // Dados da empresa mudaram: PDFs em cache dos orcamentos precisam ser gerados de novo.
  await db.from("quotes").update({ pdf_generated_at: null }).eq("company_id", profile.company_id);
  revalidatePath("/configuracoes"); revalidatePath("/orcamentos", "layout"); revalidatePath("/clientes", "layout");
  redirect("/configuracoes?salvo=1");
}

export async function approveQuote(formData: FormData) {
  const db = await createClient();
  const quoteId = String(formData.get("quote_id"));
  if (!z.string().uuid().safeParse(quoteId).success) redirect("/orcamentos?erro=Orçamento inválido");
  const back = (msg: string): never => redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent(msg)}#aprovacao`);
  const date = (k: string) => { const v = String(formData.get(k) || "").trim(); if (v && !validIsoDate(v)) back("Data inválida. Confira dia, mês e ano."); return v || null; };
  const num = (k: string) => { const v = String(formData.get(k) || "").replace(",", ".").trim(); return v === "" ? null : Number(v); };
  const method = String(formData.get("payment_method") || "");
  const rawEntry = num("entry_percent"), rawParts = num("installments_count");
  if (rawEntry !== null && (!Number.isFinite(rawEntry) || rawEntry < 0 || rawEntry > 100)) back("A entrada deve ficar entre 0% e 100%.");
  if (rawParts !== null && (!Number.isInteger(rawParts) || rawParts < 0 || rawParts > 60)) back("Informe de 0 a 60 parcelas.");
  const { entry, parts } = normalizeApprovalTerms(rawEntry, rawParts);
  // Endereço da obra e telefone preenchidos no próprio painel: gravam na obra do orçamento (ou no cliente).
  const clientId = String(formData.get("client_id") || ""), siteId = String(formData.get("client_site_id") || "");
  const address = String(formData.get("address") || "").trim().slice(0, 200), phone = String(formData.get("phone") || "").trim().slice(0, 20);
  if (address) {
    const { error: e } = siteId && z.string().uuid().safeParse(siteId).success
      ? await db.from("client_sites").update({ address }).eq("id", siteId)
      : await db.from("clients").update({ address }).eq("id", clientId);
    if (e) back(friendlyError(e.message) ?? e.message);
  }
  if (phone && z.string().uuid().safeParse(clientId).success) {
    const { error: e } = await db.from("clients").update({ phone }).eq("id", clientId);
    if (e) back(friendlyError(e.message) ?? e.message);
  }
  // Salva o que foi combinado e só então aprova: o banco confere tudo e devolve o que falta.
  const { error: saveError } = await db.from("quotes").update({
    payment_method: ["pix", "cartao", "cheque", "dinheiro", "transferencia"].includes(method) ? method : null,
    entry_percent: entry, entry_due_date: date("entry_due_date"), installments_count: parts, first_due_date: date("first_due_date"),
    production_deadline: date("production_deadline"), installation_date: date("installation_date"),
  }).eq("id", quoteId);
  if (saveError) back(friendlyError(saveError.message) ?? saveError.message);
  if (formData.get("save_only") === "1") { revalidatePath(`/orcamentos/${quoteId}`); redirect(`/orcamentos/${quoteId}?ok=${encodeURIComponent("Dados da aprovação salvos. Nada foi aprovado ainda.")}#aprovacao`); }
  const { data, error } = await db.rpc("approve_quote", { p_quote_id: quoteId, p_external_confirmed: formData.get("external_confirmed") === "1" });
  if (error) back((friendlyError(error.message) ?? error.message).replace(/^Faltam dados para aprovar: /, "Faltam dados para aprovar. "));
  revalidatePath("/orcamentos"); redirect(`/vendas/${data}?ok=${encodeURIComponent("Pedido fechado. A ordem de serviço entrou na fila de impressão (Operação › Ordens de serviço).")}`);
}

export async function saveApprovalDraft(formData: FormData) { formData.set("save_only", "1"); return approveQuote(formData); }

export async function markQuoteSent(formData: FormData) {
  const db = await createClient();
  const quoteId = String(formData.get("quote_id") || "");
  if (!z.string().uuid().safeParse(quoteId).success) redirect("/orcamentos?erro=Orçamento inválido");
  const { error } = await db.rpc("mark_quote_sent", { p_quote_id: quoteId });
  if (error) redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/orcamentos"); revalidatePath("/pipeline");
  redirect(`/orcamentos/${quoteId}`);
}

export async function revertQuoteApproval(formData: FormData) {
  const db = await createClient();
  const quoteId = String(formData.get("quote_id"));
  const { error } = await db.rpc("revert_quote_approval", { p_quote_id: quoteId });
  if (error) {
    const msg = /foreign key|23503/i.test(error.message)
      ? "O pedido já tem serviço, saída de equipe ou rateio ligado a ele. Remova esses vínculos antes de reverter a aprovação."
      : friendlyError(error.message) ?? error.message;
    redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent(msg)}`);
  }
  revalidatePath("/orcamentos"); revalidatePath("/vendas"); revalidatePath("/pedidos"); revalidatePath("/financeiro");
  redirect(`/orcamentos/${quoteId}`);
}

export async function saveAutomationRule(formData: FormData) {
  const db = await createClient();
  const ruleId = String(formData.get("rule_id")); const templateId = String(formData.get("template_id"));
  const daysBefore = Math.max(0, Math.min(30, Number(formData.get("days_before") || 0))); const body = String(formData.get("body") || "").trim();
  if (!body) redirect("/automacoes?erro=O texto da mensagem é obrigatório");
  const { error: templateError } = await db.from("message_templates").update({ body }).eq("id", templateId);
  if (templateError) redirect(`/automacoes?erro=${encodeURIComponent(templateError.message)}`);
  const { error } = await db.from("automation_rules").update({ enabled: formData.get("enabled") === "on", days_before: daysBefore, send_time: String(formData.get("send_time") || "09:00") }).eq("id", ruleId);
  if (error) redirect(`/automacoes?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/automacoes"); redirect("/automacoes?salvo=1");
}

export async function queueTestMessage(formData: FormData) {
  const db = await createClient(); const { data: { user } } = await db.auth.getUser(); if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  const phone = String(formData.get("phone") || "").replace(/\D/g, ""); const body = String(formData.get("body") || "").trim();
  if (!profile?.company_id || phone.length < 10 || !body) redirect("/automacoes?erro=Informe telefone e mensagem para o teste");
  const { error } = await db.from("outbound_messages").insert({ company_id: profile.company_id, automation_type: "manual_test", phone, body, dedupe_key: `manual-${crypto.randomUUID()}` });
  if (error) redirect(`/automacoes?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/automacoes"); redirect("/automacoes?teste=1");
}

export async function createLead(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient(); const {data:{user}}=await db.auth.getUser(); if(!user) redirect("/login");
  const {data:profile}=await db.from("profiles").select("company_id").eq("id",user.id).single(); if(!profile?.company_id) redirect("/pipeline?erro=Empresa não encontrada");
  let stageId=String(formData.get("stage_id")||""); if(!stageId){const {data:stage}=await db.from("pipeline_stages").select("id").eq("company_id",profile.company_id).order("sort_order").limit(1).single();stageId=stage?.id??"";}
  const name=String(formData.get("name")||"").trim(); if(!name||!stageId) redirect("/pipeline?erro=Informe o nome e configure as etapas do pipeline");
  const estimatedRaw=String(formData.get("estimated_value")||"").trim();const estimated=estimatedRaw?parseBRNumber(estimatedRaw):0;
  if(estimated===null||estimated<0) redirect(`/pipeline?erro=${encodeURIComponent("Valor estimado inválido. Use por exemplo 1.500,00")}`);
  const {error}=await db.from("leads").insert({company_id:profile.company_id,name,phone:String(formData.get("phone")||"").trim(),source:"Manual",lead_source_id:String(formData.get("lead_source_id")||"")||null,stage_id:stageId,owner_id:user.id,estimated_value:Number.isFinite(estimated)?estimated:0,next_action:String(formData.get("next_action")||"").trim(),next_action_date:String(formData.get("next_action_date")||"")||null,status:"aberto"});
  if(error) redirect(`/pipeline?erro=${encodeURIComponent(error.message)}`); revalidatePath("/pipeline"); redirect("/pipeline?criado=1");
}

export async function moveLeadStage(leadId:string,stageId:string,lostReason?:string) {
  const db=await createClient(); const {data:stage,error:stageError}=await db.from("pipeline_stages").select("is_won,is_lost").eq("id",stageId).single(); if(stageError) throw new Error(stageError.message);
  const status=stage.is_won?"ganho":stage.is_lost?"perdido":"aberto"; const reason=stage.is_lost?String(lostReason??"").trim().slice(0,300)||null:null; const {error}=await db.from("leads").update({stage_id:stageId,status,lost_reason:reason}).eq("id",leadId); if(error)throw new Error(error.message); revalidatePath("/pipeline");
}

export async function receivePurchaseItem(formData:FormData) {
  const db=await createClient();const itemId=String(formData.get("item_id"));const locationId=String(formData.get("location_id"));const quantity=Number(String(formData.get("quantity")||"0").replace(",","."));
  if(!itemId||!locationId||!Number.isFinite(quantity)||quantity<=0)redirect("/producao/materiais-do-pedido?erro=Informe quantidade e local de estoque");
  const {error}=await db.rpc("receive_purchase_item",{p_item_id:itemId,p_quantity:quantity,p_location_id:locationId,p_unit_cost:null,p_notes:String(formData.get("notes")||"")});
  if(error)redirect(`/producao/materiais-do-pedido?erro=${encodeURIComponent(error.message)}`);revalidatePath("/producao/materiais-do-pedido");revalidatePath("/compras");revalidatePath("/estoque");redirect("/producao/materiais-do-pedido?recebido=1");
}

export async function updateInstallationChecklist(formData:FormData) {
  const db=await createClient();const id=String(formData.get("item_id"));const installationId=String(formData.get("installation_id"));const completed=formData.get("completed")==="on";const {data:{user}}=await db.auth.getUser();if(!user)redirect("/login");
  const {error}=await db.from("installation_checklists").update({completed,completed_at:completed?new Date().toISOString():null,completed_by:completed?user.id:null,notes:String(formData.get("notes")||"").trim(),updated_at:new Date().toISOString()}).eq("id",id);
  if(error)redirect(`/instalacoes/${installationId}?erro=${encodeURIComponent(error.message)}`);
  // O ultimo item do checklist conclui a instalacao no banco: avisa o cliente tambem.
  let aviso="";
  if(completed){const {data:inst}=await db.from("installations").select("order_id,status").eq("id",installationId).maybeSingle();if(inst?.status==="concluida"&&inst.order_id)aviso=await notifyInstalled(inst.order_id);}
  revalidatePath(`/instalacoes/${installationId}`);revalidatePath("/instalacoes");redirect(`/instalacoes/${installationId}?salvo=1${aviso?`&aviso=${aviso}`:""}`);
}

export async function updateInstallationStatus(formData:FormData) {
  const db=await createClient();const id=String(formData.get("installation_id"));const status=String(formData.get("status"));if(!["agendada","em_andamento","concluida","cancelada"].includes(status))redirect(`/instalacoes/${id}?erro=Status inválido`);
  const {data:changed,error}=await db.from("installations").update({status,completed_at:status==="concluida"?new Date().toISOString():null}).eq("id",id).select("id");if(error)redirect(`/instalacoes/${id}?erro=${encodeURIComponent(friendlyError(error.message)??error.message)}`);
  if(!changed?.length)redirect(`/instalacoes/${id}?erro=${encodeURIComponent("Sem permissão para alterar esta instalação")}`);
  let aviso="";
  if(status==="concluida"){const {data:inst}=await db.from("installations").select("order_id").eq("id",id).maybeSingle();if(inst?.order_id)aviso=await notifyInstalled(inst.order_id);}
  revalidatePath(`/instalacoes/${id}`);redirect(`/instalacoes/${id}${aviso?`?aviso=${aviso}`:""}`);
}

export async function saveGutterPrice(formData:FormData) {
  const db=await createClient();const {data:{user}}=await db.auth.getUser();if(!user)redirect("/login");
  const back=safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=materia-prima");
  const {data:profile}=await db.from("profiles").select("company_id").eq("id",user.id).single();if(!profile?.company_id)redirect(`${q(back)}erro=Empresa+não+encontrada`);
  const id=String(formData.get("id")||"");const product=String(formData.get("product")||"").trim();const thickness=String(formData.get("thickness")||"");const cutMm=Number(formData.get("cut_mm"));const unitPrice=parseBRNumber(formData.get("unit_price")||"0")??NaN;
  if(!product||!thickness||!cutMm||!Number.isFinite(unitPrice)||unitPrice<0)redirect(`${q(back)}erro=Revise+produto,+espessura,+corte+e+preço`);
  const color=String(formData.get("color")||"").trim()||null;
  const values={company_id:profile.company_id,product,thickness,cut_mm:cutMm,color,unit_price:unitPrice,notes:String(formData.get("notes")||"").trim(),active:formData.get("active")==="on",updated_at:new Date().toISOString()};
  const result=id?await db.from("gutter_prices").update(values).eq("id",id):await db.from("gutter_prices").insert(values);if(result.error)redirect(`${q(back)}erro=${encodeURIComponent(pgErr(result.error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas");revalidatePath("/tabela-calhas");revalidatePath("/orcamentos/calhas");redirect(`${q(back)}salvo=1`);
}

export async function deleteGutterPrice(formData:FormData) {
  const db=await createClient();const back=safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=materia-prima");
  const {error}=await db.from("gutter_prices").delete().eq("id",String(formData.get("id")));if(error)redirect(`${q(back)}erro=${encodeURIComponent(pgErr(error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas");revalidatePath("/tabela-calhas");redirect(back);
}

export async function createManualSale(formData:FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient();let payload:unknown;try{payload=JSON.parse(String(formData.get("payload")))}catch{redirect("/vendas/nova?erro=Dados da venda inválidos");}
  const {data,error}=await db.rpc("create_manual_sale",{p_payload:payload});if(error)redirect(`/vendas/nova?erro=${encodeURIComponent(error.message)}`);await scheduleReceipt(null);revalidatePath("/vendas");revalidatePath("/financeiro");redirect(`/vendas/${data}?ok=${encodeURIComponent("Pedido fechado. A ordem de serviço entrou na fila de impressão (Operação › Ordens de serviço).")}`);
}

export async function createManualPurchase(formData:FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient();let payload:unknown;try{payload=JSON.parse(String(formData.get("payload")))}catch{redirect("/compras/nova?erro=Dados da compra inválidos");}
  const {data,error}=await db.rpc("create_manual_purchase",{p_payload:payload});if(error)redirect(`/compras/nova?erro=${encodeURIComponent(error.message)}`);
  await savePurchaseCodesAndAttachment(db,String(data),payload);
  revalidatePath("/compras");revalidatePath("/financeiro");revalidatePath("/producao/chegadas");redirect(`/compras/${data}?nova=1`);
}

/** Códigos dos itens (nota/orçamento do fornecedor) e o arquivo lido pela IA ficam na compra. Falha aqui não desfaz a compra. */
async function savePurchaseCodesAndAttachment(db:Awaited<ReturnType<typeof createClient>>,purchaseId:string,payload:unknown){
  const p=(payload??{}) as {items?:Array<{description?:string;category?:string;code?:string}>;attachment?:{path?:string;name?:string;type?:string}|null};
  const {data:me}=await selectOwnProfile<{company_id:string|null}>(db,"company_id");
  const company=me?.company_id;if(!company)return;
  const {data:rows}=await db.from("purchase_order_items").select("id,description,material_id").eq("purchase_order_id",purchaseId).order("id");
  for(const item of p.items??[]){
    const code=String(item.code??"").trim().slice(0,60);if(!code)continue;
    const name=(String(item.description??"").trim()||String(item.category??"")).toLowerCase();
    const row=(rows??[]).find(r=>String(r.description).trim().toLowerCase()===name);if(!row)continue;
    await db.from("purchase_order_items").update({code}).eq("id",row.id).is("code",null);
    if(row.material_id)await db.from("materials").update({sku:code}).eq("id",row.material_id).is("sku",null).then(()=>undefined,()=>undefined);
  }
  const a=p.attachment;
  if(a?.path&&a.path.startsWith(`${company}/`)&&!a.path.includes(".."))
    await db.from("purchase_orders").update({attachment_path:a.path,attachment_name:String(a.name??"arquivo").slice(0,120),attachment_type:String(a.type??"")}).eq("id",purchaseId);
}

export async function createWindowQuote(formData:FormData){
  normalizeRegistrationForm(formData);
  const db=await createClient();const draft=quoteDraftFrom(formData);const keep=draft?`&rascunho=${draft.id}`:"";let payload:unknown;try{payload=JSON.parse(String(formData.get("payload")||"{}"));}catch{redirect(`/orcamentos/esquadrias?erro=Dados inválidos${keep}`);}
  const parsed=z.object({client_id:z.string().uuid(),discount:z.number().nonnegative(),freight:z.number().nonnegative(),notes:z.string(),valid_until:z.string(),installation_deadline:z.string(),installation_duration_minutes:z.number().int().min(1).max(14400).nullable().optional(),hide_unit_prices:z.boolean().optional(),wvetro_number:z.string().trim().max(30).optional(),items:z.array(z.object({product:text,line:z.string(),measurements:text,glass:z.string(),accessories:z.string(),color:z.string(),quantity:z.number().positive(),unit_price:z.number().nonnegative()})).min(1)}).safeParse(payload);
  if(!parsed.success)redirect(`/orcamentos/esquadrias?erro=Revise os itens do orçamento${keep}`);
  const {hide_unit_prices:hideUnitPrices,wvetro_number:wvetroNumber,...windowPayload}=parsed.data;
  const already=await quoteFromDraft(db,draft);if(already)redirect(`/orcamentos/${already}?rascunho-salvo=${draft!.id}`);
  const {data,error}=await db.rpc("create_window_quote",{p_payload:windowPayload});if(error)redirect(`/orcamentos/esquadrias?erro=${encodeURIComponent(error.message)}${keep}`);
  const saved=data?await finishQuoteDraft(db,draft,"esquadrias",String(data)):"";
  // Proposta importada do WVetro com o total repartido: a impressão mostra só itens e total.
  if(data&&hideUnitPrices)await db.from("quotes").update({hide_unit_prices:true}).eq("id",String(data));
  // Número da obra no WVetro: o pedido o herda na aprovação.
  if(data&&wvetroNumber)await db.from("quotes").update({wvetro_number:wvetroNumber}).eq("id",String(data));
  if(data){const attachments=await saveDraftQuoteAttachments(String(data),formData);if(attachments.error)redirect(`/orcamentos/${data}?erro=${encodeURIComponent('Orçamento salvo. '+attachments.error)}${saved}`);}
  if(data)await setSellerToCurrentUser(db,String(data));
  if(data)await schedulePdfPregeneration(db,String(data));
  revalidatePath("/orcamentos");redirect(`/orcamentos/${data}${saved.replace("&","?")}`);
}

export async function saveLeadSource(formData:FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient();const {data:{user}}=await db.auth.getUser();if(!user)redirect("/login");const {data:profile}=await db.from("profiles").select("company_id").eq("id",user.id).single();if(!profile?.company_id)redirect("/configuracoes/origens-lead?erro=Empresa não encontrada");
  const id=String(formData.get("id")||"");const name=String(formData.get("name")||"").trim();const channel=String(formData.get("channel")||"outros");const sortOrder=Number(formData.get("sort_order")||0);if(!name)redirect("/configuracoes/origens-lead?erro=Informe o nome da origem");
  const values={company_id:profile.company_id,name,channel,sort_order:sortOrder,active:formData.get("active")==="on",updated_at:new Date().toISOString()};const result=id?await db.from("lead_sources").update(values).eq("id",id):await db.from("lead_sources").insert(values);if(result.error)redirect(`/configuracoes/origens-lead?erro=${encodeURIComponent(result.error.message)}`);revalidatePath("/configuracoes/origens-lead");revalidatePath("/clientes/novo");revalidatePath("/pipeline");redirect("/configuracoes/origens-lead?salvo=1");
}


export async function saveSupplier(formData:FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient();const {data:{user}}=await db.auth.getUser();if(!user)redirect("/login");
  const back=safeBack(formData.get("_back"), "/configuracoes/fornecedores");
  const {data:profile}=await db.from("profiles").select("company_id").eq("id",user.id).single();if(!profile?.company_id)redirect(`${q(back)}erro=Empresa+não+encontrada`);
  const id=String(formData.get("id")||"");const name=String(formData.get("name")||"").trim();if(!name)redirect(`${q(back)}erro=Informe+o+nome+do+fornecedor`);
  {const problem=registrationProblem({phone:String(formData.get("phone")||""),whatsapp:String(formData.get("whatsapp")||""),tax_id:String(formData.get("tax_id")||"")});if(problem)redirect(`${q(back)}erro=${encodeURIComponent(problem)}`);}
  const values={company_id:profile.company_id,name,tax_id:String(formData.get("tax_id")||"").trim()||null,phone:String(formData.get("phone")||"").trim()||null,whatsapp:String(formData.get("whatsapp")||"").trim()||null,email:String(formData.get("email")||"").trim()||null,city:String(formData.get("city")||"").trim()||null,state:String(formData.get("state")||"").trim()||null,payment_terms:String(formData.get("payment_terms")||"").trim()||null,notes:String(formData.get("notes")||"").trim()||null,status:formData.get("status_ativo")==="on"?"ativo":"inativo",updated_at:new Date().toISOString()};
  const result=id?await db.from("suppliers").update(values).eq("id",id):await db.from("suppliers").insert(values);if(result.error)redirect(`${q(back)}erro=${encodeURIComponent(pgErr(result.error.message))}`);
  revalidatePath("/configuracoes/fornecedores");revalidatePath("/fornecedores");redirect(`${q(back)}salvo=1`);
}

export async function deleteSupplier(formData:FormData) {
  const db=await createClient();const id=String(formData.get("id")||"");const back=safeBack(formData.get("_back"), "/configuracoes/fornecedores");if(!id)redirect(back);
  const {error}=await db.from("suppliers").update({deleted_at:new Date().toISOString()}).eq("id",id);if(error)redirect(`${q(back)}erro=${encodeURIComponent(pgErr(error.message))}`);
  revalidatePath("/configuracoes/fornecedores");revalidatePath("/fornecedores");redirect(back);
}

function pgErr(msg:string):string { return friendlyError(msg) ?? msg; }

export async function inviteUser(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: myProfile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!myProfile?.company_id) redirect("/configuracoes/funcionarios?erro=Empresa não encontrada");
  const { data: myRoles } = await db.from("user_roles").select("role").eq("profile_id", user.id).in("role", ["administrador", "gerente"]);
  if (!myRoles?.length) redirect("/configuracoes/funcionarios?erro=Sem permissão para criar usuários");

  const email    = String(formData.get("email")     || "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") || "").trim();
  const password = String(formData.get("password")  || "").trim();
  const allowedRoles = ["administrador","gerente","vendedor","compras","producao","estoque","instalador","financeiro","atendente"];
  const roles = formData.getAll("roles").map(String).filter(r => allowedRoles.includes(r));

  if (roles.includes("administrador") && !(await actorIsAdmin(db))) redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("Somente administrador pode criar outro administrador")}`);
  if (!email || !fullName) redirect("/configuracoes/funcionarios?erro=Informe nome e e-mail");
  if (!password || password.length < 6) redirect("/configuracoes/funcionarios?erro=Senha deve ter no mínimo 6 caracteres");

  // Verifica duplicata
  const { data: existing } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing) redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("Este e-mail já está cadastrado no sistema")}`);

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    redirect("/configuracoes/funcionarios?erro=SUPABASE_SERVICE_ROLE_KEY não configurada no servidor. Adicione nas variáveis de ambiente do Vercel.");
  }

  const { createClient: createAdmin } = await import("@supabase/supabase-js");
  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  // Cria usuário com senha definida pelo admin (sem envio de email de convite)
  const { data: newUser, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata:  { company_id: myProfile.company_id },
  });

  if (createError) redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent(createError.message)}`);

  const profileId = newUser.user?.id;
  if (!profileId) redirect("/configuracoes/funcionarios?erro=Usuário não foi criado. Tente novamente.");
  const profile = await admin.from("profiles").upsert(
    { id: profileId, company_id: myProfile.company_id, full_name: fullName, email, status: "ativo" },
    { onConflict: "id" },
  );
  const inserts = (roles.length ? roles : ["atendente"]).map(role => ({ company_id: myProfile.company_id, profile_id: profileId, role }));
  // O gatilho de novo usuario ja pode ter criado um cargo: sem duplicar.
  const roleResult = profile.error ? null : await admin.from("user_roles").upsert(inserts, { onConflict: "profile_id,role", ignoreDuplicates: true });
  const failure = profile.error ?? roleResult?.error;
  if (failure) {
    // Sem perfil ou sem cargos o funcionario nao consegue usar o sistema:
    // desfaz o usuario para o cadastro poder ser repetido.
    await admin.auth.admin.deleteUser(profileId);
    redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("Não foi possível concluir o cadastro: " + failure.message)}`);
  }

  revalidatePath("/configuracoes/funcionarios");
  redirect(`/configuracoes/funcionarios?salvo=1`);
}

export async function saveEmployee(formData:FormData) {
  normalizeRegistrationForm(formData);
  const db=await createClient();const {data:allowed}=await db.rpc("has_role",{roles:["administrador","gerente"]});if(!allowed)redirect("/configuracoes/funcionarios?erro=Sem permissão");const id=String(formData.get("id")||"");if(!id)redirect("/configuracoes/funcionarios?erro=ID inválido");
  if(!process.env.SUPABASE_SERVICE_ROLE_KEY)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY não configurada no servidor")}`);
  if(!(await actorIsAdmin(db))&&(await targetIsAdmin(id)))redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("Somente administrador pode alterar outro administrador")}`);
  const full_name=String(formData.get("full_name")||"").trim();if(!full_name)redirect("/configuracoes/funcionarios?erro=Informe o nome");
  const values={full_name,phone:String(formData.get("phone")||"").trim()||null,status:formData.get("status_ativo")==="on"?"ativo":"inativo",updated_at:new Date().toISOString()};
  const {data:changed,error}=await db.from("profiles").update(values).eq("id",id).select("id");if(error)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent(error.message)}`);
  if(!changed?.length)redirect("/configuracoes/funcionarios?erro=Funcionário não encontrado");
  // Desativado não continua logado em outro aparelho: bloqueia o login (encerra as sessões); reativar libera.
  {const {createClient:createAdmin}=await import("@supabase/supabase-js");
   const {error:banError}=await createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!).auth.admin.updateUserById(id,{ban_duration:values.status==="inativo"?"876000h":"none"});
   if(banError)console.error("Funcionário: bloqueio de acesso não aplicado:",banError.message);}
  // E-mail é o login: troca no Supabase Auth e no perfil.
  const email=String(formData.get("email")||"").trim().toLowerCase();
  if(email){
    const {data:current}=await db.from("profiles").select("email,company_id").eq("id",id).single();
    if(current&&email!==(current.email||"").toLowerCase()){
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("E-mail inválido")}`);
      if(!process.env.SUPABASE_SERVICE_ROLE_KEY)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY não configurada no servidor")}`);
      const {data:{user}}=await db.auth.getUser();if(!user)redirect("/login");
      const {data:mine}=await db.from("profiles").select("company_id").eq("id",user.id).single();
      if(!mine?.company_id||mine.company_id!==current.company_id)redirect("/configuracoes/funcionarios?erro=Usuário inválido");
      const {createClient:createAdmin}=await import("@supabase/supabase-js");
      const admin=createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!);
      const {data:taken}=await admin.from("profiles").select("id").eq("email",email).neq("id",id).maybeSingle();
      if(taken)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent("Este e-mail já está cadastrado no sistema")}`);
      const {error:authError}=await admin.auth.admin.updateUserById(id,{email,email_confirm:true});
      if(authError)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent(authError.message)}`);
      const {error:emailError}=await admin.from("profiles").update({email}).eq("id",id);
      if(emailError)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent(emailError.message)}`);
    }
  }
  revalidatePath("/configuracoes/funcionarios");redirect("/configuracoes/funcionarios?salvo=1");
}

export async function saveUserRoles(formData:FormData) {
  const db=await createClient();const {data:{user}}=await db.auth.getUser();if(!user)redirect("/login");
  const {data:myProfile}=await db.from("profiles").select("company_id").eq("id",user.id).single();if(!myProfile?.company_id)redirect("/configuracoes/funcionarios?erro=Empresa não encontrada");
  const profileId=String(formData.get("profile_id")||"");if(!profileId)redirect("/configuracoes/funcionarios?erro=Funcionário inválido");
  const allowedRoles=["administrador","gerente","vendedor","compras","producao","estoque","instalador","financeiro","atendente"];
  const roles=formData.getAll("roles").map(String).filter(role=>allowedRoles.includes(role));
  const {error}=await db.rpc("replace_user_roles",{p_profile_id:profileId,p_roles:roles});if(error)redirect(`/configuracoes/funcionarios?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/configuracoes/funcionarios");redirect("/configuracoes/funcionarios?salvo=1");
}

export async function savePermission(formData:FormData) {
  const db=await createClient();const {data:allowed}=await db.rpc("has_role",{roles:["administrador"]});if(!allowed)redirect("/configuracoes/cargos?erro=Sem permissão");
  const role=String(formData.get("role")||"");const resource=String(formData.get("resource")||"");if(!role||!resource)redirect("/configuracoes/cargos?erro=Permissão inválida");
  const {data:me}=await selectOwnProfile<{company_id:string}>(db,"company_id");if(!me?.company_id)redirect("/configuracoes/cargos?erro=Empresa não encontrada");
  // Vale só para esta empresa (a matriz global continua sendo o padrão).
  const values={company_id:me.company_id,role,resource,can_view:formData.get("can_view")==="on",can_create:formData.get("can_create")==="on",can_update:formData.get("can_update")==="on",can_delete:formData.get("can_delete")==="on",updated_at:new Date().toISOString()};
  const {error}=await db.from("company_permissions").upsert(values,{onConflict:"company_id,role,resource"});if(error)redirect(`/configuracoes/cargos?erro=${encodeURIComponent(friendlyError(error.message)??error.message)}`);
  revalidatePath("/", "layout");redirect("/configuracoes/cargos?salvo=1");
}

export async function updateQuoteSeller(formData: FormData) {
  const db = await createClient();
  const quoteId = String(formData.get("quote_id") || "");
  const sellerName = String(formData.get("seller_name") || "").trim();
  if (!quoteId) redirect("/orcamentos?erro=Orçamento inválido");
  const { error } = await db.from("quotes").update({ seller_name: sellerName || null }).eq("id", quoteId);
  if (error) redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent(error.message)}`);
  revalidatePath(`/orcamentos/${quoteId}`);
}

export async function updateQuoteTeam(formData: FormData) {
  const db = await createClient();
  const quoteId = String(formData.get("quote_id") || "");
  const field = String(formData.get("field") || "");
  const profileId = String(formData.get("profile_id") || "").trim();
  if (!quoteId || !["measurer_id", "attendant_id", "measurer_name"].includes(field)) return { error: "Dados inválidos" };
  // Medidor é um usuário OU só um nome (medidor de fora, sem login).
  const values = field === "measurer_name"
    ? { measurer_name: profileId.replace(/\s+/g, " ").slice(0, 80) || null, measurer_id: null }
    : field === "measurer_id" ? { measurer_id: profileId || null, measurer_name: null } : { attendant_id: profileId || null };
  const { error } = await db.from("quotes").update(values).eq("id", quoteId);
  if (error) return { error: /measurer_name/.test(error.message) ? "Falta rodar a atualização do banco 20261109000000_medidor_externo.sql." : error.message };
  revalidatePath(`/orcamentos/${quoteId}`);
  return { error: null };
}

// CRM-007: uma forma de pagamento só, a mesma que a aprovação confere e que gera as parcelas.
export async function updateQuotePaymentMethod(formData: FormData) {
  const db = await createClient();
  const quoteId = String(formData.get("quote_id") || "");
  if (!z.string().uuid().safeParse(quoteId).success) redirect("/orcamentos?erro=Orçamento inválido");
  const method = String(formData.get("payment_method") || "");
  if (!["pix", "cartao", "cheque", "dinheiro", "transferencia"].includes(method)) redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent("Escolha uma forma de pagamento: Pix, cartão, cheque, dinheiro ou transferência.")}`);
  const { data: current } = await db.from("quotes").select("status").eq("id", quoteId).maybeSingle();
  if (current?.status === "aprovado") redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent("Orçamento aprovado: a forma de pagamento já gerou as parcelas e não muda aqui.")}`);
  const { error } = await db.from("quotes").update({ payment_method: method }).eq("id", quoteId).neq("status", "aprovado");
  if (error) redirect(`/orcamentos/${quoteId}?erro=${encodeURIComponent(friendlyError(error.message) ?? error.message)}`);
  revalidatePath(`/orcamentos/${quoteId}`);
}

// ── Workflow Engine ──────────────────────────────────────────────────────────

export async function saveWorkflow(formData: FormData) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!profile?.company_id) redirect("/automacoes?erro=Empresa não encontrada");

  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  if (!name) redirect("/automacoes/novo?erro=Informe o nome do fluxo");

  let steps: unknown[] = [], conditions: unknown[] = [];
  try { steps = JSON.parse(String(formData.get("steps") || "[]")); } catch { steps = []; }
  try { conditions = JSON.parse(String(formData.get("conditions") || "[]")); } catch { conditions = []; }

  const values = {
    company_id: profile.company_id,
    name,
    description: String(formData.get("description") || "").trim() || null,
    // Nada executa os fluxos: nenhum é salvo como ativo.
    status: "rascunho",
    trigger_type: String(formData.get("trigger_type") || "manual"),
    trigger_config: (() => { try { return JSON.parse(String(formData.get("trigger_config") || "{}")); } catch { return {}; } })(),
    conditions,
    steps,
    updated_at: new Date().toISOString(),
  };

  if (id) {
    const { error } = await db.from("workflows").update(values).eq("id", id).eq("company_id", profile.company_id);
    if (error) redirect(`/automacoes/${id}/editar?erro=${encodeURIComponent(error.message)}`);
    revalidatePath("/automacoes");
    redirect(`/automacoes?salvo=1`);
  } else {
    const { data, error } = await db.from("workflows").insert({ ...values, created_by: user.id }).select("id").single();
    if (error) redirect(`/automacoes/novo?erro=${encodeURIComponent(error.message)}`);
    revalidatePath("/automacoes");
    redirect(`/automacoes?salvo=1`);
  }
}

export async function deleteWorkflow(formData: FormData) {
  const db = await createClient();
  const id = String(formData.get("id") || "");
  if (!id) redirect("/automacoes");
  const { error } = await db.from("workflows").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) redirect(`/automacoes?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/automacoes");
  redirect("/automacoes");
}

export async function saveMessageTemplate(formData: FormData) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!profile?.company_id) redirect("/automacoes/mensagens?erro=Empresa não encontrada");

  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  const body = String(formData.get("body") || "").trim();
  if (!name || !body) redirect("/automacoes/mensagens?erro=Nome e corpo são obrigatórios");

  const values = {
    company_id: profile.company_id,
    name,
    body,
    category: String(formData.get("category") || "geral"),
    channel: String(formData.get("channel") || "whatsapp"),
    subject: String(formData.get("subject") || "").trim() || null,
    event: "workflow",
    active: formData.get("active") !== "off",
    updated_at: new Date().toISOString(),
  };

  const result = id
    ? await db.from("message_templates").update(values).eq("id", id)
    : await db.from("message_templates").insert(values);

  if (result.error) redirect(`/automacoes/mensagens?erro=${encodeURIComponent(result.error.message)}`);
  revalidatePath("/automacoes");
  redirect("/automacoes?aba=mensagens&salvo=1");
}

export async function deleteMessageTemplate(formData: FormData) {
  const db = await createClient();
  const id = String(formData.get("id") || "");
  if (!id) redirect("/automacoes");
  const { error } = await db.from("message_templates").delete().eq("id", id);
  if (error) redirect(`/automacoes?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/automacoes");
  redirect("/automacoes?aba=mensagens");
}

export async function saveAiAgentConfig(formData: FormData) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!profile?.company_id) redirect("/agente-ia?erro=Empresa não encontrada");

  const values = {
    company_id: profile.company_id,
    active: formData.get("active") === "on",
    agent_name: String(formData.get("agent_name") || "Lia").trim(),
    openai_model: String(formData.get("openai_model") || "").trim() || DEFAULT_AI_MODEL[parseAiProvider(formData.get("ai_provider"))],
    temperature: Number(formData.get("temperature") ?? 0.3),
    auto_create_lead: formData.get("auto_create_lead") === "on",
    notify_on_premium: formData.get("notify_on_premium") === "on",
    ai_provider: parseAiProvider(formData.get("ai_provider")),
    wpp_provider: String(formData.get("wpp_provider") || "evolution"),
    updated_at: new Date().toISOString(),
  } as Record<string, unknown>;

  const groqKey = String(formData.get("groq_api_key") || "").trim();
  if (isNewSecret(groqKey)) values.groq_api_key = encryptSecret(groqKey);

  const anthropicKey = String(formData.get("anthropic_api_key") || "").trim();
  if (isNewSecret(anthropicKey)) values.anthropic_api_key = encryptSecret(anthropicKey);

  const geminiKey = String(formData.get("gemini_api_key") || "").trim();
  if (isNewSecret(geminiKey)) values.gemini_api_key = encryptSecret(geminiKey);

  const apiKey = String(formData.get("openai_api_key") || "").trim();
  if (isNewSecret(apiKey)) values.openai_api_key = encryptSecret(apiKey);

  const numberId = String(formData.get("whatsapp_number_id") || "").trim();
  if (numberId) values.whatsapp_number_id = numberId;

  const token = String(formData.get("whatsapp_token") || "").trim();
  if (isNewSecret(token)) values.whatsapp_token = encryptSecret(token);

  const evoUrl = String(formData.get("evolution_api_url") || "").trim();
  if (evoUrl) {
    const safe = safeExternalUrl(evoUrl);
    if (!safe) redirect("/agente-ia?aba=configuracoes&erro=" + encodeURIComponent("URL da Evolution API inválida: use um endereço HTTPS público."));
    values.evolution_api_url = safe;
  }

  const evoKey = String(formData.get("evolution_api_key") || "").trim();
  if (isNewSecret(evoKey)) values.evolution_api_key = encryptSecret(evoKey);

  const evoInstance = String(formData.get("evolution_instance") || "").trim();
  if (evoInstance) values.evolution_instance = evoInstance;

  const { error } = await db.from("ai_agent_config").upsert(values, { onConflict: "company_id" });
  if (error) redirect(`/agente-ia?aba=configuracoes&erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/agente-ia");
  redirect("/agente-ia?aba=configuracoes&salvo=1");
}

/** Liga/desliga a Lia (botão Pausar da Central de IA). */
export async function setAiAgentActive(formData: FormData) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!profile?.company_id) redirect("/central-ia?erro=Empresa não encontrada");
  const active = formData.get("active") === "1";
  const { error } = await db.from("ai_agent_config").upsert({ company_id: profile.company_id, active, updated_at: new Date().toISOString() }, { onConflict: "company_id" });
  if (error) redirect(`/central-ia?erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/central-ia");
  revalidatePath("/agente-ia");
  redirect("/central-ia");
}

/**
 * Testa a IA com o provedor e o modelo escolhidos na tela (mesmo antes de
 * salvar). Chaves digitadas e ainda nao salvas sao usadas so neste teste;
 * sem elas vale a chave salva. Roda no servidor; a chave nao sai daqui.
 */
/** Campo de chave alterado de verdade? O valor mascarado ("abcd***wxyz") ou criptografado
 *  que volta do formulário não pode substituir a chave salva. */
function isNewSecret(value: string) {
  return Boolean(value) && !value.includes("***") && !value.startsWith("enc:");
}

export async function testAiAgent(input: { provider?: string; model?: string; groqKey?: string; openaiKey?: string; anthropicKey?: string } = {}): Promise<{ reply?: string; error?: string }> {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { error: "Sessão expirada. Entre novamente." };
  try { consumeAiQuota(user.id); } catch (e) { if (e instanceof AiRateLimitError) return { error: e.message }; throw e; }
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  if (!profile?.company_id) return { error: "Empresa não encontrada." };
  const { data: config } = await db.from("ai_agent_config").select("ai_provider,openai_model,groq_api_key,openai_api_key,anthropic_api_key").eq("company_id", profile.company_id).maybeSingle();
  const provider = parseAiProvider(input.provider ?? config?.ai_provider);
  const typed = (value?: string) => { const v = value?.trim(); return v && isNewSecret(v) ? v : null; };
  const stored = aiProviderKey(provider, config);
  const apiKey = (provider === "groq" ? typed(input.groqKey) : provider === "anthropic" ? typed(input.anthropicKey) : typed(input.openaiKey)) ?? (stored ? decryptSecret(stored) : null);
  const model = input.model?.trim() || (provider === parseAiProvider(config?.ai_provider) ? config?.openai_model : null);
  try {
    const reply = await aiChat({
      provider,
      model,
      apiKey,
      maxTokens: 500,
      messages: [{ role: "user", content: "Teste de conexão do CRM. Responda em uma frase curta, em português, confirmando que está funcionando." }],
    });
    return reply.trim() ? { reply: reply.trim() } : { error: "A IA respondeu sem texto." };
  } catch (error) {
    return { error: aiErrorMessage(error) };
  }
}

// ── Central de Preços ─────────────────────────────────────────────────────────

export async function savePaint(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient(); const { data: { user } } = await db.auth.getUser(); if (!user) redirect("/login");
  const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=pintura");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single(); if (!profile?.company_id) redirect(back);
  const id = String(formData.get("id") || ""); const color = String(formData.get("color") || "").trim(); if (!color) redirect(`${q(back)}erro=Informe+a+cor`);
  const values = { company_id: profile.company_id, color, price_per_meter: Number(String(formData.get("price_per_meter") || "0").replace(",", ".")), notes: String(formData.get("notes") || "").trim() || null, active: formData.get("active") === "on", updated_at: new Date().toISOString() };
  const result = id ? await db.from("pricing_paints").update(values).eq("id", id) : await db.from("pricing_paints").insert(values);
  if (result.error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(result.error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(`${q(back)}salvo=1`);
}

export async function deletePaint(formData: FormData) {
  const db = await createClient(); const id = String(formData.get("id") || ""); const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=pintura");
  if (!id) redirect(back);
  const { error } = await db.from("pricing_paints").delete().eq("id", id);
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(back);
}

export async function saveSpecialPart(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient(); const { data: { user } } = await db.auth.getUser(); if (!user) redirect("/login");
  const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=pecas-especiais");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single(); if (!profile?.company_id) redirect(back);
  const id = String(formData.get("id") || ""); const item_name = String(formData.get("item_name") || "").trim(); if (!item_name) redirect(`${q(back)}erro=Informe+o+nome+da+peça`);
  const values = { company_id: profile.company_id, item_name, unit: String(formData.get("unit") || "Unidade"), unit_price: Number(String(formData.get("unit_price") || "0").replace(",", ".")), notes: String(formData.get("notes") || "").trim() || null, active: formData.get("active") === "on", updated_at: new Date().toISOString() };
  const result = id ? await db.from("pricing_special_parts").update(values).eq("id", id) : await db.from("pricing_special_parts").insert(values);
  if (result.error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(result.error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(`${q(back)}salvo=1`);
}

export async function deleteSpecialPart(formData: FormData) {
  const db = await createClient(); const id = String(formData.get("id") || ""); const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=pecas-especiais");
  if (!id) redirect(back);
  const { error } = await db.from("pricing_special_parts").delete().eq("id", id);
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(back);
}

export async function savePricingService(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient(); const { data: { user } } = await db.auth.getUser(); if (!user) redirect("/login");
  const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=servicos");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single(); if (!profile?.company_id) redirect(back);
  const id = String(formData.get("id") || ""); const service_name = String(formData.get("service_name") || "").trim(); if (!service_name) redirect(`${q(back)}erro=Informe+o+nome+do+serviço`);
  const values = { company_id: profile.company_id, service_name, unit: String(formData.get("unit") || "Serviço"), price: Number(String(formData.get("price") || "0").replace(",", ".")), notes: String(formData.get("notes") || "").trim() || null, active: formData.get("active") === "on", updated_at: new Date().toISOString() };
  const result = id ? await db.from("pricing_services").update(values).eq("id", id) : await db.from("pricing_services").insert(values);
  if (result.error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(result.error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(`${q(back)}salvo=1`);
}

export async function deletePricingService(formData: FormData) {
  const db = await createClient(); const id = String(formData.get("id") || ""); const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=servicos");
  if (!id) redirect(back);
  const { error } = await db.from("pricing_services").delete().eq("id", id);
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(back);
}

export async function saveCommercialTable(formData: FormData) {
  normalizeRegistrationForm(formData);
  const db = await createClient(); const { data: { user } } = await db.auth.getUser(); if (!user) redirect("/login");
  const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=tabelas-comerciais");
  const { data: profile } = await db.from("profiles").select("company_id").eq("id", user.id).single(); if (!profile?.company_id) redirect(back);
  const id = String(formData.get("id") || ""); const name = String(formData.get("name") || "").trim(); if (!name) redirect(`${q(back)}erro=Informe+o+nome+da+tabela`);
  const adjustmentType = String(formData.get("adjustment_type") || "desconto");
  if (!["desconto","acrescimo","multiplicador"].includes(adjustmentType)) redirect(`${q(back)}erro=Tipo+de+ajuste+inválido`);
  const values = { company_id: profile.company_id, name, description: String(formData.get("description") || "").trim() || null, adjustment_type: adjustmentType, adjustment_value: Number(String(formData.get("adjustment_value") || "0").replace(",", ".")), active: formData.get("active") === "on", updated_at: new Date().toISOString() };
  const result = id ? await db.from("pricing_commercial_tables").update(values).eq("id", id) : await db.from("pricing_commercial_tables").insert(values);
  if (result.error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(result.error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(`${q(back)}salvo=1`);
}

export async function deleteCommercialTable(formData: FormData) {
  const db = await createClient(); const id = String(formData.get("id") || ""); const back = safeBack(formData.get("_back"), "/configuracoes/tabela-calhas?aba=tabelas-comerciais");
  if (!id) redirect(back);
  const { error } = await db.from("pricing_commercial_tables").delete().eq("id", id);
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(pgErr(error.message))}`);
  revalidatePath("/configuracoes/tabela-calhas"); revalidatePath("/tabela-calhas"); redirect(back);
}

export async function resetUserPassword(formData: FormData) {
  const back = "/configuracoes/funcionarios";
  const profileId = String(formData.get("profile_id") || "");
  const password = String(formData.get("new_password") || "").trim();
  if (!profileId) redirect(`${q(back)}erro=ID inválido`);
  if (password.length < 6) redirect(`${q(back)}erro=${encodeURIComponent("A nova senha deve ter no mínimo 6 caracteres")}`);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) redirect(`${q(back)}erro=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY não configurada no servidor")}`);
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: actorRoles } = await db.from("user_roles").select("role").eq("profile_id", user.id).in("role", ["administrador", "gerente"]);
  if (!actorRoles?.length) redirect(`${q(back)}erro=Sem permissão`);
  const { createClient: createAdmin } = await import("@supabase/supabase-js");
  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: actorProfile } = await db.from("profiles").select("company_id").eq("id", user.id).single();
  const { data: targetProfile } = await admin.from("profiles").select("company_id,full_name").eq("id", profileId).single();
  if (!actorProfile?.company_id || targetProfile?.company_id !== actorProfile.company_id) redirect(`${q(back)}erro=Usuário inválido`);
  if (profileId !== user.id && !(await actorIsAdmin(db)) && (await targetIsAdmin(profileId))) redirect(`${q(back)}erro=${encodeURIComponent("Somente administrador pode trocar a senha de outro administrador")}`);
  // Define a senha direto (sem depender de e-mail), como no cadastro do usuário.
  const { error } = await admin.auth.admin.updateUserById(profileId, { password });
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(error.message)}`);
  revalidatePath(back);
  redirect(`${q(back)}senha=${encodeURIComponent(targetProfile?.full_name || "usuário")}`);
}

export async function advanceProductionStep(formData: FormData) {
  const db = await createClient();
  const productionOrderId = String(formData.get("production_order_id") || "");
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const responsibleId = String(formData.get("responsible_id") || "") || user.id;
  const notes = String(formData.get("notes") || "") || null;
  if (!productionOrderId) redirect("/producao");
  const { data: nextStep, error } = await db.rpc("advance_production_step", {
    p_production_order_id: productionOrderId, p_responsible_id: responsibleId, p_notes: notes,
  });
  const back = formData.get("_list") === "1" ? "/producao" : `/producao/${productionOrderId}`;
  if (error) redirect(`${back}?erro=${encodeURIComponent(error.message)}`);
  // Etapa "Instalacao" concluida: avisa o cliente pelo WhatsApp (uma vez por pedido).
  let aviso = "";
  const { data: po } = await db.from("production_orders").select("order_id,flow_type,current_step").eq("id", productionOrderId).maybeSingle();
  // Avisos internos são enfileirados pelo banco, inclusive quando a origem é a OS por QR.
  if (po && po.flow_type !== "esquadrias" && nextStep === 7) aviso = await notifyInstalled(po.order_id);
  revalidatePath("/producao");
  redirect(`${back}${aviso ? `?aviso=${aviso}` : ""}`);
}
