// Preço do calheiro: tabela da empresa (com instalação) menos o desconto de
// retirada (padrão 25%), e o valor no Pix/dinheiro com mais um desconto em cima.
// Roda no servidor ao salvar: o preço gravado nunca vem do navegador.
import { fabricatedMeterPrice, paintMeterPrice, type GutterQuoteRates } from "@/lib/gutter-quote-pricing";
import { FABRICATED_CATEGORIES, OTHER_CATEGORIES, PRODUCTS_BY_CATEGORY, PRODUCT_RENAMES, gutterCategoryForProduct, gutterColors, gutterCuts, gutterThicknesses, type GutterPrice } from "@/lib/gutters";
import { normalizeProductName, uniqueProductNames } from "@/lib/gutter-catalog";

export type CalheiroPieceInput = { kind: "peca"; product: string; thickness: string; cut: string; color: string; meters: number; quantity: number; note?: string };
export type CalheiroExtraInput = { kind: "acessorio"; product: string; quantity: number; note?: string };
export type CalheiroItemInput = CalheiroPieceInput | CalheiroExtraInput;
export type CalheiroItem = CalheiroItemInput & { unit: string; unit_price: number; total: number; missing_price: boolean };

export const CALHEIRO_THICKNESSES = gutterThicknesses;
export const CALHEIRO_CUTS = gutterCuts;
export const CALHEIRO_COLORS = gutterColors.filter(c => c !== "Pintura Personalizado");
// Mão de obra é do calheiro: não entra na lista de peças da empresa.
const PIECE_CATEGORIES = FABRICATED_CATEGORIES;
const EXTRA_CATEGORIES = OTHER_CATEGORIES.filter(c => c !== "Serviços");

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown, fallback = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fallback; };
const officialName = (product: string) => PRODUCT_RENAMES[normalizeProductName(product)] ?? product;

export function calheiroFactor(discountPercent: number) {
  return Math.max(0, 1 - num(discountPercent) / 100);
}

/** Lista de peças fabricadas e de acessórios que o calheiro pode escolher. */
export function calheiroOptions(prices: GutterPrice[]) {
  const pieces = uniqueProductNames(PIECE_CATEGORIES.flatMap(c => PRODUCTS_BY_CATEGORY[c]));
  const extras = uniqueProductNames([
    ...EXTRA_CATEGORIES.flatMap(c => PRODUCTS_BY_CATEGORY[c]),
    ...prices.filter(p => p.active && !p.thickness && !p.cut_mm && EXTRA_CATEGORIES.includes((p.category || gutterCategoryForProduct(p.product)) as never)).map(p => officialName(p.product)),
  ]).filter(name => !/^calha de beiral c\//i.test(name) && extraUnitPrice(prices, name) !== undefined);
  return { pieces, extras };
}

function extraRow(prices: GutterPrice[], product: string) {
  const name = normalizeProductName(officialName(product));
  return prices.find(p => p.active && normalizeProductName(officialName(p.product)) === name && !p.thickness && !p.cut_mm);
}
export function extraUnitPrice(prices: GutterPrice[], product: string): number | undefined {
  const row = extraRow(prices, product);
  const price = row ? num(row.unit_price) : 0;
  return price > 0 ? price : undefined;
}

/** Preço cheio (tabela) do metro de uma peça, já com a pintura quando não é natural. */
export function pieceMeterPrice(prices: GutterPrice[], rates: GutterQuoteRates, item: Pick<CalheiroPieceInput, "product" | "thickness" | "cut" | "color">) {
  const base = fabricatedMeterPrice(prices, rates, item);
  if (base === undefined) return undefined;
  return base + (paintMeterPrice(rates, item.color) ?? 0);
}

export function sanitizeCalheiroItems(raw: unknown): CalheiroItemInput[] {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max);
  return raw.slice(0, 200).flatMap((r): CalheiroItemInput[] => {
    if (!r || typeof r !== "object") return [];
    const row = r as Record<string, unknown>;
    const quantity = Math.max(0, Math.min(10000, num(row.quantity, 1)));
    const product = text(row.product);
    if (!product || quantity <= 0) return [];
    const note = text(row.note, 200) || undefined;
    if (row.kind === "acessorio") return [{ kind: "acessorio", product, quantity, note }];
    const meters = Math.max(0, Math.min(10000, num(row.meters, 0)));
    if (meters <= 0) return [];
    return [{ kind: "peca", product, thickness: text(row.thickness, 20), cut: text(row.cut, 20), color: text(row.color, 60) || "Aluminio Natural", meters, quantity, note }];
  });
}

