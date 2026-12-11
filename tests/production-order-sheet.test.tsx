// CRM-008: a OP impressa traz tudo para a fábrica produzir sem abrir outra tela.
import { describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { windowParts, type ProductionOrderSheetData } from "@/lib/production-order-sheet";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
import { ProductionOrderSheet } from "@/components/production-order-sheet";

const step = (number: number, name: string, done = false) => ({ number, name, doneAt: done ? "2026-12-10T13:00:00Z" : null, by: done ? "Ana" : null, notes: null, photos: done ? 1 : 0, images: [] });
const base: ProductionOrderSheetData = {
  id: "00000000-0000-4000-8000-0000000000a1", number: "OP-000123", flowType: "calhas", esquadrias: false, currentStep: 2, status: "em_producao",
  orderId: "00000000-0000-4000-8000-0000000000b1", orderNumber: "PED-2026-00099", saleId: "s", saleNumber: "VEN-0099", wvetroNumber: null, pickup: false,
  client: { name: "CLIENTE EXEMPLO", phone: "47 0000-0000", address: "Rua Exemplo, 1 - Centro" },
  deadline: "2026-12-20", deadlineText: "15 dias", responsible: null, measurer: "Beto", notes: null,
  items: [{ product: "Calha de Beiral", description: "Calhas | 0.50 mm | 300 | Branco", quantity: 10, unit: "m", parts: null }],
  specs: [{ label: "Pintura", value: "Branco · RAL 9010" }],
  cuts: [{ product: "Calha de Beiral", thickness: "0.50 mm", cut: "300", color: "Branco", pieces: 2, length_m: 5, meters: 10, coil: "BOB 1200X0,5", kg: 4.48, status: "ativa" }],
  otherReserved: [], oneMm: [],
  steps: [step(1, "Medição", true), step(2, "Corte"), step(3, "Dobra")], qr: null,
};

describe("OP impressa (CRM-008)", () => {
  test("calhas: cabeçalho, prazo, itens, plano de corte com bobina, material reservado e etapas; voltar leva à produção e ao pedido", () => {
    const html = renderToStaticMarkup(<ProductionOrderSheet data={base} />);
    for (const t of ["OP-000123", "PED-2026-00099", "VEN-0099", "CLIENTE EXEMPLO", "Rua Exemplo, 1", "20/12/2026", "Plano de corte", "C/300", "2 × 5", "BOB 1200X0,5", "Material reservado", "Reservado", "1. Medição", "Ana", "1 foto", "Branco · RAL 9010", "Instalação: 15 dias"]) expect(html).toContain(t);
    expect(html).toContain(`href="/producao/${base.id}"`);
    expect(html).toContain(`href="/pedidos/${base.orderId}"`);
    expect(html).not.toMatch(/R\$|preço/i);
    expect(html).not.toContain("Lista de perfis");
  });

  test("esquadrias: itens em colunas (linha, medidas, vidro, acessórios, cor) e lista de perfis pelo W.Vetro, sem plano de corte de calha", () => {
    const desc = "Suprema | 1200 x 1000 | Temperado 8mm incolor | Fechadura | Preto";
    const html = renderToStaticMarkup(<ProductionOrderSheet data={{ ...base, flowType: "esquadrias", esquadrias: true, wvetroNumber: "4321", cuts: [], specs: [],
      items: [{ product: "Janela de correr", description: desc, quantity: 2, unit: "un", parts: windowParts(desc) }], steps: [step(1, "Medição"), step(2, "Projeto")] }} />);
    for (const t of ["ESQUADRIAS", "Temperado 8mm incolor", "Fechadura", "Lista de perfis", "W.Vetro nº 4321", "2. Projeto"]) expect(html).toContain(t);
    expect(html).not.toContain("Plano de corte");
  });

  test("sem prazo nem responsável a folha deixa claro e dá linha para preencher", () => {
    const html = renderToStaticMarkup(<ProductionOrderSheet data={{ ...base, deadline: null, deadlineText: null }} />);
    expect(html).toContain("Não definido");
    expect(html).toContain("______");
  });

  test("windowParts só separa quando as 5 partes existem", () => {
    expect(windowParts("A | B | C | D | E")).toEqual(["A", "B", "C", "D", "E"]);
    expect(windowParts("A | B | C")).toBeNull();
    expect(windowParts(null)).toBeNull();
  });
});
