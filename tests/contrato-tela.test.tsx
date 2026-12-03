// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app/(crm)/contract-actions", () => ({ saveContractDraft: vi.fn(), saveContractTemplate: vi.fn(), signContract: vi.fn(), unsignContract: vi.fn(), deleteContractDraft: vi.fn(), launchContractInstallments: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getRequestClient: vi.fn() }));

import { ContractView } from "@/components/contract-page";
import { ContractTemplateEditor } from "@/components/contract-template-editor";
import { EMPTY_TEMPLATE, newContract, parseTemplate } from "@/lib/contracts";
import { moduleAccess } from "@/lib/module-access";
import type { ContractRow, ContractScreen } from "@/lib/contracts-server";

afterEach(cleanup);

const template = { ...EMPTY_TEMPLATE, contractor: "Empresa Teste\nCNPJ: 00", signer: "Pessoa", ...parseTemplate("1. OBJETO\n{itens}\n2. PAGAMENTO\n{pagamento}\n3. IÇAMENTO [opcional]\nTexto do içamento.") };
const data = newContract({
  template, today: "2030-01-10", number: "900", city: "Cidade", client: { name: "Cliente Exemplo", doc: "000" }, workAddress: "Rua A",
  saleTotal: 1000, quote: null, items: [{ product: "Janela", description: "800 x 600 | Branco", quantity: 1 }],
});
const row = (extra: Partial<ContractRow> = {}): ContractRow => ({
  id: "11111111-1111-4111-8111-111111111111", version: 1, status: "rascunho", total: 1000, entry_amount: 500, data, signed_on: null, signed_file_name: null, signed_file_path: null, launched_at: null, updated_at: "x", ...extra,
});
const view = (extra: Partial<ContractScreen> = {}): ContractScreen => ({
  orderId: "22222222-2222-4222-8222-222222222222", orderNumber: "PED-1", client: "Cliente Exemplo", saleId: "s", cancelled: false, saleTotal: 1000,
  account: { total: 1000, paid: 0, installments: 1 }, canLaunch: true, template, contracts: [], initial: data, saleItems: data.items, ...extra,
});

test("sem contrato salvo mostra o formulário, sem PDF nem parcelas", () => {
  render(<ContractView screen={view()} />);
  expect(screen.getByRole("button", { name: "Salvar rascunho" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Baixar PDF/ })).toBeNull();
  expect(screen.queryByRole("region", { name: "Entrada e parcelas" })).toBeNull();
});

test("avisa quando o pagamento não fecha e desligar a cláusula tira o texto", () => {
  const { container } = render(<ContractView screen={view()} />);
  expect(screen.queryByText(/Entrada e saldo somam/)).toBeNull();
  fireEvent.change(screen.getAllByLabelText("Valor")[0], { target: { value: "100,00" } });
  expect(screen.getByText(/Entrada e saldo somam/)).toBeTruthy();
  expect(container.textContent).toContain("Texto do içamento.");
  fireEvent.click(screen.getByRole("checkbox", { name: /IÇAMENTO/ }));
  const payload = JSON.parse((container.querySelector('input[name="payload"]') as HTMLInputElement).value);
  expect(payload.blocks[2].on).toBe(false);
  expect(payload.entry[0].amount).toBe(100);
});

test("assinado oferece parcelas quando fecham com a venda e avisa quando não fecham", () => {
  const signed = row({ status: "assinado", signed_on: "2030-01-11" });
  const first = render(<ContractView screen={view({ contracts: [signed] })} />);
  expect(screen.getByRole("button", { name: "Lançar entrada e parcelas" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar versão nova" })).toBeTruthy();
  first.unmount();
  render(<ContractView screen={view({ contracts: [signed], account: { total: 900, paid: 0, installments: 1 } })} />);
  expect(screen.queryByRole("button", { name: "Lançar entrada e parcelas" })).toBeNull();
  expect(screen.getByText(/ajuste o contrato ou a venda/)).toBeTruthy();
});

test("o modelo colado vira cláusulas no editor", async () => {
  const { container } = render(<ContractTemplateEditor initial={EMPTY_TEMPLATE} />);
  fireEvent.change(screen.getByLabelText("Texto colado"), { target: { value: "1. OBJETO\nTexto.\n1.1 DETALHE [opcional]\nMais." } });
  fireEvent.click(screen.getByRole("button", { name: "Ler o texto" }));
  await screen.findByText(/2 cláusulas lidas/);
  const payload = JSON.parse((container.querySelector('input[name="payload"]') as HTMLInputElement).value);
  expect(payload.blocks.map((b: { title: string; level: number }) => [b.title, b.level])).toEqual([["OBJETO", 1], ["DETALHE", 2]]);
});

test("contrato e modelo pedem acesso ao Financeiro", () => {
  expect(moduleAccess("/pedidos/abc/contrato").resource).toBe("financial_entries");
  expect(moduleAccess("/contratos/modelo").resource).toBe("financial_entries");
  expect(moduleAccess("/pedidos/abc").resource).toBe("orders");
});