export function priceCalheiroItems(input: CalheiroItemInput[], prices: GutterPrice[], rates: GutterQuoteRates, discountPercent: number, pixPercent: number) {
  const factor = calheiroFactor(discountPercent);
  const items: CalheiroItem[] = input.map(item => {
    if (item.kind === "peca") {
      const full = pieceMeterPrice(prices, rates, item);
      const unit_price = round2((full ?? 0) * factor);
      return { ...item, unit: "metro", unit_price, total: round2(unit_price * item.meters * item.quantity), missing_price: full === undefined };
    }
    const full = extraUnitPrice(prices, item.product);
    const row = extraRow(prices, item.product);
    const unit_price = round2((full ?? 0) * factor);
    return { ...item, unit: row?.unit || "unidade", unit_price, total: round2(unit_price * item.quantity), missing_price: full === undefined };
  });
  const total = round2(items.reduce((s, i) => s + i.total, 0));
  const totalPix = round2(total * calheiroFactor(pixPercent));
  return { items, total, totalPix };
}

export const brl = (n: number) => num(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function describeItem(item: CalheiroItemInput) {
  if (item.kind === "acessorio") return item.product;
  const color = /natural/i.test(item.color) ? "Alumínio natural" : item.color.replace(/^Pintura\s+/i, "Pintura ");
  return `${item.product} · ${item.thickness} · corte ${item.cut} · ${color}`;
}
export function itemQuantityLabel(item: CalheiroItemInput) {
  if (item.kind === "acessorio") return `${item.quantity.toLocaleString("pt-BR")}`;
  const m = item.meters.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  return item.quantity === 1 ? `${m} m` : `${item.quantity.toLocaleString("pt-BR")} × ${m} m`;
}

// ─── Versão do cliente do calheiro ────────────────────────────────────────────
export type CustomerLine = { name: string; description?: string; quantity: number; unit: string; unit_price: number };
export type CustomerVersion = {
  lines: CustomerLine[];
  labor?: number;
  payment_terms?: string;
  validity_days?: number;
  notes?: string;
  photos?: string[];
};

export function sanitizeCustomer(raw: unknown): CustomerVersion {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const lines = (Array.isArray(r.lines) ? r.lines : []).slice(0, 200).flatMap((l): CustomerLine[] => {
    const x = (l ?? {}) as Record<string, unknown>;
    const name = text(x.name, 160);
    if (!name) return [];
    return [{ name, description: text(x.description, 300) || undefined, quantity: Math.max(0, num(x.quantity, 1)), unit: text(x.unit, 20) || "un", unit_price: round2(Math.max(0, num(x.unit_price))) }];
  });
  const photos = (Array.isArray(r.photos) ? r.photos : []).map(p => String(p)).filter(p => /^[0-9a-f-]{36}\/[\w.-]+$/i.test(p)).slice(0, 12);
  return {
    lines,
    labor: round2(Math.max(0, num(r.labor))),
    payment_terms: text(r.payment_terms, 600) || undefined,
    validity_days: Math.max(1, Math.min(365, Math.round(num(r.validity_days, 7)))),
    notes: text(r.notes, 1500) || undefined,
    photos,
  };
}

export function customerTotal(c: CustomerVersion) {
  return round2(c.lines.reduce((s, l) => s + l.quantity * l.unit_price, 0) + (c.labor ?? 0));
}

/** Primeira versão do cliente: uma linha por item, com o preço que o calheiro paga + margem. */
export function defaultCustomerLines(items: CalheiroItem[], marginPercent = 0): CustomerLine[] {
  const k = 1 + marginPercent / 100;
  return items.map(i => i.kind === "peca"
    ? { name: i.product, description: describeItem(i).split(" · ").slice(1).join(" · "), quantity: round2(i.meters * i.quantity), unit: "m", unit_price: round2(i.unit_price * k) }
    : { name: i.product, quantity: i.quantity, unit: i.unit === "metro" ? "m" : "un", unit_price: round2(i.unit_price * k) });
}
