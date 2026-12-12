import { describe, expect, it } from "vitest";
import { parseWvetroRows, type Row } from "@/lib/wvetro-proposal";

const r = (...cells: [number, string][]): Row => cells.map(([x, s]) => ({ x, s }));

// Segundo layout do W.Vetro: cabeçalho "ITEM / QTDE. / M2:" e a descrição do vidro entre o cabeçalho e os números.
const rows: Row[] = [
  r([529, "Numero:"], [577, "1653"]),
  r([529, "Emissão:"], [596, "03/08/2026"]),
  r([134, "CLIENTE: CLIENTE TESTE"], [459, "TEL. FIXO:"], [585, "CELULAR"]),
  r([143, "*LOCAL/AMBIENTE:"], [252, "SALA"], [587, "TIPO:"]),
  r([222, "PORTA DE CORRER 04 FOLHAS"], [400, "NOBILE 2.5"]),
  r([223, "*COR PERFIL:"], [288, "PRETO"], [444, "*COR ACESSÓRIO:"], [529, "PRETO"]),
  r([223, "LINHA:"], [258, "L. SUPREMA"], [577, "DATA ENTREGA: COMBINAR"]),
  r([128, "ITEM"], [159, "QTDE."], [207, "M2:"], [239, "LARGURA:"], [298, "ALTURA:"], [351, "COR E ESPESSURA"], [552, "VLR. UNIT."], [629, "VLR. TOTAL"]),
  r([350, "INCOLOR 06MM - TEMPERADO"]),
  r([136, "1"], [172, "2"], [203, "9,130"], [254, "4150"], [308, "2200"], [567, "7.197,82"], [657, "14.395,64"]),
  r([255, "TOTAL:"], [414, "14.395,64"]),
];

describe("W.Vetro: segundo layout", () => {
  const p = parseWvetroRows(rows);
  it("lê item, quantidade, medidas e metragem", () => {
    expect(p.itens).toHaveLength(1);
    expect(p.itens[0]).toMatchObject({ quantidade: 2, largura: 4150, altura: 2200, metragem: 9.13, ambiente: "SALA", linha: "L. SUPREMA", corEsquadria: "PRETO", vidro: "INCOLOR 06MM - TEMPERADO" });
    expect(p.itens[0].produto).toContain("PORTA DE CORRER");
  });
  it("lê o total e o número", () => {
    expect(p.total).toBe(14395.64);
    expect(p.numero).toBe("1653");
  });
});
