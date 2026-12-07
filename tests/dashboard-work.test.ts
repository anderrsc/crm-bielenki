import { expect,test } from "vitest";
import { defaultDashboardTab,workShortcuts } from "@/lib/dashboard-work";

test("gestão mantém visão geral e equipe começa pelo trabalho individual",()=>{
  expect(defaultDashboardTab(["administrador"])).toBe("geral");
  expect(defaultDashboardTab(["gerente","vendedor"])).toBe("geral");
  for(const role of ["vendedor","atendente","producao","instalador","compras","estoque","financeiro"])expect(defaultDashboardTab([role])).toBe("trabalho");
  expect(defaultDashboardTab([])).toBe("geral");
});
test("escolha explícita da aba é preservada, parâmetros desconhecidos não geram tela vazia",()=>{
  expect(defaultDashboardTab(["producao"],"geral")).toBe("geral");
  expect(defaultDashboardTab(["administrador"],"trabalho")).toBe("trabalho");
  expect(defaultDashboardTab(["producao"],"invalida")).toBe("trabalho");
});
test("ordena atalhos conforme função e exclui módulos não autorizados",()=>{
  const visible=["orders","production_orders","measurements","financial_entries","installations"];
  const links=workShortcuts(["producao"],visible);
  expect(links[0].href).toBe("/producao");
  expect(links[1].href).toBe("/pedidos");
  expect(links.every(l=>visible.includes(l.resource))).toBe(true);
  expect(workShortcuts(["instalador"],visible)[0].href).toBe("/instalacoes");
  expect(workShortcuts(["financeiro"],visible)[0].href).toBe("/financeiro/receber");
});
test("sem permissões não há atalhos e múltiplos cargos não repetem links",()=>{
  expect(workShortcuts(["administrador"],[])).toEqual([]);
  const links=workShortcuts(["vendedor","atendente"],["conversations","leads","quotes","clients","sales","operational_events","measurements","orders"]);
  expect(new Set(links.map(l=>l.href)).size).toBe(links.length);
  expect(links.length).toBeLessThanOrEqual(8);
});
