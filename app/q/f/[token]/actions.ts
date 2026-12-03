"use server";
// Ficha aberta pelo QR (sem login): pede só o nome. O banco confere o link e não devolve valores.
import { factoryAdmin, validToken } from "@/lib/factory-os-server";
import { sheetItems, type GutterRow, type QuoteRow, type SheetItem } from "@/lib/visit-sheet-data";

export type PublicSheet = {
  client: { name: string; phone: string | null; address: string | null; neighborhood: string | null; city: string | null; state: string | null };
  saleNumber: string | null;
  items: SheetItem[];
  media: { id: string; kind: "foto" | "video"; name: string; url: string }[];
};
type State = {
  client: PublicSheet["client"]; sale_number: string | null; items: QuoteRow[]; gutter: GutterRow[]; is_gutter: boolean;
  media: { id: string; path: string; name: string; type: string }[]; photos: { id: string; path: string; name: string }[];
};

export async function openSheet(token: string, name: string): Promise<{ sheet?: PublicSheet; error?: string }> {
  const db = factoryAdmin();
  const invalid = { error: "Este QR não abre mais. Peça uma ficha nova no escritório." };
  if (!db || !validToken(token)) return invalid;
  const { data, error } = await db.rpc("sheet_qr_open", { p_token: token, p_name: String(name).slice(0, 80) });
  if (error?.message.includes("NOME_INVALIDO")) return { error: "Escreva o seu nome." };
  if (error?.message.includes("LINK_INVALIDO")) return invalid;
  if (error || !data) return { error: "Não foi possível abrir agora. Tente de novo." };
  const state = data as State;
  const sign = async (bucket: string, paths: string[]) => {
    if (!paths.length) return new Map<string, string>();
    const signed = (await db.storage.from(bucket).createSignedUrls(paths, 7200)).data ?? [];
    return new Map<string, string>(signed.flatMap(s => (s.signedUrl ? [[s.path ?? "", s.signedUrl] as const] : [])));
  };
  const [office, measured] = await Promise.all([sign("os-media", state.media.map(m => m.path)), sign("measurement-photos", state.photos.map(p => p.path))]);
  return {
    sheet: {
      client: state.client, saleNumber: state.sale_number,
      items: sheetItems(state.items, state.gutter, state.is_gutter),
      media: [
        ...state.media.map(m => ({ id: m.id, kind: m.type.startsWith("video/") ? "video" as const : "foto" as const, name: m.name, url: office.get(m.path) ?? "" })),
        ...state.photos.map(p => ({ id: p.id, kind: "foto" as const, name: p.name, url: measured.get(p.path) ?? "" })),
      ].filter(m => m.url),
    },
  };
}
