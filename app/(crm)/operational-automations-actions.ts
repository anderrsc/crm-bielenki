"use server";
// CRM-027: ligar/desligar e ajustar o prazo das automações operacionais. O banco só deixa administrador e gerente.
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const schema = z.object({ id: z.uuid(), enabled: z.boolean(), days: z.number().int().min(0).max(60) });
const PAGE = "/automacoes?aba=operacionais";

export async function saveOperationalAutomation(formData: FormData) {
  const parsed = schema.safeParse({ id: formData.get("id"), enabled: formData.get("enabled") === "on", days: Number(formData.get("days")) });
  if (!parsed.success) redirect(`${PAGE}&erro=${encodeURIComponent("Prazo inválido (use de 0 a 60 dias).")}`);
  const db = await createClient();
  const { data, error } = await db.from("operational_automations").update({ enabled: parsed.data.enabled, days: parsed.data.days, updated_at: new Date().toISOString() }).eq("id", parsed.data.id).select("id");
  if (error || !data?.length) redirect(`${PAGE}&erro=${encodeURIComponent("Sem permissão para mudar esta regra (só administrador e gerente).")}`);
  revalidatePath("/automacoes");
  redirect(`${PAGE}&salvo=1`);
}
