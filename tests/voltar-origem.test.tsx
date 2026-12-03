// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const route = { pathname: "/producao", search: "" };
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useSearchParams: () => new URLSearchParams(route.search) }));

import { OriginBack, OriginTracker } from "@/components/origin-memory";
import { nextOrigin, parseOrigin } from "@/lib/origin";

const ID = "11111111-1111-4111-8111-111111111111";
const ORDER = `/pedidos/${ID}`;
afterEach(() => { cleanup(); window.sessionStorage.clear(); });

function visit(pathname: string, search = "") {
  Object.assign(route, { pathname, search });
  render(<OriginTracker />).unmount();
}
const back = (href = "/pedidos", label = "Voltar") => { render(<OriginBack href={href} label={label} />); return screen.getByRole("link"); };

test("quem veio da Produção volta para a Produção, mesmo depois de salvar no pedido", () => {
  visit("/producao", "tipo=esquadrias");
  visit(ORDER);
  visit(ORDER, "ok=Etapa+concluida");
  visit(`${ORDER}/contrato`);
  visit(ORDER);
  const link = back();
  expect(link.getAttribute("href")).toBe("/producao?tipo=esquadrias");
  expect(link.textContent).toContain("Voltar à Produção");
});

test("do Financeiro, passando pela conta, pela venda e pelo pedido, volta ao Financeiro", () => {
  visit("/financeiro/receber", "q=ana&recebido=1");
  visit(`/financeiro/lancamento/${ID}`);
  visit("/financeiro/classificacoes", `lancamento=${ID}`);
  visit(`/vendas/${ID}`);
  visit(ORDER);
  const link = back();
  expect(link.getAttribute("href")).toBe("/financeiro/receber?q=ana");
  expect(link.textContent).toContain("Voltar às contas a receber");
});

test("vale a última lista ou quadro visitado", () => {
  visit("/producao");
  visit("/dashboard");
  visit(ORDER);
  expect(back().getAttribute("href")).toBe("/dashboard");
});

test("fora das áreas conhecidas, o Voltar é o de sempre", () => {
  visit("/producao");
  visit("/configuracoes");
  visit(ORDER);
  const link = back("/vendas", "Voltar às vendas");
  expect(link.getAttribute("href")).toBe("/vendas");
  expect(link.textContent).toContain("Voltar às vendas");
});

test("cadastros e o detalhe da ordem mantêm a origem, e as mensagens não voltam junto", () => {
  const origin = nextOrigin("/producao", "aviso=queued&q=ana", null);
  expect(origin?.href).toBe("/producao?q=ana");
  for (const [path, search] of [[`/producao/${ID}`, ""], ["/servicos/novo", `pedido=${ID}`], ["/financeiro/pagar/novo", ""], ["/orcamentos/esquadrias", ""], ["/contratos/modelo", ""]])
    expect(nextOrigin(path, search, origin)).toEqual(origin);
  expect(nextOrigin("/producao/chegadas", "", origin)?.label).toBe("Voltar aos materiais a chegar");
});

test("valor estranho no armazenamento é ignorado", () => {
  expect(parseOrigin("{")).toBeNull();
  expect(parseOrigin(JSON.stringify({ href: "https://exemplo.com", label: "x" }))).toBeNull();
  expect(parseOrigin(JSON.stringify({ href: "//exemplo.com/pedidos", label: "x" }))).toBeNull();
});
