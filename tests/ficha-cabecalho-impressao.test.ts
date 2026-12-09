import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Na impressão a largura da folha cai abaixo de 768px e a regra ".app-content h1 { font-size: 28px }" do app
// passava por cima do título da empresa na ficha de conferência. O título tem que ser mais específico que ela.
test("título da empresa na ficha de conferência não é sobrescrito pelo h1 do app em tela estreita", () => {
  const css = readFileSync("app/globals.css", "utf8");
  expect(css).toMatch(/^\.measure-sheet \.measure-company h1 \{/m);
  expect(css).not.toMatch(/^\.measure-company h1 \{/m);
});
