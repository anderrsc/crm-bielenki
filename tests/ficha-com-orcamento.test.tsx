// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { VisitSheet } from "@/components/visit-sheet";
import { SheetQr } from "@/components/sheet-qr";
import { sheetItems, type SheetExtras } from "@/lib/visit-sheet-data";

const open = vi.fn();
vi.mock("@/app/q/f/[token]/actions", () => ({ openSheet: (...args: unknown[]) => open(...args) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => { cleanup(); window.localStorage.clear(); });

const extras = (): SheetExtras => ({
  companyId: "empresa", recordUrl: "https://crm.test/q/f/abc", recordQr: "data:image/png;base64,AA==", saleId: "v1", saleNumber: "VEN-2026-00001",
  orderId: "p1", quoteId: "q1", quotes: [{ id: "q1", label: "ORC-1 · aprovado" }], canAttach: false, warning: null,
  items: sheetItems([{ product: "Janela", description: "Suprema | 1200 x 1000 | Temperado 8 mm | Branco", unit: "un", quantity: 2 }], [], false),
  media: [
    { id: "f1", kind: "foto", name: "fachada.jpg", url: "https://arquivos.test/fachada.jpg", selected: true },
    { id: "v1", kind: "video", name: "obra.mp4", url: "https://crm.test/q/f/abc#v-v1", qr: "data:image/png;base64,AA==", selected: true },
  ],
});
const sheet = () => render(<VisitSheet clientId="c1" client={{ name: "Maria", phone: "47999990000", whatsapp: null, neighborhood: "Rau", city: "Jaraguá do Sul", state: "SC", address: "Rua A" }} company={{}} extras={extras()} />);

test("os itens saem como no orçamento, sem nenhum valor", () => {
  const calhas = sheetItems([{ product: "Condutor", description: "Condutores | 3 polegadas", unit: "un", quantity: 6, item_type: "acessorio" }],
    [{ product: "Calha de Beiral", thickness: "0.50 mm", cut: "200", color: "Preto", quantity: 2, meters: 5.5 }], true);
  expect(calhas.map(i => [i.name, i.details.join(), i.quantity])).toEqual([["Calha de Beiral 0.50 mm c/200 Preto", "", "2 × 5,5 m"], ["Condutor", "3 polegadas", "6"]]);
  const view = sheet();
  expect(view.container.textContent).not.toContain("Suprema");
  fireEvent.click(screen.getByLabelText("Itens do orçamento (sem valores)"));
  expect(view.container.textContent).toContain("Suprema · 1200 x 1000 · Temperado 8 mm · Branco");
  expect(view.container.textContent).not.toContain("R$");
});

test("a ficha de conferência mostra QR, fotos e vídeos, e cada um pode ser tirado", () => {
  sheet();
  expect(screen.getByText("Ficha de conferência · VEN-2026-00001")).toBeTruthy();
  expect(screen.getByAltText("QR code da ficha")).toBeTruthy();
  expect(screen.queryByAltText("fachada.jpg")).toBeNull();
  expect(screen.queryByAltText("QR code do vídeo obra.mp4")).toBeNull();
  fireEvent.click(screen.getByLabelText("Fotos")); fireEvent.click(screen.getByLabelText("Vídeos"));
  expect(screen.getByAltText("fachada.jpg")).toBeTruthy();
  expect(screen.getByAltText("QR code do vídeo obra.mp4")).toBeTruthy();
  for (const label of ["Fotos", "Vídeos", "QR code"]) fireEvent.click(screen.getByLabelText(label));
  expect(screen.queryByAltText("fachada.jpg")).toBeNull();
  expect(screen.queryByAltText("QR code do vídeo obra.mp4")).toBeNull();
  expect(screen.queryByAltText("QR code da ficha")).toBeNull();
});

test("item digitado na ficha continua lá depois de fechar a tela", () => {
  sheet();
  fireEvent.click(screen.getByLabelText("Itens do orçamento (sem valores)"));
  fireEvent.click(screen.getByRole("button", { name: "Adicionar item" }));
  fireEvent.change(screen.getByLabelText("Descrição e medidas"), { target: { value: "Porta 900 x 2100" } });
  cleanup();
  sheet();
  expect((screen.getByLabelText("Descrição e medidas") as HTMLInputElement).value).toBe("Porta 900 x 2100");
});

test("pelo QR não há login: pede só o nome e mostra a ficha", async () => {
  open.mockResolvedValue({ sheet: { client: { name: "Maria", phone: null, address: "Rua A", neighborhood: null, city: null, state: null }, saleNumber: null, measure: null, items: extras().items, media: [{ id: "v1", kind: "video", name: "obra.mp4", url: "https://arquivos.test/obra.mp4" }] } });
  render(<SheetQr token="abc" />);
  expect(screen.queryByText("Maria")).toBeNull();
  fireEvent.change(screen.getByLabelText("Seu nome"), { target: { value: "Carlos" } });
  fireEvent.click(screen.getByRole("button", { name: "Ver a ficha" }));
  expect(await screen.findByText("Maria")).toBeTruthy();
  expect(open).toHaveBeenCalledWith("abc", "Carlos");
  expect(screen.getByText("obra.mp4")).toBeTruthy();
});
test("pelo QR o PDF anexado abre num link, sem tentar tocar como vídeo ou foto", async () => {
  open.mockResolvedValue({ sheet: { client: { name: "Maria", phone: null, address: null, neighborhood: null, city: null, state: null }, saleNumber: null, measure: null, items: [], media: [{ id: "d1", kind: "pdf", name: "projeto.pdf", url: "https://arquivos.test/projeto.pdf" }] } });
  render(<SheetQr token="abc" />);
  fireEvent.change(screen.getByLabelText("Seu nome"), { target: { value: "Carlos" } });
  fireEvent.click(screen.getByRole("button", { name: "Ver a ficha" }));
  const link = await screen.findByRole("link", { name: "Abrir PDF · projeto.pdf" });
  expect(link.getAttribute("href")).toBe("https://arquivos.test/projeto.pdf");
  expect(document.querySelector("video, img[alt='projeto.pdf']")).toBeNull();
});
test("o QR da folha de medida mostra a visita e o atalho para o sistema", async () => {
  open.mockResolvedValue({ sheet: { client: { name: "João", phone: null, address: null, neighborhood: null, city: null, state: null }, saleNumber: null, items: [], media: [], measure: { id: "m1", number: "MED-2026-00001", when: "seg., 07/12, 08:10", responsible: "Ana", service: "Calhas", notes: "Portão azul", orderNumber: null } } });
  render(<SheetQr token="abc" />);
  fireEvent.change(screen.getByLabelText("Seu nome"), { target: { value: "Carlos" } });
  fireEvent.click(screen.getByRole("button", { name: "Ver a ficha" }));
  expect(await screen.findByText("Folha de medida · MED-2026-00001")).toBeTruthy();
  expect(screen.getByText("Portão azul", { exact: false })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Abrir no sistema (precisa de login)" }).getAttribute("href")).toBe("/medicoes/m1");
});