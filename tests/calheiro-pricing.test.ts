import { expect, test } from "vitest";
import { calheiroOptions, customerTotal, defaultCustomerLines, priceCalheiroItems, sanitizeCalheiroItems, sanitizeCustomer } from "@/lib/calheiro/pricing";
import type { GutterPrice } from "@/lib/gutters";

const prices: GutterPrice[] = [
  { id: "1", product: "Calha platibanda", thickness: "0.50 mm", cut_mm: 300, color: "Aluminio Natural", unit_price: 80, notes: null, active: true, category: "Calhas" },
  { id: "2", product: "Tubo Vedante PU MS40", thickness: "", cut_mm: 0, color: null, unit_price: 40, notes: null, active: true, category: "Acessórios", unit: "tubo" },
  { id: "3", product: "Silicone incolor", thickness: "", cut_mm: 0, color: null, unit_price: 0, notes: null, active: true, category: "Acessórios" },
];
const rates = { matrix: [], paints: [] };

test("preço do calheiro: tabela −25%, Pix −5% em cima", () => {
  const items = sanitizeCalheiroItems([
    { kind: "peca", product: "Calha platibanda", thickness: "0.5mm", cut: "300 mm", color: "Aluminio Natural", meters: 6, quantity: 2 },
    { kind: "acessorio", product: "Tubo Vedante PU MS40", quantity: 3 },
  ]);
  const r = priceCalheiroItems(items, prices, rates, 25, 5);
  expect(r.items[0].unit_price).toBe(60);
  expect(r.items[0].total).toBe(720);
  expect(r.items[1]).toMatchObject({ unit_price: 30, total: 90, unit: "tubo", missing_price: false });
  expect(r.total).toBe(810);
  expect(r.totalPix).toBe(769.5);
});

test("pintura entra no metro e também tem o desconto", () => {
  const [item] = priceCalheiroItems(sanitizeCalheiroItems([{ kind: "peca", product: "Calha platibanda", thickness: "0.5mm", cut: "300 mm", color: "Pintura Branco", meters: 1, quantity: 1 }]), prices, rates, 25, 5).items;
  expect(item.unit_price).toBe(90); // (80 + 40) × 0,75
});

test("sem preço na tabela não vira R$ 0 escondido", () => {
  const [item] = priceCalheiroItems(sanitizeCalheiroItems([{ kind: "peca", product: "Calha platibanda", thickness: "0.7mm", cut: "300 mm", color: "Aluminio Natural", meters: 1, quantity: 1 }]), prices, rates, 25, 5).items;
  expect(item.missing_price).toBe(true);
});

test("preço vindo do navegador é ignorado e lixo é descartado", () => {
  const items = sanitizeCalheiroItems([{ kind: "acessorio", product: "Tubo Vedante PU MS40", quantity: 1, unit_price: 0.01 }, { kind: "peca", product: "", meters: 1 }, null, { kind: "peca", product: "X", meters: 0 }]);
  expect(items).toHaveLength(1);
  expect(priceCalheiroItems(items, prices, rates, 25, 5).items[0].unit_price).toBe(30);
});

test("acessório sem preço não aparece na lista", () => {
  const { extras } = calheiroOptions(prices);
  expect(extras).toContain("Tubo Vedante PU MS40");
  expect(extras).not.toContain("Silicone incolor");
});

test("versão do cliente: margem, mão de obra e limpeza", () => {
  const priced = priceCalheiroItems(sanitizeCalheiroItems([{ kind: "peca", product: "Calha platibanda", thickness: "0.5mm", cut: "300 mm", color: "Aluminio Natural", meters: 6, quantity: 2 }]), prices, rates, 25, 5);
  const lines = defaultCustomerLines(priced.items, 50);
  expect(lines[0]).toMatchObject({ quantity: 12, unit: "m", unit_price: 90 });
  const c = sanitizeCustomer({ lines, labor: 500, photos: ["../x", "00000000-0000-4000-8000-000000000001/a.jpg"], validity_days: 9999 });
  expect(customerTotal(c)).toBe(1580);
  expect(c.photos).toEqual(["00000000-0000-4000-8000-000000000001/a.jpg"]);
  expect(c.validity_days).toBe(365);
});
