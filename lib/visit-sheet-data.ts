import QRCode from "qrcode";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Item do orçamento como vai para a ficha: sem nenhum valor. */
export type SheetItem = { key: string; name: string; details: string[]; quantity: string };
export type SheetMedia = { id: string; kind: "foto" | "video" | "pdf"; name: string; url: string | null; qr?: string; selected: boolean };
export type SheetExtras = {
  companyId: string;
  /** Link sem login impresso no QR; nulo se não deu para criar. */
  recordUrl: string | null;
  recordQr: string | null;
  saleId: string | null;
  saleNumber: string | null;
  orderId: string | null;
  quoteId: string | null;
  quotes: { id: string; label: string }[];
  items: SheetItem[];
  media: SheetMedia[];
  canAttach: boolean;
  warning: string | null;
};

export type QuoteRow = { product: string; description: string | null; unit?: string | null; quantity: number; item_type?: string | null };
export type GutterRow = { product: string; thickness: string | null; cut: string | null; color: string | null; quantity: number; meters: number | null };

const num = (value: number) => Number(value || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const COMPLEMENTARY = ["condutores", "acessorios", "servicos", "itens especiais"];
const plain = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Monta os itens da ficha. Preço, total e desconto não são lidos nem repassados. */
export function sheetItems(rows: QuoteRow[], gutter: GutterRow[], isGutter: boolean): SheetItem[] {
  const fabrication: SheetItem[] = gutter.map((row, i) => ({
    key: `c${i}`,
    name: [row.product, row.thickness, row.cut ? `c/${row.cut}` : null, row.color && row.color !== "Aluminio Natural" ? row.color : null].filter(Boolean).join(" "),
    details: [],
    quantity: Number(row.meters) > 0 ? `${num(row.quantity)} × ${num(Number(row.meters))} m` : num(row.quantity),
  }));
  // No orçamento de calhas, quote_items guarda só os complementares (o resto já veio acima).
  const others = rows.filter(row => !isGutter || (row.item_type && !["calha", "esquadria", "fabricacao"].includes(row.item_type)));
  return [...fabrication, ...others.map((row, i): SheetItem => {
    const unit = row.unit && row.unit !== "un" ? ` ${row.unit}` : "";
    const pieces = (row.description ?? "").split("|").map(p => p.trim()).filter(Boolean);
    if (pieces[0] && COMPLEMENTARY.includes(plain(pieces[0]))) pieces.shift();
    return { key: `i${i}`, name: row.product, details: pieces, quantity: `${num(row.quantity)}${unit}` };
  })];
}

const IMAGE = /\.(jpe?g|png|webp|gif)$/i;

export async function loadSheetExtras(db: SupabaseClient, input: { clientId: string; companyId: string; saleId?: string; quoteId?: string; siteUrl: string }): Promise<SheetExtras> {
  const { clientId, companyId, siteUrl } = input;
  const valid = (id?: string) => (id && /^[0-9a-f-]{36}$/i.test(id) ? id : undefined);
  const saleId = valid(input.saleId);
  const [quotesResult, saleResult, orderResult, measurementsResult, officeResult] = await Promise.all([
    db.from("quotes").select("id,quote_number,status,sale_id,created_at").eq("client_id", clientId).order("created_at", { ascending: false }).limit(30),
    saleId ? db.from("sales").select("id,sale_number").eq("id", saleId).eq("client_id", clientId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    saleId ? db.from("orders").select("id,sale_id").eq("sale_id", saleId).eq("client_id", clientId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from("measurements").select("id").eq("client_id", clientId).limit(100),
    db.rpc("os_is_office"),
  ]);
  const quotes = (quotesResult.data ?? []) as { id: string; quote_number: string; status: string; sale_id: string | null }[];
  const sale = saleResult.data as { id: string; sale_number: string } | null;
  const asked = quotes.find(q => q.id === valid(input.quoteId));
  const quote = asked ?? (sale ? quotes.find(q => q.sale_id === sale.id) : quotes[0]) ?? null;
  const orderId = (orderResult.data as { id: string } | null)?.id ?? null;
  const measurementIds = ((measurementsResult.data ?? []) as { id: string }[]).map(m => m.id);

  const [itemsResult, gutterResult, officeMedia, measurePhotos, attachments] = await Promise.all([
    quote ? db.from("quote_items").select("product,description,unit,quantity,item_type").eq("quote_id", quote.id) : Promise.resolve({ data: [], error: null }),
    quote ? db.from("gutter_quotes").select("items:gutter_quote_items(product,thickness,cut,color,quantity,meters)").eq("quote_id", quote.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from("os_media").select("id,file_path,original_name,content_type").or([`client_id.eq.${clientId}`, orderId && `order_id.eq.${orderId}`].filter(Boolean).join(",")).order("created_at"),
    measurementIds.length ? db.from("measurement_photos").select("id,file_path,original_name").in("measurement_id", measurementIds).order("created_at") : Promise.resolve({ data: [], error: null }),
    quote ? db.from("quote_internal_attachments").select("id,file_path,original_name").eq("quote_id", quote.id).order("created_at") : Promise.resolve({ data: [], error: null }),
  ]);

  type File = { id: string; file_path: string; original_name: string; content_type?: string };
  const sign = async (bucket: string, files: File[]) => {
    if (!files.length) return new Map<string, string>();
    const { data } = await db.storage.from(bucket).createSignedUrls(files.map(f => f.file_path), 3600);
    return new Map<string, string>((data ?? []).flatMap(s => (s.signedUrl ? [[s.path ?? "", s.signedUrl] as const] : [])));
  };
  const office = (officeMedia.data ?? []) as File[];
  const photos = (measurePhotos.data ?? []) as File[];
  const internal = ((attachments.data ?? []) as File[]).filter(f => IMAGE.test(f.original_name));
  const images = office.filter(f => f.content_type?.startsWith("image/"));
  const [officeUrls, photoUrls, internalUrls] = await Promise.all([sign("os-media", images), sign("measurement-photos", photos), sign("quote-internal-attachments", internal)]);
  // QR sem login (pede só o nome): link secreto da ficha, o mesmo para todos os QR da folha.
  const link = await db.rpc("sheet_qr_link", { p_client_id: clientId, p_sale_id: sale?.id ?? null, p_quote_id: quote?.id ?? null });
  const recordUrl = link.data ? `${siteUrl.replace(/\/$/, "")}/q/f/${link.data}` : null;
  const videos = await Promise.all(office.filter(f => f.content_type?.startsWith("video/")).map(async (f): Promise<SheetMedia> => {
    const url = recordUrl ? `${recordUrl}#v-${f.id}` : null;
    return { id: f.id, kind: "video", name: f.original_name, url, qr: url ? await QRCode.toDataURL(url, { margin: 1, width: 200 }) : undefined, selected: true };
  }));
  const photo = (f: File, urls: Map<string, string>, selected: boolean): SheetMedia => ({ id: f.id, kind: "foto", name: f.original_name, url: urls.get(f.file_path) ?? null, selected });
  const failed = [quotesResult, itemsResult, gutterResult, officeMedia, measurePhotos, link].some(r => r.error);

  return {
    companyId, recordUrl, recordQr: recordUrl ? await QRCode.toDataURL(recordUrl, { margin: 1, width: 240 }) : null,
    saleId: sale?.id ?? null, saleNumber: sale?.sale_number ?? null, orderId, quoteId: quote?.id ?? null,
    quotes: quotes.map(q => ({ id: q.id, label: `${q.quote_number} · ${q.status}` })),
    items: sheetItems((itemsResult.data ?? []) as QuoteRow[], ((gutterResult.data as { items?: GutterRow[] } | null)?.items) ?? [], Boolean(gutterResult.data)),
    media: [
      ...images.map(f => photo(f, officeUrls, true)),
      ...photos.map(f => photo(f, photoUrls, true)),
      // Anexos internos do orçamento começam desmarcados: podem ter coisa que não vai para o papel.
      ...internal.map(f => photo(f, internalUrls, false)),
      ...videos,
      // PDF fica só no QR (a pessoa abre pela ficha aberta no celular); não sai no papel.
      ...office.filter(f => f.content_type === "application/pdf").map((f): SheetMedia => ({ id: f.id, kind: "pdf", name: f.original_name, url: null, selected: false })),
    ],
    canAttach: officeResult.data === true,
    warning: failed ? "Parte das informações não carregou. Atualize a página antes de imprimir." : null,
  };
}
