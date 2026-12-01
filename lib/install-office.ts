// Dados da instalação/manutenção para as telas do escritório (com login). Os horários só chegam para a gerência.
import type { SupabaseClient } from "@supabase/supabase-js";
import QRCode from "qrcode";
import { installQrUrl } from "@/lib/factory-os-link";
import type { InstallState } from "@/lib/install-os";

export type InstallOfficeData = {
  state: InstallState & { company_id: string };
  link: { url: string; image: string } | null;
  events: { id: number; phase: number; step: string; worker_name: string | null; details: Record<string, unknown>; files: { url: string; video: boolean }[]; created_at: string }[];
  issuePhotos: Record<string, string[]>;
  balance: number | null;
  office: boolean; canUpdate: boolean;
};

/** Sem a atualização do banco (ou sem permissão) devolve null e a tela segue sem esta parte. */
export async function loadInstallOffice(db: SupabaseClient, target: { orderId?: string; serviceId?: string; saleId?: string }): Promise<InstallOfficeData | null> {
  const { orderId = null, serviceId = null } = target;
  const { data, error } = await db.rpc("install_office_state", { p_order_id: orderId, p_service_id: serviceId });
  const state = data as InstallOfficeData["state"] | null;
  if (error || !state?.phases) return null;
  const column = orderId ? "order_id" : "service_id", id = orderId ?? serviceId!;
  const [linkRow, events, office, canUpdate, finance] = await Promise.all([
    db.from("os_qr_links").select("token").eq(column, id).eq("kind", orderId ? "instalacao" : "servico").is("revoked_at", null).maybeSingle(),
    db.from("install_events").select("id,phase,step,worker_name,details,media,created_at").eq(column, id).order("created_at", { ascending: false }).limit(40),
    db.rpc("os_is_office"),
    db.rpc("has_table_access", { resource: orderId ? "orders" : "service_orders", action: "update" }),
    target.saleId ? db.rpc("has_table_access", { resource: "financial_entries", action: "select" }) : Promise.resolve({ data: false }),
  ]);
  const sign = async (bucket: string, paths: string[]) => {
    if (!paths.length) return new Map<string | null, string>();
    const { data: signed } = await db.storage.from(bucket).createSignedUrls(paths, 3600);
    return new Map((signed ?? []).map(s => [s.path, s.signedUrl]));
  };
  const rows = (events.data ?? []) as (Omit<InstallOfficeData["events"][number], "files"> & { media: string[] | null })[];
  const media = await sign("os-media", [...state.media.map(m => m.path), ...rows.flatMap(e => e.media ?? [])]);
  state.media = state.media.map(m => ({ ...m, url: media.get(m.path) ?? undefined }));
  // Problemas de manutenção aparecem aqui (os de pedido já saem na tela da OS).
  const issuePhotos: Record<string, string[]> = {};
  if (serviceId && state.issues.length) {
    const found = await db.from("factory_issues").select("id,photos").eq("service_id", serviceId);
    const list = (found.data ?? []) as { id: string; photos: string[] }[];
    const urls = await sign("factory-photos", list.flatMap(i => i.photos));
    for (const i of list) issuePhotos[i.id] = i.photos.map(p => urls.get(p)).filter(Boolean) as string[];
  }
  const url = linkRow.data?.token ? installQrUrl(String(linkRow.data.token)) : null;
  let balance: number | null = null;
  if (target.saleId && finance.data === true) {
    const sale = await db.from("sales").select("open_amount").eq("id", target.saleId).maybeSingle();
    balance = sale.data ? Number((sale.data as { open_amount: number }).open_amount) : null;
  }
  return {
    state, balance, office: office.data === true, canUpdate: canUpdate.data === true, issuePhotos,
    link: url ? { url, image: await QRCode.toDataURL(url, { margin: 1, width: 240 }) } : null,
    events: rows.map(({ media: files, ...e }) => ({ ...e, files: (files ?? []).flatMap(p => media.get(p) ? [{ url: media.get(p)!, video: /\.(mp4|mov|webm|3gp)$/i.test(p) }] : []) })),
  };
}
