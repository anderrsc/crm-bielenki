import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { fromText, quantityText, whenText, worksText, type Arrival } from "@/lib/arrivals";

const WIDTH = 595.28, HEIGHT = 841.89, MARGIN = 36, USABLE = WIDTH - MARGIN * 2;

/** Aviso em PDF para a produção: o que vai chegar, de onde e quando, com espaço para conferir no papel. Sem valores. */
export async function arrivalsPdf(arrivals: Arrival[], options: { single: boolean; today: string; now?: Date }): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.15, 0.13), muted = rgb(0.35, 0.39, 0.37), pale = rgb(0.93, 0.95, 0.93), red = rgb(0.7, 0.1, 0.1), line = rgb(0.8, 0.83, 0.8);
  const clean = (s: string) => [...s.replace(/\s+/g, " ")].map((ch) => { try { font.encodeText(ch); return ch; } catch { return "?"; } }).join("");
  const wrap = (text: string, max: number, size: number, f: PDFFont = font) => {
    const out: string[] = []; let current = "";
    for (const word of clean(text).split(" ")) {
      const joined = current ? `${current} ${word}` : word;
      if (f.widthOfTextAtSize(joined, size) <= max) { current = joined; continue; }
      if (current) out.push(current);
      current = "";
      for (const ch of word) { if (current && f.widthOfTextAtSize(current + ch, size) > max) { out.push(current); current = ""; } current += ch; }
    }
    if (current || !out.length) out.push(current);
    return out;
  };

  let page!: PDFPage, y = 0;
  const generated = (options.now ?? new Date()).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  const title = options.single && arrivals[0] ? `Chegada de material · compra ${arrivals[0].number}` : "Materiais a chegar";
  const addPage = () => {
    page = doc.addPage([WIDTH, HEIGHT]); y = HEIGHT - MARGIN;
    page.drawText("MARQUINHOS | PRODUÇÃO", { x: MARGIN, y: y - 8, size: 9, font: bold, color: muted });
    page.drawText(clean(title), { x: MARGIN, y: y - 28, size: 16, font: bold, color: ink });
    page.drawText(`Gerado em ${generated}`, { x: MARGIN, y: y - 42, size: 8, font, color: muted });
    y -= 58;
  };
  const room = (height: number) => { if (y - height < MARGIN + 20) { addPage(); return true; } return false; };
  const text = (value: string, size: number, f: PDFFont = font, color = ink, indent = 0) => {
    for (const part of wrap(value, USABLE - indent, size, f)) { room(size + 4); page.drawText(part, { x: MARGIN + indent, y: y - size, size, font: f, color }); y -= size + 4; }
  };

  addPage();
  if (!arrivals.length) text("Nada pendente para chegar.", 11, font, muted);
  for (const a of arrivals) {
    room(110);
    const late = a.pending && !!a.expected_at && a.expected_at < options.today;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 1, color: ink });
    y -= 6;
    text(whenText(a, options.today).toUpperCase(), 12, bold, late ? red : ink);
    text(`De: ${fromText(a)}`, 11, bold);
    text(a.works.length ? `Para: ${worksText(a.works)}` : worksText(a.works), 10);
    text(`Compra ${a.number}`, 8, font, muted);
    y -= 2;
    const header = () => {
      page.drawRectangle({ x: MARGIN, y: y - 16, width: USABLE, height: 16, color: pale });
      for (const [label, x] of [["Chegou", 4], ["Quantidade", 48], ["Código", 130], ["Material", 214]] as const)
        page.drawText(label, { x: MARGIN + x, y: y - 11, size: 8, font: bold, color: ink });
      y -= 16;
    };
    room(40); header();
    // Só o que ainda falta; se a compra já chegou inteira, lista o que veio.
    for (const item of a.items.filter((i) => !a.pending || Number(i.pending) > 0)) {
      const amount = wrap(quantityText(a.pending ? item.pending : item.received, item.unit), 76, 9, bold);
      const code = wrap(item.code ?? "-", 78, 8), name = wrap(item.description, USABLE - 218, 9);
      const height = Math.max(amount.length, code.length, name.length) * 12 + 8;
      if (room(height)) { text(`Continuação da compra ${a.number}`, 8, font, muted); header(); }
      page.drawRectangle({ x: MARGIN + 12, y: y - 15, width: 11, height: 11, borderColor: ink, borderWidth: 0.8 });
      amount.forEach((part, n) => page.drawText(part, { x: MARGIN + 48, y: y - 12 - n * 12, size: 9, font: bold, color: ink }));
      code.forEach((part, n) => page.drawText(part, { x: MARGIN + 130, y: y - 12 - n * 12, size: 8, font, color: muted }));
      name.forEach((part, n) => page.drawText(part, { x: MARGIN + 214, y: y - 12 - n * 12, size: 9, font, color: ink }));
      y -= height;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.4, color: line });
    }
    room(30);
    page.drawText("Conferido por: ______________________   Data: ____/____/______   Obs.:", { x: MARGIN, y: y - 20, size: 9, font, color: muted });
    y -= 40;
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Página ${i + 1} de ${pages.length}`, { x: MARGIN, y: 20, size: 8, font, color: muted }));
  doc.setTitle(clean(title)); doc.setAuthor("Marquinhos Calhas e Esquadrias");
  return doc.save();
}
