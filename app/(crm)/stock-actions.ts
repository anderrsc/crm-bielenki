"use server";
// Estoque: sobra devolvida depois do corte e ajustes do cadastro do material (mínimo e peso por metro).
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { q, safeBack } from "@/lib/back-url";

// "2,5" e "1.234,5" (com vírgula) seguem o jeito brasileiro; sem vírgula, o ponto é decimal ("0.339").
const toNumber = (milhar: boolean) => (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (t.includes(",")) return t.replace(/\./g, "").replace(",", ".");
  // Em quilos e quantidades, "1.000" e "12.500" são milhares (como em crm_private.num_br); "0.5" segue decimal.
  return milhar && /^[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t;
};
const decimal = z.preprocess(toNumber(false), z.coerce.number());
const quantidade = z.preprocess(toNumber(true), z.coerce.number());

export async function returnLeftover(form: FormData) {
  const back = safeBack(form.get("_back"), "/estoque");
  const p = z.object({ order_id: z.uuid(), material_id: z.uuid(), quantity: quantidade.pipe(z.number().positive().max(100000)), reason: z.string().trim().min(3).max(300) })
    .safeParse(Object.fromEntries(form));
  if (!p.success) redirect(`${q(back)}erro=${encodeURIComponent("Escolha o material, informe quanto sobrou e o motivo")}`);
  const db = await createClient();
  const { data, error } = await db.rpc("stock_return_leftover", { p_order: p.data.order_id, p_material: p.data.material_id, p_quantity: p.data.quantity, p_reason: p.data.reason });
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(error.message)}`);
  for (const r of ["/estoque", `/estoque/${p.data.material_id}`, "/producao", back.split("?")[0]]) revalidatePath(r);
  redirect(`${q(back)}${back.startsWith("/producao") ? "aviso=sobra&ok" : "ok"}=${encodeURIComponent(`Sobra de ${Number(data ?? p.data.quantity).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} devolvida ao estoque`)}`);
}

export async function adjustInventory(form: FormData) {
  const p = z.object({ material_id: z.uuid(), location_id: z.uuid(), counted: quantidade.pipe(z.number().min(0).max(10000000)), reason: z.string().trim().min(5).max(300) })
    .safeParse(Object.fromEntries(form));
  const back = `/estoque/${p.success ? p.data.material_id : String(form.get("material_id") ?? "")}`;
  if (!p.success) redirect(`${q(back)}erro=${encodeURIComponent("Escolha o local, informe a quantidade contada e o motivo (pelo menos 5 letras)")}`);
  const db = await createClient();
  const { data, error } = await db.rpc("stock_inventory_adjust", { p_material: p.data.material_id, p_location: p.data.location_id, p_counted: p.data.counted, p_reason: p.data.reason });
  if (error) redirect(`${q(back)}erro=${encodeURIComponent(error.message)}`);
  revalidatePath("/estoque"); revalidatePath(back);
  redirect(`${q(back)}ok=${encodeURIComponent(`Inventário registrado (diferença de ${Number(data ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 })})`)}`);
}

export async function updateMaterialStockSettings(form: FormData) {
  const p = z.object({
    id: z.uuid(),
    minimum_stock: quantidade.pipe(z.number().min(0).max(1000000)),
    kg_por_metro: z.preprocess(v => v === "" || v == null ? null : v, decimal.pipe(z.number().positive().max(100)).nullable()),
  }).safeParse(Object.fromEntries(form));
  const back = `/estoque/${p.success ? p.data.id : String(form.get("id") ?? "")}`;
  if (!p.success) redirect(`${q(back)}erro=${encodeURIComponent("Revise o estoque mínimo e o peso por metro")}`);
  const db = await createClient();
  const { data, error } = await db.from("materials").update({ minimum_stock: p.data.minimum_stock, kg_por_metro: p.data.kg_por_metro }).eq("id", p.data.id).select("id");
  if (error || !data?.length) redirect(`${q(back)}erro=${encodeURIComponent(error?.message ?? "Sem permissão para alterar este material")}`);
  revalidatePath("/estoque"); revalidatePath(back);
  redirect(`${q(back)}ok=${encodeURIComponent("Material atualizado")}`);
}
