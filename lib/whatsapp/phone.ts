// Comparação de telefones vindos do WhatsApp (5547999990000) com os do cadastro
// ("(47) 99999-0000"). Chave = DDD + 8 últimos dígitos, ignorando o 9 extra.

export const digitsOnly = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

/** Celular (11 dígitos, 9 depois do DDD) ou fixo (10) brasileiro sem o 55. */
const isBrLocal = (d: string) => /^[1-9]{2}9\d{8}$/.test(d) || /^[1-9]{2}[2-9]\d{7}$/.test(d);
/** Número com código de outro país (o WhatsApp sempre manda o código: 55 para o Brasil). */
export function isInternationalPhone(value: string | null | undefined): boolean {
  const d = digitsOnly(value);
  if (d.length < 8 || d.length > 15) return false;
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return false;
  return !isBrLocal(d);
}
/** Dígitos prontos para wa.me/tel: põe o 55 só em número brasileiro sem código. */
export function waDigits(value: string | null | undefined): string {
  const d = digitsOnly(value);
  return isBrLocal(d) ? `55${d}` : d;
}

const COUNTRY_CODES = new Set(["7", "20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49", "51", "52", "53", "54", "56", "57", "58", "60", "61", "62", "63", "64", "65", "66", "81", "82", "84", "86", "90", "91", "92", "93", "94", "95", "98",
  "212", "213", "216", "218", "233", "234", "244", "254", "255", "258", "351", "352", "353", "354", "355", "356", "357", "358", "359", "370", "371", "372", "380", "381", "385", "386", "420", "421", "502", "503", "504", "505", "506", "507", "591", "592", "593", "595", "598", "971", "972", "973", "974"]);
function formatInternational(d: string): string {
  if (d.length === 11 && d.startsWith("1")) return `+1 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  const cc = [d.slice(0, 3), d.slice(0, 2), d.slice(0, 1)].find(c => COUNTRY_CODES.has(c));
  return cc ? `+${cc} ${d.slice(cc.length)}` : `+${d}`;
}

/** O mesmo celular brasileiro com o 9 a mais/a menos depois do DDD (55DD9XXXXXXXX <-> 55DDXXXXXXXX). */
export function brMobileAlternative(d: string): string | null {
  const with9 = /^55(\d{2})9(\d{8})$/.exec(d);
  if (with9) return `55${with9[1]}${with9[2]}`;
  const without9 = /^55(\d{2})([6-9]\d{7})$/.exec(d);
  return without9 ? `55${without9[1]}9${without9[2]}` : null;
}

export function phoneKey(value: string | null | undefined): string {
  if (isInternationalPhone(value)) return `+${digitsOnly(value)}`;
  let d = digitsOnly(value);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length < 10) return d;
  return d.slice(0, 2) + d.slice(-8);
}

export const samePhone = (a: string | null | undefined, b: string | null | undefined) => {
  const ka = phoneKey(a);
  return ka.length >= 10 && ka === phoneKey(b);
};

/** Formata 5547999990000 como (47) 99999-0000 para o cadastro. */
export function formatBrPhone(value: string): string {
  // Contato novo do WhatsApp sem numero informado (identificador "@lid").
  if (/@lid$/.test(value ?? "")) return "Número não informado pelo WhatsApp";
  if (isInternationalPhone(value)) return formatInternational(digitsOnly(value));
  let d = digitsOnly(value);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + "9" + d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return value;
}

/** Nome de contato útil: vazio ou só número ("554791924675", "+55 47…") não serve. */
export function cleanContactName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (!name || /^[\d\s+()\-.]+$/.test(name)) return null;
  return name.slice(0, 80);
}

/** "Jaraguá", "jaragua", "JGS" → "Jaraguá do Sul". Outras cidades ficam como estão. */
export function brCity(value: string | null | undefined): string {
  const city = (value ?? "").trim();
  const key = city.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  return /^(jaragua( do sul)?( ?-? ?sc)?|jaragua sul|jgs)$/.test(key) ? "Jaraguá do Sul" : city;
}

/** Destino de envio: o numero (so digitos) ou o identificador "NNN@lid" de contas sem numero. */
export function whatsappTarget(value: string | null | undefined): string {
  const v = String(value ?? "");
  return /^\d{5,25}@lid$/.test(v) ? v : digitsOnly(v);
}
