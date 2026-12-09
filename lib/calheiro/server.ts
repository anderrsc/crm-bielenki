import "server-only";
import { createClient as createAdmin, type SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { getAuthUser, getRequestClient } from "@/lib/supabase/server";
import type { GutterPrice } from "@/lib/gutters";
import type { GutterQuoteRates } from "@/lib/gutter-quote-pricing";

export type Calheiro = {
  id: string; company_id: string; name: string; business_name: string | null; phone: string | null; email: string | null;
  document: string | null; logo_path: string | null; discount_percent: number | null; status: string;
};
export type CalheiroContext = { calheiro: Calheiro; discount: number; pix: number; companyName: string };

export const CALHEIRO_BUCKET = "calheiro-files";

/** Cliente com a chave de serviço: só no servidor, sempre filtrando pelo calheiro logado. */
export function serviceClient(): SupabaseClient {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY não configurada no servidor");
  return createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}

/** Calheiro logado (ativo). Quem não é calheiro volta para o CRM ou para o login. */
export async function requireCalheiro(): Promise<CalheiroContext> {
  const db = await getRequestClient();
  const user = await getAuthUser(db);
  if (!user) redirect("/login");
  const { data } = await db.from("calheiros").select("id,company_id,name,business_name,phone,email,document,logo_path,discount_percent,status").eq("id", user.id).maybeSingle();
  if (!data) redirect("/dashboard");
  const calheiro = data as Calheiro;
  if (calheiro.status !== "ativo") {
    await db.auth.signOut();
    redirect("/login?aviso=inativo");
  }
  const { data: company } = await serviceClient().from("companies").select("name,calheiro_discount_percent,calheiro_pix_percent").eq("id", calheiro.company_id).single();
  return {
    calheiro,
    discount: Number(calheiro.discount_percent ?? company?.calheiro_discount_percent ?? 25),
    pix: Number(company?.calheiro_pix_percent ?? 5),
    companyName: company?.name ?? "Marquinhos Calhas",
  };
}

/** Tabela da empresa (preços cheios). O calheiro não lê a tabela pela API: vem daqui. */
export async function loadCompanyPricing(companyId: string): Promise<{ prices: GutterPrice[]; rates: GutterQuoteRates }> {
  const admin = serviceClient();
  const prices: GutterPrice[] = [];
  for (let start = 0; ; start += 1000) {
    const { data, error } = await admin.from("gutter_prices")
      .select("id,product,category,unit,thickness,cut_mm,color,unit_price,notes,active")
      .eq("company_id", companyId).eq("active", true).order("id").range(start, start + 999);
    if (error) throw new Error(`Não foi possível carregar a tabela: ${error.message}`);
    prices.push(...(data ?? []) as GutterPrice[]);
    if (!data || data.length < 1000) break;
  }
  const [matrix, paints] = await Promise.all([
    admin.from("aluminum_price_matrix").select("thickness,cut_mm,price_per_meter").eq("company_id", companyId).order("updated_at", { ascending: false }).order("id"),
    admin.from("pricing_paints").select("color,price_per_meter").eq("company_id", companyId).eq("active", true).order("color"),
  ]);
  if (matrix.error || paints.error) throw new Error(`Não foi possível carregar a tabela: ${matrix.error?.message ?? paints.error?.message}`);
  return { prices, rates: { matrix: matrix.data ?? [], paints: paints.data ?? [] } };
}

export async function signedUrls(paths: (string | null | undefined)[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter((p): p is string => !!p))];
  if (!list.length) return {};
  const { data } = await serviceClient().storage.from(CALHEIRO_BUCKET).createSignedUrls(list, 60 * 60);
  return Object.fromEntries((data ?? []).filter(d => d.signedUrl && d.path).map(d => [d.path as string, d.signedUrl as string]));
}
