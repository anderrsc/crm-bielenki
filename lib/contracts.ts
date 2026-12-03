// Contrato da obra: dados, modelo em cláusulas e o texto final. Sem acesso a banco: a tela, o PDF e os testes
// usam as mesmas funções. O texto das cláusulas vive no banco (o modelo é do dono e não vai para o código).
import { integerWords, valorPorExtenso } from "@/lib/receipts/extenso";

export type Block = { key: string; level: 1 | 2; title: string; body: string; optional: boolean; on: boolean };
export type ContractItem = { title: string; quantity: number; width: number | null; height: number | null; details: string };
export type PayPart = { amount: number; method: string; due: string | null; note: string };
export type ContractData = {
  number: string; date: string; city: string; term_days: number;
  title: string; contractor: string; signer: string; intro: string;
  client: { name: string; doc: string; address: string; city: string; cep: string; phone: string; representative: string };
  work: { address: string; cno: string; registry: string; responsibles: string };
  items: ContractItem[];
  quote_total: number; discount: number; total: number;
  entry: PayPart[]; balance: PayPart[];
  witnesses: boolean;
  blocks: Block[];
};
export type ContractTemplate = { title: string; contractor: string; signer: string; intro: string; blocks: Block[] };

export const EMPTY_TEMPLATE: ContractTemplate = { title: "Contrato de fabricação e instalação de esquadrias de alumínio", contractor: "", signer: "", intro: "", blocks: [] };

export const PAY_METHODS = [
  { value: "pix", label: "PIX" }, { value: "dinheiro", label: "Dinheiro" }, { value: "transferencia", label: "Transferência" },
  { value: "boleto", label: "Boleto" }, { value: "cartao", label: "Cartão" }, { value: "cheque", label: "Cheque" }, { value: "pix_ou_dinheiro", label: "PIX ou dinheiro" },
] as const;
export const methodLabel = (value: string) => PAY_METHODS.find((m) => m.value === value)?.label ?? value;

/** Marcadores que o texto das cláusulas aceita. Os de bloco ocupam a linha inteira. */
export const PLACEHOLDERS: { token: string; means: string }[] = [
  { token: "{itens}", means: "a lista de itens, numerada (linha sozinha)" },
  { token: "{resumo}", means: "total de itens, unidades e área (linha sozinha)" },
  { token: "{obra}", means: "endereço e identificação da obra (linha sozinha)" },
  { token: "{pagamento}", means: "entrada e saldo com formas e vencimentos (linha sozinha)" },
  { token: "{numero}", means: "número do orçamento" },
  { token: "{contratante}", means: "nome do cliente" },
  { token: "{valor_total}", means: "valor do contrato, com extenso" },
  { token: "{valor_orcamento}", means: "valor do orçamento, com extenso" },
  { token: "{desconto}", means: "desconto, com extenso" },
  { token: "{entrada}", means: "valor da entrada, com extenso" },
  { token: "{entrada_percentual}", means: "quanto a entrada representa, em %" },
  { token: "{saldo}", means: "valor do saldo, com extenso" },
  { token: "{prazo_dias}", means: "prazo, ex.: 60 (sessenta)" },
  { token: "{endereco_obra}", means: "endereço da obra" },
  { token: "{cidade}", means: "cidade da assinatura" },
  { token: "{data}", means: "data do contrato por extenso" },
  { token: "{ref:chave}", means: "número da cláusula marcada com [#chave]" },
];

const cents = (n: number) => Math.round((Number(n) || 0) * 100);
export const money = (n: number) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
export const moneyText = (n: number) => `${money(n)} (${valorPorExtenso(n)})`;
export const dateText = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "long", year: "numeric" }) : iso;
const shortDay = (iso: string) => iso.split("-").reverse().join("/");
const decimal = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

export const unitArea = (item: ContractItem) => item.width && item.height ? (item.width * item.height) / 1_000_000 : null;
export function summaryOf(items: ContractItem[]) {
  let units = 0, area = 0, missing = 0;
  for (const item of items) {
    units += Number(item.quantity) || 0;
    const one = unitArea(item);
    if (one === null) missing++; else area += one * (Number(item.quantity) || 0);
  }
  return { items: items.length, units, area: Math.round(area * 10_000) / 10_000, missing };
}

export function paymentTotals(data: Pick<ContractData, "entry" | "balance" | "total">) {
  const sum = (parts: PayPart[]) => parts.reduce((total, p) => total + cents(p.amount), 0);
  const entry = sum(data.entry), balance = sum(data.balance);
  return { entry: entry / 100, balance: balance / 100, difference: (cents(data.total) - entry - balance) / 100 };
}

