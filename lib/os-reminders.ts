import type { SupabaseClient } from "@supabase/supabase-js";
import { sendOsAlert } from "@/lib/factory-os-server";

/** Cliente sem confirmar há 2 dias: avisa (uma vez) os números cadastrados. */
export async function runOsReminders(db: SupabaseClient) {
  const { data, error } = await db.rpc("os_collect_reminders");
  // Banco ainda sem a atualização: não há o que lembrar.
  if (error) { if (!/os_collect_reminders|function/.test(error.message)) console.error("Lembrete do pós-instalação:", error.message); return; }
  for (const r of (data ?? []) as { company_id: string; reference: string; client_name: string; message_sent: boolean }[]) {
    await sendOsAlert(r.company_id, [
      `⏳ Sem confirmação há 2 dias — ${r.reference}`,
      `Cliente: ${r.client_name}`,
      r.message_sent ? "A mensagem foi enviada e o cliente ainda não confirmou." : "A mensagem ao cliente ainda não foi enviada.",
    ], "/ordens-servico/pos-instalacao", "sem-resposta");
  }
}
