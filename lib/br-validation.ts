// QA-011: validação de telefone, CPF/CNPJ e e-mail do cadastro. Campo vazio é aceito (obrigatoriedade é regra de cada tela).
const digits = (v: string) => v.replace(/\D/g, "");

export function isValidCpf(value: string): boolean {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = (len: number) => { let sum = 0; for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i); const r = (sum * 10) % 11; return r === 10 ? 0 : r; };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

export function isValidCnpj(value: string): boolean {
  const d = digits(value);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const check = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((s, w, i) => s + w * Number(d[i]), 0); const r = sum % 11; return r < 2 ? 0 : 11 - r;
  };
  return check(12) === Number(d[12]) && check(13) === Number(d[13]);
}

export function isValidTaxId(value: string | null | undefined): boolean {
  const d = digits(value ?? "");
  if (!d) return true;
  return d.length === 11 ? isValidCpf(d) : d.length === 14 ? isValidCnpj(d) : false;
}

/** Telefone brasileiro com DDD (10 ou 11 dígitos, celular começando em 9), com ou sem +55. Números de fora (+ outro país) passam. */
export function isValidPhone(value: string | null | undefined): boolean {
  const raw = (value ?? "").trim();
  if (!raw) return true;
  if (raw.startsWith("+") && !raw.startsWith("+55")) return digits(raw).length >= 8 && digits(raw).length <= 15;
  let d = digits(raw);
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return false;
  if (!/^[1-9][1-9]/.test(d)) return false;
  if (d.length === 11 && d[2] !== "9") return false;
  if (d.length === 10 && !/[2-8]/.test(d[2])) return false;
  return true;
}

/** Mensagem de erro do primeiro campo inválido (ou null). */
export function registrationProblem(v: { phone?: string | null; whatsapp?: string | null; tax_id?: string | null }): string | null {
  if (!isValidPhone(v.phone)) return "Telefone inválido. Use DDD + número, por exemplo (47) 99999-0000.";
  if (!isValidPhone(v.whatsapp)) return "WhatsApp inválido. Use DDD + número, por exemplo (47) 99999-0000.";
  if (!isValidTaxId(v.tax_id)) return "CPF ou CNPJ inválido. Confira os números.";
  return null;
}
