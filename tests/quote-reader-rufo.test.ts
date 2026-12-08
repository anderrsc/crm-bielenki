import { expect, test } from "vitest";
import { quoteItems, rufoProduct } from "@/lib/ai/quote-reader";

// Orçamento antigo: "rufo" sem dizer o tipo é sempre o rufo convencional.
test("rufo sem tipo vira Rufo convencional; com tipo, fica o que a IA escolheu", () => {
  expect(rufoProduct("RUFO EM ALUMÍNIO 0.5MM C/350MM COR NATURAL", "Rufo de Acabamento")).toBe("Rufo convencional");
  expect(rufoProduct("RUFO DE ACABAMENTO 0.5MM C/300MM", "Rufo de Acabamento")).toBe("Rufo de Acabamento");
  expect(rufoProduct("RUFO DE CUMEEIRA 0.5MM", "Rufo de Cumeeira")).toBe("Rufo de Cumeeira");
  expect(rufoProduct("PINGADEIRA COM RUFO EM ALUMÍNIO 0.6MM", "Rufo com Pingadeira")).toBe("Rufo com Pingadeira");
  expect(rufoProduct(null, "Rufo de Acabamento")).toBe("Rufo de Acabamento");
});

test("itens lidos: só a linha de rufo sem tipo muda", () => {
  const base = { kind: "fabricado" as const, thickness: "0.5mm", cut: "350 mm", color: "Aluminio Natural", meters_total: 4.3, item_type: null, special_product: null, special_unit: null, quantity: 1, value_total: 232.2 };
  const { items } = quoteItems({ client_name: null, client_phone: null, valid_until: null, items: [
    { ...base, category: "Rufos", product: "Rufo de Acabamento", original: "RUFO EM ALUMÍNIO 0.5MM C/350MM COR NATURAL" },
    { ...base, category: "Rufos", product: "Rufo de Acabamento", original: "RUFO DE ACABAMENTO 0.5MM C/350MM" },
    { ...base, category: "Calhas", product: "Calha de Beiral", original: "CALHA BEIRAL" },
  ] });
  expect(items.map((i) => i.product)).toEqual(["Rufo convencional", "Rufo de Acabamento", "Calha de Beiral"]);
});