// ---------------------------------------------------------------- texto final

export type Part = { type: "h1" | "h2" | "p" | "li"; text: string };

function obraParts(data: ContractData): Part[] {
  const w = data.work;
  const identification = [w.cno && `inscrita no Cadastro Nacional de Obras (CNO) sob o nº ${w.cno}`, w.registry && `Cadastro Imobiliário nº ${w.registry}`].filter(Boolean);
  const parts: Part[] = [];
  if (w.address || identification.length) parts.push({ type: "p", text: `Os produtos objeto deste contrato serão instalados na obra situada em ${w.address || "____________________"}${identification.length ? `, ${identification.join(", ")}` : ""}.` });
  if (w.responsibles) parts.push({ type: "p", text: `O acompanhamento técnico da obra é realizado por ${w.responsibles}.` });
  return parts;
}

function paymentParts(data: ContractData): Part[] {
  const totals = paymentTotals(data);
  const line = (p: PayPart) => `${moneyText(p.amount)} – ${methodLabel(p.method)}${p.note ? `, ${p.note}` : ""}${p.due ? ` (vencimento ${shortDay(p.due)})` : ""};`;
  const group = (name: string, total: number, parts: PayPart[]): Part[] => {
    const used = parts.filter((p) => cents(p.amount) > 0);
    if (!used.length) return [];
    const share = cents(data.total) ? ` (${Math.round((cents(total) / cents(data.total)) * 100)}% do valor total)` : "";
    return [{ type: "p", text: `${name} de ${moneyText(total)}${share}:` }, ...used.map((p): Part => ({ type: "li", text: line(p) }))];
  };
  return [...group("Entrada", totals.entry, data.entry), ...group("Saldo", totals.balance, data.balance)];
}

function itemParts(item: ContractItem, position: number, label: string): Part[] {
  const quantity = Number(item.quantity) || 0, one = unitArea(item);
  const parts: Part[] = [
    { type: "h2", text: `${label} ITEM ${position} – ${item.title.toLocaleUpperCase("pt-BR")}` },
    { type: "li", text: `Quantidade: ${String(quantity).replace(".", ",").padStart(2, "0")} ${quantity === 1 ? "unidade" : "unidades"}` },
  ];
  if (one !== null) parts.push({ type: "li", text: `Dimensões: ${item.width} x ${item.height} mm (${quantity > 1 ? `${decimal(one)} m² unitário | ${decimal(one * quantity)} m² total` : `${decimal(one)} m²`})` });
  for (const detail of item.details.split("\n").map((d) => d.replace(/^\s*[-•●]\s*/, "").trim()).filter(Boolean)) parts.push({ type: "li", text: detail });
  return parts;
}

/** Blocos ligados: desligar uma cláusula leva junto as subcláusulas dela. */
function activeBlocks(blocks: Block[]) {
  let parentOn = true;
  return blocks.filter((b) => { if (b.level === 1) parentOn = b.on; return b.on && (b.level === 1 || parentOn); });
}

