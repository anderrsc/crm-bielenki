import { expect, test } from "vitest";
import { normalizeApprovalTerms } from "@/lib/approval-terms";

test("à vista (100%) zera as parcelas, mesmo que o campo tenha número", () => {
  expect(normalizeApprovalTerms(100, 3)).toEqual({ entry: 100, parts: 0 });
  expect(normalizeApprovalTerms(100, null)).toEqual({ entry: 100, parts: 0 });
});
test("saldo a pagar sem parcelas vira 1 parcela", () => {
  expect(normalizeApprovalTerms(50, 0)).toEqual({ entry: 50, parts: 1 });
  expect(normalizeApprovalTerms(0, null)).toEqual({ entry: 0, parts: 1 });
});
test("parcelas informadas são mantidas; entrada vazia não é inventada", () => {
  expect(normalizeApprovalTerms(30, 4)).toEqual({ entry: 30, parts: 4 });
  expect(normalizeApprovalTerms(null, 4)).toEqual({ entry: null, parts: 4 });
});
