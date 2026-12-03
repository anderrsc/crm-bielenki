// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PDFDocument } from "pdf-lib";
import { ArrivalCard } from "@/components/arrival-card";
import { ArrivalsList } from "@/components/arrivals-board";
import { groupOf, matchesArrival, whenText, worksText, type Arrival } from "@/lib/arrivals";
import { moduleAccess, moduleResources } from "@/lib/module-access";

vi.mock("@/app/(crm)/arrival-actions", () => ({ confirmArrival: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const TODAY = "2030-01-10";
const item = (id: string, description: string, pending: number, received = 0) => ({ id, code: null, description, category: "Perfis", unit: "barra", quantity: pending + received, received, pending });
const arrival = (over: Partial<Arrival> = {}): Arrival => ({
  id: "a1", number: "COM-0007", pending: true, expected_at: "2030-01-12", ordered_at: "2030-01-02", supplier: "Perfis Sul", supplier_city: "Blumenau",
  works: [{ order_number: "PED-0003", client: "Cliente Obra", wvetro: "2171" }], items: [item("i1", "Marco 25", 6), item("i2", "Trilho embutido", 2, 1)], last_arrival: null, ...over,
});
const sent = () => JSON.parse((document.querySelector('input[name="items"]') as HTMLInputElement).value);

test("agrupa por quando chega e descreve de onde e para qual obra", () => {
  expect(groupOf(arrival({ expected_at: "2030-01-09" }), TODAY)).toBe("atrasado");
  expect(groupOf(arrival({ expected_at: TODAY }), TODAY)).toBe("hoje");
  expect(groupOf(arrival({ expected_at: "2030-01-17" }), TODAY)).toBe("semana");
  expect(groupOf(arrival({ expected_at: "2030-01-18" }), TODAY)).toBe("depois");
  expect(groupOf(arrival({ expected_at: null }), TODAY)).toBe("sem_previsao");
  expect(groupOf(arrival({ pending: false }), TODAY)).toBe("chegou");
  expect(whenText(arrival({ expected_at: "2030-01-09" }), TODAY)).toBe("Atrasado: previsto para 09/01/2030");
  expect(worksText(arrival().works)).toBe("Cliente Obra · obra 2171 · PED-0003");
  expect(worksText([])).toBe("Para o estoque");
  for (const term of ["perfis sul", "2171", "trilho", "com-0007"]) expect(matchesArrival(arrival(), term)).toBe(true);
  expect(matchesArrival(arrival(), "vidro")).toBe(false);
});

test("a tela mostra o que vem, de onde e quando, sem valores", () => {
  render(<ArrivalsList arrivals={[arrival(), arrival({ id: "a2", number: "COM-0008", expected_at: "2030-01-01" })]} today={TODAY} search="" canConfirm />);
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Atrasados (1)", "Próximos 7 dias (1)"]);
  const card = screen.getByRole("article", { name: "Compra COM-0007" });
  expect(card.textContent).toContain("Chega em 12/01/2030");
  expect(card.textContent).toContain("De: Perfis Sul · Blumenau");
  expect(card.textContent).toContain("falta 2 barra (já chegou 1 barra)");
  expect(document.body.textContent).not.toContain("R$");
  expect(within(card).getByRole("link", { name: /PDF desta compra/ }).getAttribute("href")).toBe("/api/chegadas/pdf?compra=a1");
});

test("chegou tudo pede um segundo toque e manda o que faltava", () => {
  render(<ArrivalCard arrival={arrival()} today={TODAY} canConfirm />);
  expect(document.querySelector('input[name="items"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Chegou tudo" }));
  expect(screen.getByRole("button", { name: "Sim, chegou tudo" })).toBeTruthy();
  expect(sent()).toEqual([{ id: "i1", quantity: 6 }, { id: "i2", quantity: 2 }]);
});

test("chegou só parte: nada vem marcado, e quantidade acima do que falta não confirma", () => {
  render(<ArrivalCard arrival={arrival()} today={TODAY} canConfirm />);
  fireEvent.click(screen.getByRole("button", { name: "Chegou só parte" }));
  expect((screen.getByRole("button", { name: "Marque o que chegou" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Chegou Marco 25" }));
  const quantity = screen.getByLabelText("Quantidade que chegou de Marco 25");
  fireEvent.change(quantity, { target: { value: "9" } });
  expect(screen.queryByRole("button", { name: "Confirmar 1 item" })).toBeNull();
  fireEvent.change(quantity, { target: { value: "4" } });
  expect(screen.getByRole("button", { name: "Confirmar 1 item" })).toBeTruthy();
  expect(sent()).toEqual([{ id: "i1", quantity: 4 }]);
});

test("quem só consulta não vê botão de confirmar", () => {
  render(<ArrivalCard arrival={arrival()} today={TODAY} canConfirm={false} />);
  expect(screen.queryByRole("button")).toBeNull();
});

test("o acesso à tela é de quem mexe no estoque", () => {
  expect(moduleAccess("/producao/chegadas")).toEqual({ resource: "stock_movements", management: false });
  expect(moduleAccess("/producao")).toEqual({ resource: "production_orders", management: false });
  expect(moduleResources).toContain("stock_movements");
});

test("o PDF sai com muitas linhas em várias páginas e aceita texto fora do padrão", async () => {
  const { arrivalsPdf } = await import("@/lib/arrivals-pdf");
  const many = arrival({ supplier: "Fornecedor → ✓", items: Array.from({ length: 90 }, (_, i) => item(`x${i}`, `Perfil SU-${i} ${"descrição comprida ".repeat(4)}\nsegunda linha`, 3)) });
  const bytes = await arrivalsPdf([many, arrival({ id: "a2" })], { single: false, today: TODAY });
  expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(2);
  expect((await PDFDocument.load(await arrivalsPdf([], { single: false, today: TODAY }))).getPageCount()).toBe(1);
});
