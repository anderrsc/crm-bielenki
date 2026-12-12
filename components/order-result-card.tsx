// Resultado do pedido na própria tela do pedido (CRM-016): receita, custo e margem sem abrir planilha.
import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { money } from "@/lib/utils";
import { orderResultStatus, type OrderResult } from "@/lib/order-result";

export async function OrderResultCard({ orderId }: { orderId: string }) {
  const db = await getRequestClient();
  // Quem não tem acesso ao financeiro não recebe linha (a visão respeita a permissão): o cartão simplesmente não aparece.
  const { data } = await db.from("v_order_result").select("*").eq("order_id", orderId).maybeSingle();
  const r = data as OrderResult | null;
  if (!r) return null;
  const s = orderResultStatus(r);
  const cost = Number(r.cost_realized) + Number(r.cost_committed);
  return <section className="card mt-5 p-5" aria-label="Resultado do pedido">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Resultado do pedido</h2>
      <span className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${s.over ? "bg-red-50 text-red-700" : s.noForecast ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700"}`}>{s.label}</span>
    </div>
    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
      <div><dt className="text-xs text-ink/55">Receita</dt><dd className="font-semibold" data-testid="resultado-receita">{money(Number(r.revenue))}</dd></div>
      <div><dt className="text-xs text-ink/55">Recebido</dt><dd className="font-semibold">{money(Number(r.received))}</dd></div>
      <div><dt className="text-xs text-ink/55">Custo previsto</dt><dd className="font-semibold">{r.expected_cost == null ? "Não informado" : money(Number(r.expected_cost))}</dd></div>
      <div><dt className="text-xs text-ink/55">Custo realizado + comprometido</dt><dd className="font-semibold">{money(cost)}</dd></div>
      <div><dt className="text-xs text-ink/55">Margem atual</dt><dd className={`font-semibold ${Number(r.margin_current) < 0 ? "text-red-700" : ""}`} data-testid="resultado-margem">{money(Number(r.margin_current))}</dd></div>
    </dl>
    <p className="mt-3 text-xs"><Link className="font-semibold text-forest underline" href={`/financeiro/obras?q=${encodeURIComponent(r.order_number)}&situacao=todas`}>Ver detalhes em Resultado por obra</Link></p>
  </section>;
}