export function renderContract(data: ContractData): { parts: Part[]; warnings: string[] } {
  const raw: Part[] = [], numbers = new Map<string, string>(), warnings: string[] = [];
  let clause = 0, sub = 0, listed = false;
  for (const block of activeBlocks(data.blocks)) {
    if (block.level === 1) { clause++; sub = 0; } else sub++;
    const number = block.level === 1 ? String(clause) : `${clause}.${sub}`;
    if (block.key) numbers.set(block.key, number);
    if (block.level === 1) raw.push({ type: "h1", text: `${number}. ${block.title.toLocaleUpperCase("pt-BR")}` });
    else raw.push({ type: "h2", text: `${number} ${block.title.toLocaleUpperCase("pt-BR")}`.trim() });
    for (const line of block.body.split("\n").map((l) => l.trim()).filter(Boolean)) {
      if (line === "{itens}") { listed = true; data.items.forEach((item, i) => { sub++; raw.push(...itemParts(item, i + 1, `${clause}.${sub}`)); }); }
      else if (line === "{resumo}") {
        const s = summaryOf(data.items);
        raw.push({ type: "li", text: `Total de itens: ${s.items}` }, { type: "li", text: `Total de unidades: ${String(s.units).replace(".", ",")}` });
        if (!s.missing) raw.push({ type: "li", text: `Área total: ${decimal(s.area)} m²` });
      } else if (line === "{obra}") raw.push(...obraParts(data));
      else if (line === "{pagamento}") raw.push(...paymentParts(data));
      else if (/^[-•●]\s*/.test(line)) raw.push({ type: "li", text: line.replace(/^[-•●]\s*/, "") });
      else raw.push({ type: "p", text: line });
    }
  }

  const totals = paymentTotals(data), summary = summaryOf(data.items);
  const values: Record<string, string> = {
    numero: data.number, contratante: data.client.name, valor_total: moneyText(data.total), valor_orcamento: moneyText(data.quote_total),
    desconto: moneyText(data.discount), entrada: moneyText(totals.entry), saldo: moneyText(totals.balance),
    entrada_percentual: `${cents(data.total) ? Math.round((cents(totals.entry) / cents(data.total)) * 100) : 0}%`,
    prazo_dias: `${data.term_days} (${integerWords(Math.max(0, Math.round(data.term_days || 0)))})`,
    endereco_obra: data.work.address || "____________________", cidade: data.city, data: dateText(data.date),
  };
  const unknown = new Set<string>(), broken = new Set<string>();
  const fill = (text: string) => text.replace(/\{(ref:)?([a-z0-9_-]+)\}/gi, (whole, ref: string | undefined, name: string) => {
    if (ref) { const n = numbers.get(name); if (!n) broken.add(name); return n ?? "____"; }
    if (Object.hasOwn(values, name)) return values[name];
    unknown.add(whole); return whole;
  });
  const parts = raw.map((p) => ({ type: p.type, text: fill(p.text) }));

  if (!data.blocks.length) warnings.push("O contrato não tem cláusulas: cadastre o modelo.");
  if (data.blocks.length && !listed) warnings.push("Nenhuma cláusula tem a linha {itens}: a lista de itens não aparece.");
  if (!data.client.name) warnings.push("Falta o nome do contratante.");
  if (!data.client.doc) warnings.push("Falta o CPF ou CNPJ do contratante.");
  if (summary.missing) warnings.push(`${summary.missing} ${summary.missing === 1 ? "item está" : "itens estão"} sem largura e altura.`);
  if (totals.difference) warnings.push(`Entrada e saldo somam ${money(totals.entry + totals.balance)}, e o valor do contrato é ${money(data.total)}.`);
  if (cents(data.quote_total) - cents(data.discount) !== cents(data.total)) warnings.push("Orçamento menos desconto não dá o valor do contrato.");
  if (broken.size) warnings.push(`Referência a cláusula desligada ou inexistente: ${[...broken].join(", ")}.`);
  if (unknown.size) warnings.push(`Marcador desconhecido no texto: ${[...unknown].join(", ")}.`);
  return { parts, warnings };
}

export const fillIntro = (data: ContractData) => data.intro.replaceAll("{numero}", data.number).replaceAll("{contratante}", data.client.name);

// ---------------------------------------------------------------- modelo colado

const slug = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const mostlyUpper = (text: string) => { const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, ""); return letters.length > 0 && letters.replace(/[^A-ZÀ-Þ]/g, "").length / letters.length > 0.8; };

/**
 * Texto colado do Word: "1. TÍTULO" abre cláusula, "1.2 TÍTULO" ou "1.2" abre subcláusula, linhas com • ou -
 * viram tópicos. No título, [opcional] permite desligar, [desligada] é opcional que já vem desligada
 * e [#chave] permite citar com {ref:chave}.
 * O que vem antes da primeira cláusula é a abertura.
 */
