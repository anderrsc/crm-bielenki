// Parte da página do QR que roda só no servidor: usa a chave de serviço, porque quem escaneia não faz login.
import { createClient as createAdmin } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { sendOutcomeUnknown, sendWhatsAppMedia, sendWhatsAppText } from "@/lib/whatsapp/send";
import { channelCredentials, defaultChannel } from "@/lib/whatsapp/channels";
import { ISSUE_KINDS, type FactoryState } from "@/lib/factory-os";

export function factoryAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createAdmin(url, key, { auth: { persistSession: false } }) : null;
}

export const validToken = (token: string) => /^[0-9a-f]{64}$/.test(token);

/** Mensagem para o celular. Erros de regra vêm do banco já em português. */
export function qrErrorText(message: string) {
  if (message.includes("LINK_INVALIDO")) return "Este QR code não vale mais. Peça uma OS nova no escritório.";
  if (message.includes("LINK_EXPIRADO")) return "Este pedido já foi concluído e o link expirou.";
  if (/function|relation|column|schema|fetch failed|timeout|violates|syntax|uuid/i.test(message)) {
    console.error("OS por QR:", message.slice(0, 400));
    return "Não foi possível concluir agora. Tente de novo ou avise o escritório.";
  }
  return message;
}

export async function loadQrState(token: string): Promise<{ state: (FactoryState & { company_id: string }) | null; error: string | null; retry?: boolean }> {
  const db = factoryAdmin();
  if (!db || !validToken(token)) return { state: null, error: qrErrorText("LINK_INVALIDO") };
  const { data, error } = await db.rpc("factory_qr_state", { p_token: token });
  if (error || !data) return { state: null, error: qrErrorText(error?.message ?? "LINK_INVALIDO"), retry: Boolean(error && error.code !== "P0001") };
  // Registro de acesso (QA-013): não impede a página de abrir se falhar.
  await db.rpc("os_qr_log_access", { p_token: token }).then(() => undefined, () => undefined);
  return { state: data as FactoryState & { company_id: string }, error: null };
}

/** Avisa no WhatsApp os números escolhidos. O aviso dentro do sistema já foi gravado pelo banco. */
export async function alertFactoryIssue(state: FactoryState & { company_id: string }, issue: { worker: string; kind: string; description: string; photos: number }) {
  await sendOsAlert(state.company_id, issueLines("na produção", state.order.number, state.client.name, issue), `/ordens-servico/fabrica/${state.order.id}`, "problema");
}

export const issueLines = (where: string, number: string, client: string, issue: { worker: string; kind: string; description: string; photos: number }) => [
  `⚠️ Problema ${where} — ${number}`,
  `Cliente: ${client}`,
  `${ISSUE_KINDS[issue.kind] ?? issue.kind}, avisado por ${issue.worker}`,
  issue.description ? `“${issue.description}”` : "",
  issue.photos ? `Fotos: ${issue.photos}` : "",
];

/** Imagens dos avisos (public/avisos): logo da empresa e uma faixa com a situação. */
export type AlertImage = "concluido" | "nao-concluido" | "problema" | "sem-resposta";

/** Manda o aviso, pelo número da empresa, para os contatos cadastrados nos avisos da OS: a imagem com o texto de legenda. */
export async function sendOsAlert(companyId: string, lines: string[], link: string, image?: AlertImage) {
  const db = factoryAdmin();
  if (!db) return;
  const { data: phones } = await db.from("os_alert_phones").select("phone").eq("company_id", companyId).eq("active", true);
  if (!phones?.length) return;
  const [{ data: cfg }, { data: company }, channel] = await Promise.all([
    db.from("ai_agent_config").select("*").eq("company_id", companyId).maybeSingle(),
    db.from("companies").select("whatsapp_phone_number_id").eq("id", companyId).maybeSingle(),
    defaultChannel(db, companyId).catch(() => null),
  ]);
  const credentials = channelCredentials(cfg, channel, { companyPhoneNumberId: company?.whatsapp_phone_number_id });
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const body = [...lines, site ? `${site}${link}` : ""].filter(Boolean).join("\n");
  // Sem o arquivo da imagem o aviso vai só em texto: o recado nunca deixa de sair por causa do enfeite.
  const bytes = image ? await readFile(path.join(process.cwd(), "public", "avisos", `${image}.png`)).catch(() => null) : null;
  for (const { phone } of phones) {
    try {
      if (bytes) {
        try { await sendWhatsAppMedia(credentials, String(phone), { bytes, mime: "image/png", name: `${image}.png`, caption: body, kind: "image" }); continue; }
        // Sem confirmação do WhatsApp a imagem pode ter chegado: não manda de novo em texto.
        catch (error) { if (sendOutcomeUnknown(error)) throw error; console.error("Aviso da OS: imagem não enviada, indo em texto:", error instanceof Error ? error.message : error); }
      }
      await sendWhatsAppText(credentials, String(phone), body);
    }
    catch (error) { console.error("Aviso da OS não enviado:", error instanceof Error ? error.message : error); }
  }
}
