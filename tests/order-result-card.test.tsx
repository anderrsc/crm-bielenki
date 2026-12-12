// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

const row = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));
vi.mock("@/lib/supabase/server", () => ({ getRequestClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row.value }) }) }) }) }) }));
import { OrderResultCard } from "@/components/order-result-card";

const base = { order_id: "o1", order_number: "PED-2026-00001", sale_id: "s1", client_name: "Cliente", operational_status: "novo", revenue: 10000, received: 4000, expected_cost: 6000, cost_committed: 500, cost_realized: 3000, cost_paid: 2000, margin_expected: 4000, margin_current: 6500 };

test("mostra receita, custo e margem do pedido", async () => {
  row.value = base;
  render(await OrderResultCard({ orderId: "o1" }));
  expect(screen.getByTestId("resultado-receita").textContent).toMatch(/10\.000,00/);
  expect(screen.getByTestId("resultado-margem").textContent).toMatch(/6\.500,00/);
  expect(screen.getByRole("link", { name: /Resultado por obra/ }).getAttribute("href")).toContain("PED-2026-00001");
});
test("sem acesso ao financeiro (sem linha), o cartão não aparece", async () => {
  row.value = null;
  expect(await OrderResultCard({ orderId: "o1" })).toBeNull();
});
