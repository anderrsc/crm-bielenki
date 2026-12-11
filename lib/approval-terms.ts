// QA-010: à vista, entrada e parcelas sempre gravadas de forma coerente (o que a tela mostra é o que o financeiro gera).
export type ApprovalTerms = { entry: number | null; parts: number | null };

/** Entrada 100% = à vista (0 parcelas). Saldo restante sem parcelas informadas = 1 parcela. Sem entrada informada, não inventa nada. */
export function normalizeApprovalTerms(entry: number | null, parts: number | null): ApprovalTerms {
  if (entry === null) return { entry, parts };
  if (entry >= 100) return { entry: 100, parts: 0 };
  if (!parts || parts < 1) return { entry, parts: 1 };
  return { entry, parts };
}
