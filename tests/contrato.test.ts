import { expect, test } from "vitest";
import { itemFromSale, newContract, parseTemplate, paymentTotals, renderContract, summaryOf, templateText, EMPTY_TEMPLATE } from "@/lib/contracts";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { contractPdf } from "@/lib/contract-pdf";

// Texto de exemplo inventado: o modelo de verdade é cadastrado na tela e não fica no código.
const TEXT = `As partes celebram este contrato referente ao orçamento {numero}.
1. OBJETO DO CONTRATO
Fabricação para {contratante}, conforme os itens:
{itens}
1.1 ESPECIFICAÇÕES GERAIS [#gerais]
{resumo}
1.2 LAUDO TÉCNICO [opcional] [#laudo]
O laudo é contratado à parte.
2. VALOR E PAGAMENTO
O valor é de {valor_total}, com prazo de {prazo_dias} dias.
{pagamento}
2.1
Ver a cláusula {ref:gerais}.
3. IÇAMENTO [opcional]
• Equipamento por conta do cliente.
3.1 DETALHE
Some junto com a cláusula.
4. FORO
Fica eleito o foro de {cidade}.`;

const base = () => {
  const template = { ...EMPTY_TEMPLATE, ...parseTemplate(TEXT) };
  return newContract({
    template, today: "2030-01-10", number: "900", city: "Cidade Teste", client: { name: "Cliente Exemplo", doc: "000" }, workAddress: "Rua A, 1",
    saleTotal: 1000.01, quote: { subtotal: 1100.01, freight: 0, discount: 100 },
    items: [{ product: "Porta de correr", description: "Linha Teste | 1600 × 2500 | Laminado 4+4 mm | Preto · cremona | Preto", quantity: 2 }],
  });
};

test("o texto colado vira cláusulas, subcláusulas, opcionais e chaves", () => {
  const { intro, blocks } = parseTemplate(TEXT);
  expect(intro).toContain("orçamento {numero}");
  expect(blocks.map((b) => [b.level, b.title, b.optional])).toEqual([
    [1, "OBJETO DO CONTRATO", false], [2, "ESPECIFICAÇÕES GERAIS", false], [2, "LAUDO TÉCNICO", true], [1, "VALOR E PAGAMENTO", false],
    [2, "", false], [1, "IÇAMENTO", true], [2, "DETALHE", false], [1, "FORO", false],
  ]);
  expect(blocks[1].key).toBe("gerais");
  expect(blocks[5].body).toBe("- Equipamento por conta do cliente.");
  // Ida e volta: copiar o modelo e colar de novo mantém a estrutura.
  const again = parseTemplate(templateText(intro, blocks));
  expect(again.blocks).toEqual(blocks);
});

test("a ficha do orçamento volta a ter linha, medidas, vidro, cor e acessórios", () => {
  expect(itemFromSale({ product: "Janela", description: "Suprema | 1,20 x 1,00 | Incolor 6mm | Fecho concha | Branco", quantity: 1 }))
    .toEqual({ title: "Janela", quantity: 1, width: 1200, height: 1000, details: "Linha: Suprema\nCor: Branco\nVidro: Incolor 6mm\nAcessórios: Fecho concha" });
  expect(itemFromSale({ product: "Serviço", description: "Regulagem", quantity: 1 })).toMatchObject({ width: null, details: "Regulagem" });
  expect(itemFromSale({ product: "Porta", description: "800 x 2100 | Preto", quantity: 1 })).toMatchObject({ width: 800, height: 2100, details: "Cor: Preto" });
});

test("o rascunho nasce com os itens, desconto e entrada de metade, fechando nos centavos", () => {
  const data = base();
  expect(data).toMatchObject({ total: 1000.01, quote_total: 1100.01, discount: 100, term_days: 60 });
  expect(paymentTotals(data)).toEqual({ entry: 500.01, balance: 500, difference: 0 });
  expect(data.balance[0].due).toBe("2030-03-11");
  expect(summaryOf(data.items)).toEqual({ items: 1, units: 2, area: 8, missing: 0 });
});

test("o texto final numera cláusulas e itens, preenche marcadores e acompanha o que é desligado", () => {
  const data = base();
  const text = (d = data) => renderContract(d).parts.map((p) => p.text).join("\n");
  expect(text()).toContain("1.1 ITEM 1 – PORTA DE CORRER");
  expect(text()).toContain("Dimensões: 1600 x 2500 mm (4,00 m² unitário | 8,00 m² total)");
  expect(text()).toContain("1.2 ESPECIFICAÇÕES GERAIS");
  expect(text()).toContain("Área total: 8,00 m²");
  expect(text()).toContain("R$ 1.000,01 (mil reais e um centavo)");
  expect(text()).toContain("60 (sessenta) dias");
  expect(text()).toContain("Ver a cláusula 1.2.");
  expect(text()).toContain("4. FORO");
  expect(renderContract(data).warnings).toEqual([]);

  data.blocks.find((b) => b.title === "IÇAMENTO")!.on = false;
  expect(text()).not.toContain("Some junto");
  expect(text()).toContain("3. FORO");
  data.blocks.find((b) => b.key === "gerais")!.on = false;
  data.balance[0].amount = 400;
  const warnings = renderContract(data).warnings.join(" ");
  expect(warnings).toContain("gerais");
  expect(warnings).toContain("Entrada e saldo somam");
});

test("o PDF sai com várias páginas, o logo e caracteres fora da fonte", async () => {
  const data = newContract({
    template: { ...EMPTY_TEMPLATE, contractor: "Empresa Teste\nCNPJ: 00", ...parseTemplate("1. OBJETO\n{itens}\n2. PAGAMENTO\n{pagamento}") }, today: "2030-01-10", number: "900", city: "Cidade", client: { name: "Cliente Exemplo", doc: "000" }, workAddress: "Rua A",
    saleTotal: 1000, quote: null, items: [{ product: "Janela", description: "800 x 600 | Branco", quantity: 1 }],
  });
  const long = { ...data, items: Array.from({ length: 30 }, (_, i) => ({ ...data.items[0], title: `Janela ${i + 1} ✓`, details: "Linha: teste\nCor: preto" })) };
  const bytes = await contractPdf(long, { logo: new Uint8Array(readFileSync("public/brand/marquinhos-logo-contrato.png")) });
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBeGreaterThan(3);
});

test("opcional desligada continua desligada ao voltar para texto e colar de novo", () => {
  const first = parseTemplate(["1. OBJETO", "Texto.", "1.1 LAUDO [desligada] [#laudo]", "Outro."].join(String.fromCharCode(10)));
  expect(first.blocks[1]).toMatchObject({ title: "LAUDO", key: "laudo", optional: true, on: false });
  expect(parseTemplate(templateText(first.intro, first.blocks)).blocks).toEqual(first.blocks);
});
