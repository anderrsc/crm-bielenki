import type { Metadata } from "next";
import { loadQrState } from "@/lib/factory-os-server";
import { FactoryQr } from "@/components/factory-qr";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "OS da fábrica", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { state, error } = await loadQrState(token);
  if (!state) return <main className="mx-auto max-w-md p-6"><div className="card p-6 text-center"><p className="text-lg font-semibold">OS não disponível</p><p className="mt-2 text-sm text-ink/70">{error}</p></div></main>;
  // Horários ficam só para o escritório: o celular recebe apenas quem fez cada etapa.
  const hide = (v: string | null) => (v ? "feito" : null);
  const phases = state.phases.map(p => ({ ...p, cut_at: hide(p.cut_at), checked_at: hide(p.checked_at), paint_sent_at: hide(p.paint_sent_at), paint_back_at: hide(p.paint_back_at), finished_at: hide(p.finished_at) }));
  const changed = Boolean(state.sheet.updated_at && state.phases.some(p => p.cut_at && !p.finished_at && state.sheet.updated_at! > p.cut_at));
  const { company_id: _company, ...visible } = state;
  void _company;
  return <FactoryQr token={token} changed={changed} state={{
    ...visible, phases,
    sheet: { ...state.sheet, updated_at: null },
    order: { ...state.order, sale_id: "" },
    issues: state.issues.map(i => ({ ...i, photos: i.photos.map(() => ""), created_at: "" })),
  }} />;
}
