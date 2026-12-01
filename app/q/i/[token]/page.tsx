import type { Metadata } from "next";
import { factoryAdmin } from "@/lib/factory-os-server";
import { loadInstallState } from "@/lib/install-os-server";
import { InstallQr } from "@/components/install-qr";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "OS de instalação", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { state, error } = await loadInstallState(token);
  if (!state) return <main className="mx-auto max-w-md p-6"><div className="card p-6 text-center"><p className="text-lg font-semibold">OS não disponível</p><p className="mt-2 text-sm text-ink/70">{error}</p></div></main>;
  // Fotos e vídeos do escritório: endereço temporário, válido por 2 horas.
  const db = factoryAdmin();
  const signed = state.media.length && db ? (await db.storage.from("os-media").createSignedUrls(state.media.map(m => m.path), 7200)).data ?? [] : [];
  const url = new Map(signed.map(s => [s.path, s.signedUrl]));
  const { company_id: _company, ...visible } = state;
  void _company;
  return <InstallQr token={token} state={{
    ...visible, order_id: null, service_id: null,
    media: state.media.map(m => ({ ...m, path: "", url: url.get(m.path) ?? undefined })),
    issues: state.issues.map(i => ({ ...i, created_at: "" })),
    factory: state.factory && { ...state.factory, order: { ...state.factory.order, id: "", sale_id: "" }, sheet: { ...state.factory.sheet, updated_at: null } },
  }} />;
}
