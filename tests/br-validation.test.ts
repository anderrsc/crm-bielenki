import { expect, test } from "vitest";
import { isValidCnpj, isValidCpf, isValidPhone, isValidTaxId, registrationProblem } from "@/lib/br-validation";

test("CPF: dígitos verificadores e sequências repetidas", () => {
  expect(isValidCpf("529.982.247-25")).toBe(true);
  expect(isValidCpf("111.111.111-11")).toBe(false);
  expect(isValidCpf("529.982.247-24")).toBe(false);
  expect(isValidCpf("111")).toBe(false);
});
test("CNPJ: dígitos verificadores", () => {
  expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
  expect(isValidCnpj("11.222.333/0001-80")).toBe(false);
  expect(isValidCnpj("00000000000000")).toBe(false);
});
test("documento vazio passa; tamanho estranho não", () => {
  expect(isValidTaxId("")).toBe(true);
  expect(isValidTaxId(null)).toBe(true);
  expect(isValidTaxId("12345")).toBe(false);
});
test("telefone BR com DDD; 123 e números curtos não", () => {
  for (const ok of ["(47) 99699-0082", "47996990082", "+55 47 99699-0082", "5547996990082", "(47) 3333-4444", ""]) expect(isValidPhone(ok), ok).toBe(true);
  for (const bad of ["123", "99699-0082", "(47) 89699-0082", "(00) 99999-9999", "(47) 99999999"]) expect(isValidPhone(bad), bad).toBe(false);
  expect(isValidPhone("+351 912 345 678")).toBe(true);
});
test("registrationProblem devolve a primeira mensagem", () => {
  expect(registrationProblem({ phone: "123" })).toMatch(/Telefone inválido/);
  expect(registrationProblem({ tax_id: "111" })).toMatch(/CPF ou CNPJ/);
  expect(registrationProblem({ phone: "(47) 99699-0082", tax_id: "529.982.247-25" })).toBeNull();
});
