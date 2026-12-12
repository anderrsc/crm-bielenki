import { getRequestClient } from "@/lib/supabase/server";
import { money } from "@/lib/utils";
import { marginByType, type MarginRow } from "@/lib/margin-report";

/** Margem por tipo de venda, para pedidos criados no período. Some para quem não tem acesso ao financeiro. */
export async function MarginReport({ from, to }: { from: string; to: string }) {
  const db = await getRequestClient();
  const [res, types, tests] = await Promise.all([
    db.from("v_order_result").select("order_id,sale_type_id,operational_status,revenue,cost_realized,cost_committed,margin_current").gte("created_at", from).lte("created_at", `${to}T23:59:59-03:00`).limit(5000),
    db.from("sale_types").select("id,name"),
    db.from("orders").select("id").eq("is_test", true).limit(5000),
  ]);
  if (res.error || !res.data?.length) return null;
  const names = Object.fromEntries(((types.data ?? []) as { id: string; name: string }[]).map(t => [t.id, t.name]));
  const groups = marginByType(res.data as unknown as MarginRow[], names, new Set(((tests.data ?? []) as { id: string }[]).map(t => t.id)));
  if (!groups.length) return null;
  return (
    <section className="card mt-5 p-5" aria-label="Margem por tipo" data-testid="margin-report">
      <h2 className="font-semibold">Margem por tipo de venda</h2>
      <p className="mt-1 text-xs text-ink/60">Pedidos criados no período, sem cancelados nem de teste. Os valores são a soma do Resultado por obra (receita menos custo realizado e comprometido).</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-ink/55"><th className="py-2 pr-3">Tipo</th><th className="pr-3">Pedidos</th><th className="pr-3">Receita</th><th className="pr-3">Custo</th><th className="pr-3">Margem</th><th>%</th></tr></thead>
          <tbody>{groups.map(g => (
            <tr key={g.name} className="border-t border-sand">
              <td className="py-2 pr-3 font-medium">{g.name}</td><td className="pr-3">{g.orders}</td><td className="pr-3">{money(g.revenue)}</td><td className="pr-3">{money(g.cost)}</td>
              <td className={`pr-3 font-semibold ${g.margin < 0 ? "text-red-700" : ""}`}>{money(g.margin)}</td><td>{g.marginPct === null ? "—" : `${g.marginPct.toLocaleString("pt-BR")}%`}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </section>
  );
}
