import { describe, expect, it } from "vitest";
import { marginByType, type MarginRow } from "@/lib/margin-report";

const row = (o: Partial<MarginRow>): MarginRow => ({ order_id: "o", sale_type_id: "t1", operational_status: "novo", revenue: 1000, cost_realized: 300, cost_committed: 100, margin_current: 600, ...o });

describe("margem por tipo", () => {
  it("soma por tipo e confere com a soma das obras", () => {
    const rows = [row({ order_id: "a" }), row({ order_id: "b", revenue: 500.5, margin_current: 100.5 }), row({ order_id: "c", sale_type_id: "t2", revenue: 200, margin_current: 50 })];
    const g = marginByType(rows, { t1: "Calhas", t2: "Esquadrias" }, new Set());
    expect(g.map(x => x.name)).toEqual(["Calhas", "Esquadrias"]);
    expect(g[0]).toMatchObject({ orders: 2, revenue: 1500.5, margin: 700.5 });
    expect(g.reduce((s, x) => s + x.margin, 0)).toBeCloseTo(750.5, 2);
  });
  it("ignora teste e cancelado, e agrupa sem tipo", () => {
    const g = marginByType([row({ order_id: "t" }), row({ order_id: "x", operational_status: "cancelado" }), row({ order_id: "y", sale_type_id: null })], { t1: "Calhas" }, new Set(["t"]));
    expect(g).toHaveLength(1);
    expect(g[0].name).toBe("Sem tipo");
  });
});
