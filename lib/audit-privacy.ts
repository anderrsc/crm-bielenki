// QA-015: a auditoria comum não mostra telefone, documento, e-mail por inteiro nem dado técnico (caminho de arquivo, JSON bruto).
const digits = (v: string) => v.replace(/\D/g, "");

export function maskPhone(v: string): string {
  const d = digits(v);
  return d.length < 8 ? "••••" : `(••) •••••-${d.slice(-4)}`;
}
export function maskTaxId(v: string): string {
  const d = digits(v);
  if (d.length === 11) return `•••.•••.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `••.•••.•••/${d.slice(8, 12)}-${d.slice(12)}`;
  return "••••";
}
export function maskEmail(v: string): string {
  const [user, domain] = v.split("@");
  return domain ? `${user.slice(0, 1)}•••@${domain}` : "••••";
}

const TECH_KEY = /(^|_)(path|url|storage|snapshot|payload|metadata|json|hash|token|secret|key)(_|$)|^pdf/i;
export const isTechnicalField = (key: string) => TECH_KEY.test(key);

/** Valor protegido para exibir na auditoria comum, ou undefined quando o campo pode aparecer normalmente. */
export function protectedValue(key: string, value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (isTechnicalField(key)) return "(dado técnico oculto)";
  if (typeof value === "object") return "(dado técnico oculto)";
  const text = String(value);
  if (/(^|_)(phone|whatsapp|telefone|celular)$/i.test(key)) return maskPhone(text);
  if (/(^|_)(tax_id|cpf|cnpj|cpf_cnpj)$/i.test(key)) return maskTaxId(text);
  if (/(^|_)e?mail$/i.test(key)) return maskEmail(text);
  return undefined;
}
