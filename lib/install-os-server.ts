// Parte da página do QR de instalação que roda só no servidor (quem escaneia não faz login).
import { factoryAdmin, qrErrorText, sendOsAlert, validToken } from "@/lib/factory-os-server";
import type { InstallState } from "@/lib/install-os";

type Loaded = { state: (InstallState & { company_id: string }) | null; error: string | null; retry?: boolean };

export async function loadInstallState(token: string): Promise<Loaded> {
  const db = factoryAdmin();
  if (!db || !validToken(token)) return { state: null, error: qrErrorText("LINK_INVALIDO") };
  const { data, error } = await db.rpc("install_qr_state", { p_token: token });
  if (error || !data) return { state: null, error: qrErrorText(error?.message ?? "LINK_INVALIDO"), retry: Boolean(error && error.code !== "P0001") };
  // Registro de acesso (QA-013): não impede a página de abrir se falhar.
  await db.rpc("os_qr_log_access", { p_token: token }).then(() => undefined, () => undefined);
  return { state: data as InstallState & { company_id: string }, error: null };
}

/** Avisa os números escolhidos quando a instalação termina ou não (mensagem interna; o cliente não recebe nada). */
export async function alertInstall(state: InstallState & { company_id: string }, info: { done: boolean; worker: string; reason?: string | null; note?: string | null; final?: boolean; waitingOffice?: boolean; media: number }) {
  await sendOsAlert(state.company_id, [
    info.done ? `✅ ${state.type === "pedido" ? "Instalação concluída" : "Serviço concluído"} — ${state.number}` : `⛔ Não concluído — ${state.number}`,
    `Cliente: ${state.client.name}`,
    `Por ${info.worker}`,
    info.reason ? `Motivo: ${info.reason}` : "",
    info.note ? `“${info.note}”` : "",
    info.done && info.final === false && state.phases.length > 1 ? "Falta instalar a outra fase." : "",
    info.waitingOffice ? "Falta o escritório informar o valor e concluir o serviço." : "",
    info.media ? `Fotos/vídeos: ${info.media}` : "",
    !info.done || info.final !== false ? "A mensagem ao cliente aguarda aprovação em Pós-instalação (ou mande a Lia: /avisar)." : "",
  ], state.order_id ? `/ordens-servico/fabrica/${state.order_id}` : `/servicos/${state.service_id}`, info.done ? "concluido" : "nao-concluido");
}
