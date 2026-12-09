// Instalação marcada como concluída pelas telas do CRM: o aviso ao cliente NÃO sai mais sozinho.
// A mensagem entra na fila de aprovação (Pós-instalação); o banco garante uma por pedido.
import { createClient as createAdmin } from "@supabase/supabase-js";

/** "queued": mensagem aguardando aprovação; "skipped": já havia acompanhamento (ou banco sem a atualização). */
export async function notifyInstalled(orderId: string): Promise<"queued" | "skipped"> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return "skipped";
  try {
    const db = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    // Retirada na empresa não tem instalação: nada de mensagem de pós-instalação.
    const { data: type } = await db.from("orders").select("sale_type:sale_types(requires_installation)").eq("id", orderId).maybeSingle();
    const flags = (type as unknown as { sale_type?: { requires_installation: boolean | null } | null } | null)?.sale_type;
    if (flags?.requires_installation === false) return "skipped";
    const { data, error } = await db.rpc("os_queue_installed", { p_order_id: orderId });
    if (error) { console.error("Pós-instalação:", error.message); return "skipped"; }
    return data === true ? "queued" : "skipped";
  } catch (error) {
    console.error("Pós-instalação:", error instanceof Error ? error.message : error);
    return "skipped";
  }
}