export function parseTemplate(text: string): { intro: string; blocks: Block[] } {
  const intro: string[] = [], blocks: (Block & { lines: string[] })[] = [], used = new Set<string>();
  const unique = (base: string) => { let key = base || "clausula"; for (let n = 2; used.has(key); n++) key = `${base || "clausula"}-${n}`; used.add(key); return key; };
  for (const source of text.replace(/\r/g, "").split("\n")) {
    const line = source.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const sub = /^\d{1,2}\.\d{1,3}\.?(?:\s+(.*))?$/.exec(line), top = /^\d{1,2}\.\s+(.+)$/.exec(line);
    const heading = sub ? (sub[1] ?? "") : top?.[1];
    const tags = heading === undefined ? "" : heading;
    const title = tags.replace(/\[(opcional|desligada|#[\w-]+)\]/gi, "").trim();
    if (sub || (top && mostlyUpper(title))) {
      const off = /\[desligada\]/i.test(tags), optional = off || /\[opcional\]/i.test(tags), key = /\[#([\w-]+)\]/.exec(tags)?.[1];
      const isTitle = !!title && mostlyUpper(title);
      blocks.push({ key: unique(key ?? slug(isTitle ? title : "")), level: sub ? 2 : 1, title: isTitle ? title : "", body: "", optional, on: !off, lines: !isTitle && title ? [title] : [] });
    } else if (blocks.length) blocks[blocks.length - 1].lines.push(line.replace(/^[•●]\s*/, "- "));
    else intro.push(line);
  }
  return { intro: intro.join("\n"), blocks: blocks.map(({ lines, ...b }) => ({ ...b, body: lines.join("\n") })) };
}

/** O modelo de volta em texto, para copiar, ajustar no Word e colar de novo. */
export function templateText(intro: string, blocks: Block[]) {
  let clause = 0, sub = 0;
  const lines = intro ? [intro, ""] : [];
  for (const b of blocks) {
    if (b.level === 1) { clause++; sub = 0; } else sub++;
    const tags = `${b.key ? ` [#${b.key}]` : ""}${b.optional ? (b.on ? " [opcional]" : " [desligada]") : ""}`;
    lines.push(`${b.level === 1 ? `${clause}.` : `${clause}.${sub}`} ${b.title}${tags}`.replace(/\s+/g, " "), ...(b.body ? [b.body] : []), "");
  }
  return lines.join("\n").trim();
}

// ---------------------------------------------------------------- rascunho a partir do pedido

const MEASURE = /(\d+(?:[.,]\d+)?)\s*(?:mm|m)?\s*[x×X*]\s*(\d+(?:[.,]\d+)?)\s*(?:mm|m\b)?/;
const GLASS = /vidro|temperado|laminado|fum[eê]|incolor|refletivo|\d\s*mm|\d\s*\+\s*\d/i;

/** O orçamento guarda "linha | medidas | vidro | acessórios | cor" num texto só; aqui ele volta a ser ficha. */
export function itemFromSale(row: { product: string; description: string | null; quantity: number }): ContractItem {
  const pieces = (row.description ?? "").split(" | ").map((p) => p.trim()).filter(Boolean);
  const at = pieces.findIndex((p) => MEASURE.test(p));
  const item: ContractItem = { title: row.product, quantity: Number(row.quantity) || 1, width: null, height: null, details: "" };
  if (at < 0) return { ...item, details: pieces.join("\n") };
  const found = MEASURE.exec(pieces[at])!;
  let width = Number(found[1].replace(",", ".")), height = Number(found[2].replace(",", "."));
  if (width < 30 && height < 30) { width *= 1000; height *= 1000; }
  const details = pieces.slice(0, at).map((p) => `Linha: ${p}`);
  const rest = pieces.slice(at + 1);
  const color = rest.length >= 3 || (rest.length && !(rest.length === 1 && GLASS.test(rest[0]))) ? rest.pop() : undefined;
  if (color) details.push(`Cor: ${color}`);
  if (rest.length && GLASS.test(rest[0])) details.push(`Vidro: ${rest.shift()}`);
  if (rest.length) details.push(`Acessórios: ${rest.join(" · ")}`);
  return { ...item, width: Math.round(width), height: Math.round(height), details: details.join("\n") };
}

export const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

export function newContract(input: {
  template: ContractTemplate; today: string; number: string; city: string;
  client: Partial<ContractData["client"]>; workAddress: string;
  saleTotal: number; quote: { subtotal: number; freight: number; discount: number } | null;
  items: { product: string; description: string | null; quantity: number }[];
}): ContractData {
  const total = cents(input.saleTotal) / 100, entry = Math.round(cents(total) / 2) / 100, term = 60;
  const quoteTotal = input.quote ? (cents(input.quote.subtotal) + cents(input.quote.freight)) / 100 : total;
  const discount = input.quote && cents(quoteTotal) - cents(input.quote.discount) === cents(total) ? cents(input.quote.discount) / 100 : 0;
  return {
    number: input.number, date: input.today, city: input.city, term_days: term,
    title: input.template.title, contractor: input.template.contractor, signer: input.template.signer, intro: input.template.intro,
    client: { name: "", doc: "", address: "", city: "", cep: "", phone: "", representative: "", ...input.client },
    work: { address: input.workAddress, cno: "", registry: "", responsibles: "" },
    items: input.items.map(itemFromSale),
    quote_total: discount ? quoteTotal : total, discount, total,
    entry: [{ amount: entry, method: "pix", due: input.today, note: "no ato da assinatura" }],
    balance: [{ amount: (cents(total) - cents(entry)) / 100, method: "pix_ou_dinheiro", due: addDays(input.today, term), note: "no ato da entrega do pedido na obra" }],
    witnesses: true,
    blocks: input.template.blocks.map((b) => ({ ...b })),
  };
}
