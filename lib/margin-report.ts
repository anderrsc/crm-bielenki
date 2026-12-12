// Margem por tipo de produto (CRM-028): soma exatamente as mesmas linhas de v_order_result
// que o "Resultado por obra" mostra, sem pedidos de teste nem cancelados.
export type MarginRow = { order_id: string; sale_type_id: string | null; operational_status: string; revenue: number; cost_realized: number; cost_committed: number; margin_current: number };
export type MarginGroup = { name: string; orders: number; revenue: number; cost: number; margin: number; marginPct: number | null };

const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100);

export function marginByType(rows: MarginRow[], typeNames: Record<string, string>, testOrderIds: Set<string>): MarginGroup[] {
  const acc = new Map<string, { orders: number; revenue: number; cost: number; margin: number }>();
  for (const r of rows) {
    if (testOrderIds.has(r.order_id) || r.operational_status === "cancelado") continue;
    const name = (r.sale_type_id && typeNames[r.sale_type_id]) || "Sem tipo";
    const g = acc.get(name) ?? { orders: 0, revenue: 0, cost: 0, margin: 0 };
    g.orders += 1;
    g.revenue += cents(r.revenue);
    g.cost += cents(r.cost_realized) + cents(r.cost_committed);
    g.margin += cents(r.margin_current);
    acc.set(name, g);
  }
  return [...acc.entries()].map(([name, g]) => ({
    name, orders: g.orders, revenue: g.revenue / 100, cost: g.cost / 100, margin: g.margin / 100,
    marginPct: g.revenue ? Math.round((g.margin / g.revenue) * 1000) / 10 : null,
  })).sort((a, b) => b.revenue - a.revenue);
}
