import type { SupabaseClient } from "@supabase/supabase-js";
import QRCode from "qrcode";
import { factoryQrUrl } from "@/lib/factory-os-link";
import { conductorText, paintText, type Conductor, type FactorySheet } from "@/lib/factory-os";
import { stepList } from "@/lib/production-phase";
import { loadProductionStepPhotos } from "@/lib/production-photos";

export type OpCut = { product: string; thickness: string | null; cut: string | null; color: string | null; pieces: number; length_m: number; meters: number; coil: string | null; kg: number | null; status: string | null };
export type OpReserved = { product: string; thickness_mm: number | null; cut_mm: number | null; meters: number; coil: string | null; kg: number | null; status: string | null };
export type OpPattern = { coil_width_mm: number; coil_meters: number; cuts: { cut_mm: number; strips: number }[] };
export type OpStepRow = { number: number; name: string; doneAt: string | null; by: string | null; notes: string | null; photos: number; images: { url: string; caption: string | null }[] };

export type ProductionOrderSheetData = {
  id: string; number: string; flowType: string; esquadrias: boolean; currentStep: number; status: string;
  orderId: string; orderNumber: string; saleId: string | null; saleNumber: string | null; wvetroNumber: string | null; pickup: boolean;
  client: { name: string; phone: string | null; address: string | null };
  deadline: string | null; deadlineText: string | null; responsible: string | null; measurer: string | null; notes: string | null;
  items: { product: string; description: string | null; quantity: number; unit: string | null; parts: string[] | null }[];
  specs: { label: string; value: string }[];
  cuts: OpCut[]; otherReserved: OpReserved[]; oneMm: OpPattern[];
  steps: OpStepRow[]; qr: string | null;
};

type Raw = {
  op: { id: string; number: string; flow_type: string; current_step: number; status: string; planned_end: string | null; notes: string | null; responsible: string | null };
  order: { id: string; number: string; sale_id: string | null; sale_number: string | null; wvetro_number: string | null; pickup: boolean };
  quote: { production_deadline: string | null; installation_deadline: string | null; measurer: string | null };
  client: { name: string; phone: string | null; address: string | null } | null;
  sheet: { saved: boolean; paint_color: string | null; paint_notes: string | null; needs_paint: boolean | null; support_type: string | null; screws: string | null; headcaps: string | null; chimney: string | null; special_notes: string | null; conductors: Conductor[] | null } | null;
  items: { product: string; description: string | null; quantity: number; unit: string | null }[];
  phases: { needs_paint: boolean }[] | null; photo_counts: Record<string, number> | null;
  cuts: OpCut[]; other_reserved: OpReserved[]; one_mm: OpPattern[] | null;
  steps: { step: number; name: string; completed_at: string | null; by: string | null; notes: string | null; photos: number }[];
};

/** Esquadria: "linha | medidas | vidro | acessórios | cor". Só separa quando as 5 partes estão lá; senão vai o texto como está. */
export function windowParts(description: string | null): string[] | null {
  const parts = (description ?? "").split("|").map(p => p.trim());
  return parts.length === 5 && parts.every(Boolean) ? parts : null;
}

/** Monta a OP impressa a partir de production_order_sheet. Sem a atualização do banco ou sem acesso devolve null. */
export async function loadProductionOrderSheet(db: SupabaseClient, id: string): Promise<ProductionOrderSheetData | null> {
  const { data, error } = await db.rpc("production_order_sheet", { p_op: id });
  if (error || !data) return null;
  const r = data as Raw;
  const esquadrias = r.op.flow_type === "esquadrias";
  const names = stepList(r.op.flow_type, r.order.pickup);
  const logs = new Map(r.steps.map(s => [s.step, s]));
  const s = r.sheet;
  const specs: { label: string; value: string }[] = [];
  if (s && !esquadrias) {
    specs.push({ label: "Pintura", value: paintText(s as FactorySheet, (r.phases ?? []).some(p => p.needs_paint)) });
    if (s.support_type) specs.push({ label: "Suporte", value: s.support_type });
    if (s.screws) specs.push({ label: "Parafusos", value: s.screws });
    if (s.headcaps) specs.push({ label: "Cabeceiras", value: s.headcaps });
    if (s.chimney) specs.push({ label: "Chaminé", value: s.chimney });
    if (s.conductors?.length) specs.push({ label: "Condutores", value: s.conductors.map(conductorText).join("; ") });
    if (s.special_notes) specs.push({ label: "Observações", value: s.special_notes });
  }
  // Fotos das etapas: sem acesso ou com falha, a OP sai só com a contagem.
  const images = await loadProductionStepPhotos(db, id).catch(() => []);
  let qr: string | null = null;
  if (!esquadrias) {
    const link = await db.rpc("os_qr_link", { p_order_id: r.order.id });
    const url = link.error || !link.data ? null : factoryQrUrl(String(link.data));
    qr = url ? await QRCode.toDataURL(url, { margin: 0, width: 400, errorCorrectionLevel: "M" }) : null;
  }
  return {
    id: r.op.id, number: r.op.number, flowType: r.op.flow_type, esquadrias, currentStep: r.op.current_step, status: r.op.status,
    orderId: r.order.id, orderNumber: r.order.number, saleId: r.order.sale_id, saleNumber: r.order.sale_number, wvetroNumber: r.order.wvetro_number, pickup: r.order.pickup,
    client: r.client ?? { name: "—", phone: null, address: null },
    deadline: r.op.planned_end ?? r.quote.production_deadline, deadlineText: r.quote.installation_deadline,
    responsible: r.op.responsible, measurer: r.quote.measurer, notes: r.op.notes,
    items: r.items.map(i => ({ ...i, parts: esquadrias ? windowParts(i.description) : null })),
    specs, cuts: r.cuts ?? [], otherReserved: r.other_reserved ?? [], oneMm: r.one_mm ?? [],
    steps: names.map((name, i) => {
      const log = logs.get(i + 1);
      const stepImages = images.filter(p => p.step_number === i + 1 && p.photo_url).map(p => ({ url: p.photo_url, caption: p.caption ?? null }));
      const counted = Math.max(Number(log?.photos ?? 0), Number(r.photo_counts?.[String(i + 1)] ?? 0), stepImages.length);
      return { number: i + 1, name, doneAt: log?.completed_at ?? null, by: log?.by ?? null, notes: log?.notes ?? null, photos: counted, images: stepImages };
    }),
    qr,
  };
}
