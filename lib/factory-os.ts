/** OS da fábrica: tipos e textos usados pela página do QR, pela tela do escritório e pela impressão. */

export const SUPPORTS = ["Grande", "Médio", "Torcido", "Estrutura metálica", "Especial"] as const;
export const SCREWS = ["Inox", "Zincado/Galvanizado", "Não usa"] as const;
/** Parafuso padrão: sem escolha na OS vale zincado, para liberar o corte mais rápido. */
export const DEFAULT_SCREWS = "Zincado/Galvanizado";
export const CONDUCTOR_OPTIONS = [
  "Cano de alumínio", "Cano de PVC", "Corrente", "Curva de alumínio (frente)", "Curva de alumínio (lateral)",
  "Joelho de PVC", "Curva de PVC", "Y de PVC", "45° de PVC",
];
export const ISSUE_KINDS: Record<string, string> = {
  medida_errada: "Medida errada", falta_material: "Falta de material", peca_amassada: "Peça amassada",
  corrigir_os: "Pedir correção da OS", outro: "Outro problema",
};
export const BOARD_STAGES: Record<string, string> = {
  aguardando_autorizacao: "Aguardando o escritório", corte_dobra: "Corte e dobra", aguardando_pintura: "Aguardando ir para pintura",
  na_pintura: "Na pintura", voltou_pintura: "Voltou da pintura", conferido: "Conferido, falta finalizar", finalizado: "Pronto na fábrica",
};
export const EVENT_LABELS: Record<string, string> = {
  corte_autorizado: "Corte autorizado", dobrado: "Peças dobradas e conferidas", pintura_enviada: "Foi para a pintura",
  pintura_voltou: "Voltou da pintura", finalizar: "Etapas internas finalizadas", problema: "Problema relatado", os_alterada: "OS alterada pelo escritório",
};

export type Conductor = { item: string; qty: string; note?: string };
export type FactoryItem = { product: string; description: string | null; unit: string; quantity: number; phase: number; painted: boolean };
export type FactoryPhase = {
  phase: number; needs_paint: boolean;
  cut_at: string | null; cut_by: string | null; checked_at: string | null; checked_by: string | null;
  paint_sent_at: string | null; paint_sent_by: string | null; paint_due: string | null;
  paint_back_at: string | null; paint_back_by: string | null; finished_at: string | null; finished_by: string | null;
};
export type FactorySheet = {
  saved: boolean; split_phases: boolean; pickup: boolean; needs_paint: boolean | null; support_type: string | null; screws: string | null;
  paint_color_id: string | null; paint_color: string | null; paint_notes: string | null; headcaps: string | null; chimney: string | null;
  special_notes: string | null; conductors: Conductor[]; updated_at: string | null;
};
export type FactoryIssue = { id: string; phase: number; kind: string; description: string | null; worker: string; photos: string[]; created_at: string; resolved_at: string | null };
export type FactoryState = {
  order: { id: string; number: string; sale_id: string; op_stage: string | null; closed_at: string; deadline: string | null; measurer: string | null };
  client: { name: string; phone: string | null; address: string };
  items: FactoryItem[]; has_beiral: boolean; has_platibanda: boolean; sheet: FactorySheet; missing: string[];
  phases: FactoryPhase[]; issues: FactoryIssue[]; workers: string[];
};

export const qty = (n: number) => (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 3 }));
export const brDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
export const phaseName = (phase: number, split: boolean) => (!split ? "" : phase === 1 ? "Fase 1 · Calhas" : "Fase 2 · Rufos e demais peças");

/** Texto da cor: cadastro + observação; sem nada, alumínio natural quando não há pintura. */
export function paintText(sheet: FactorySheet, needsPaint: boolean) {
  const text = [sheet.paint_color, sheet.paint_notes].filter(Boolean).join(" — ");
  return needsPaint ? text || "Cor ainda não informada" : text || "Sem pintura";
}

export function conductorText(c: Conductor) {
  return `${c.qty ? `${c.qty} × ` : ""}${c.item}${c.note ? ` (${c.note})` : ""}`;
}

