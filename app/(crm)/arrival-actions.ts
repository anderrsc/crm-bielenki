"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/friendly-error";

const schema = z.object({
  po: z.uuid(),
  items: z.array(z.object({ id: z.uuid(), quantity: z.number().positive().max(1e9) })).min(1).max(200),
  note: z.string().max(300),
});
const BACK = "/producao/chegadas";

export async function confirmArrival(form: FormData) {
  let items: unknown;
  try { items = JSON.parse(String(form.get("items") || "[]")); } catch { items = null; }
  const parsed = schema.safeParse({ po: String(form.get("po_id") || ""), items, note: String(form.get("note") || "").trim() });
  if (!parsed.success) redirect(`${BACK}?erro=${encodeURIComponent("Marque o que chegou e confira as quantidades.")}`);
  const db = await createClient();
  const { data, error } = await db.rpc("confirm_material_arrival", { p_po: parsed.data.po, p_items: parsed.data.items, p_note: parsed.data.note || null });
  if (error) redirect(`${BACK}?erro=${encodeURIComponent(friendlyError(error.message) ?? "Não foi possível confirmar. Tente de novo.")}`);
  for (const path of ["/producao", "/compras", "/estoque", "/obras", "/pedidos", "/agenda", "/dashboard"]) revalidatePath(path, "layout");
  const complete = (data as { complete?: boolean } | null)?.complete;
  redirect(`${BACK}?ok=${encodeURIComponent(complete ? "Chegada confirmada: compra completa." : "Chegada confirmada. O que falta continua na lista.")}`);
}