/** Calhas do pedido (rufos, pingadeiras e outras peças não levam cabeceira). Nome repetido ganha número. */
export function calhaLabels(items: Pick<FactoryItem, "product" | "description">[]): string[] {
  const names = items.filter(i => /^calha/i.test(i.product)).map(i => {
    const detail = i.description?.split("|")[0]?.trim();
    return (detail && detail.toLowerCase() !== i.product.toLowerCase() ? `${i.product} — ${detail}` : i.product).replace(/[;:]/g, ",").slice(0, 80);
  });
  const seen = new Map<string, number>();
  return names.map(n => { const k = (seen.get(n) ?? 0) + 1; seen.set(n, k); return names.filter(x => x === n).length > 1 ? `${n} (${k})` : n; });
}

/** O texto das cabeceiras guarda uma parte por calha ("Calha — 3,96: valor"), separadas por "; ". */
export function parseHeadcaps(text: string | null, labels: string[]) {
  const byLabel: Record<string, string> = {};
  const rest: string[] = [];
  for (const part of (text ?? "").split("; ").map(p => p.trim()).filter(Boolean)) {
    const label = labels.find(l => part.startsWith(`${l}: `));
    if (label && !(label in byLabel)) byLabel[label] = part.slice(label.length + 2); else rest.push(part);
  }
  return { byLabel, general: rest.join("; ") };
}

export function buildHeadcaps(entries: { label: string; value: string }[], general: string) {
  const clean = (v: string) => v.replace(/;/g, ",").trim();
  return [...entries.filter(e => clean(e.value)).map(e => `${e.label}: ${clean(e.value)}`), clean(general)].filter(Boolean).join("; ");
}

export type ChecklistLine ={ key: string; label: string; value: string };

/** Itens que a fábrica confirma em cada etapa, com o valor ao lado para conferir. */
export function checklist(state: Pick<FactoryState, "items" | "sheet">, phase: FactoryPhase, step: "dobrado" | "finalizar"): ChecklistLine[] {
  const { sheet } = state;
  const items = state.items.filter(i => i.phase === phase.phase);
  const spec = (index: number) => [...new Set(items.map(i => i.description?.split("|")[index]?.trim()).filter(Boolean))].join(", ");
  const parts = (i: FactoryItem) => i.description?.includes("|") ?? false;
  const thickness = items.some(parts) ? spec(1) : "";
  const colors = items.some(parts) ? spec(3) : "";
  const beiral = items.some(i => /beiral/i.test(i.product));
  const color: ChecklistLine = { key: "cor", label: "Cor", value: [colors, phase.needs_paint ? paintText(sheet, true) : ""].filter(Boolean).join(" · ") || "Conforme as peças" };
  const thick: ChecklistLine = { key: "espessura", label: "Espessura do material", value: thickness || "Conforme as peças" };
  const caps: ChecklistLine = { key: "cabeceira", label: "Cabeceiras", value: sheet.headcaps || "Nenhuma informada" };
  const support: ChecklistLine[] = beiral ? [{ key: "suporte", label: "Suportes", value: sheet.support_type || "Não informado" }] : [];
  if (step === "finalizar") return [caps, color, thick, ...support];
  return [
    { key: "pecas", label: "Todas as peças, medidas e quantidades", value: `${items.length} ${items.length === 1 ? "item" : "itens"}` },
    thick, color, caps,
    { key: "entrega", label: "Instalação ou retirada", value: sheet.pickup ? "RETIRADA na empresa" : "INSTALAÇÃO" },
    { key: "especiais", label: "Chaminé ou algo diferente", value: [sheet.chimney, sheet.special_notes].filter(Boolean).join(" · ") || "Nada informado" },
    ...support,
    { key: "condutores", label: "Condutores", value: sheet.conductors.map(conductorText).join("; ") || "Nenhum informado" },
    { key: "parafusos", label: "Parafusos", value: sheet.screws || DEFAULT_SCREWS },
  ];
}
