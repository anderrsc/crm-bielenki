import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { dateText, fillIntro, renderContract, type ContractData } from "@/lib/contracts";

const WIDTH = 595.28, HEIGHT = 841.89, MARGIN = 56, USABLE = WIDTH - MARGIN * 2, FOOT = 48;

/** PDF A4 do contrato, para imprimir e assinar. */
export async function contractPdf(data: ContractData, options: { logo?: Uint8Array } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.07, 0.07), muted = rgb(0.45, 0.45, 0.45);
  const clean = (s: string) => [...s.replace(/[●◦]/g, "•").replace(/\s+/g, " ")].map((ch) => { try { font.encodeText(ch); return ch; } catch { return "?"; } }).join("");
  const wrap = (text: string, max: number, size: number, f: PDFFont) => {
    const out: string[] = []; let current = "";
    for (const word of clean(text).trim().split(" ")) {
      const joined = current ? `${current} ${word}` : word;
      if (f.widthOfTextAtSize(joined, size) <= max) { current = joined; continue; }
      if (current) out.push(current);
      current = "";
      for (const ch of word) { if (current && f.widthOfTextAtSize(current + ch, size) > max) { out.push(current); current = ""; } current += ch; }
    }
    if (current || !out.length) out.push(current);
    return out;
  };

  let page: PDFPage = doc.addPage([WIDTH, HEIGHT]), y = HEIGHT - MARGIN;
  const newPage = () => { page = doc.addPage([WIDTH, HEIGHT]); y = HEIGHT - MARGIN; };
  const room = (height: number) => { if (y - height < FOOT + 12) newPage(); };
  const text = (value: string, size = 10, f = font, indent = 0, after = 4) => {
    for (const line of wrap(value, USABLE - indent, size, f)) { room(size + 4); page.drawText(line, { x: MARGIN + indent, y: y - size, size, font: f, color: ink }); y -= size + 4; }
    y -= after;
  };
  const centered = (value: string, size: number, f = bold) => {
    for (const line of wrap(value, USABLE - 40, size, f)) { room(size + 7); page.drawText(line, { x: (WIDTH - f.widthOfTextAtSize(line, size)) / 2, y: y - size, size, font: f, color: ink }); y -= size + 7; }
  };

  // Cabeçalho: logo à esquerda e os dados da contratada à direita.
  const contractor = data.contractor.split("\n").map((l) => l.trim()).filter(Boolean);
  let logoHeight = 0;
  if (options.logo) {
    const image = await doc.embedPng(options.logo), width = 165;
    logoHeight = (image.height / image.width) * width;
    page.drawImage(image, { x: MARGIN, y: y - logoHeight, width, height: logoHeight });
  }
  let side = y;
  contractor.forEach((line, i) => {
    for (const part of wrap(line, USABLE - 200, 8.5, i ? font : bold)) { page.drawText(part, { x: MARGIN + 200, y: side - 9, size: 8.5, font: i ? font : bold, color: ink }); side -= 11.5; }
  });
  y = Math.min(side, y - logoHeight) - 36;
  centered(data.title.toLocaleUpperCase("pt-BR"), 15);
  y -= 4;
  centered(`Orçamento nº ${data.number}${data.client.name ? ` – ${data.client.name}` : ""}`, 11, font);
  y -= 18;

  const c = data.client;
  text("CONTRATANTE", 11, bold);
  text(c.name || "____________________", 10, bold, 0, 0);
  for (const line of [c.doc && `CPF/CNPJ: ${c.doc}`, c.address && `Endereço: ${c.address}`, [c.city, c.cep && `CEP ${c.cep}`].filter(Boolean).join(" – "), c.representative && `Representante legal: ${c.representative}`, c.phone && `Telefone: ${c.phone}`]) if (line) text(line, 10, font, 0, 0);
  y -= 8;
  text("CONTRATADA", 11, bold);
  contractor.forEach((line, i) => text(line, 10, i ? font : bold, 0, 0));
  y -= 8;
  for (const line of fillIntro(data).split("\n").filter((l) => l.trim())) text(line);

  for (const part of renderContract(data).parts) {
    if (part.type === "h1") { y -= 8; room(60); text(part.text, 12, bold, 0, 5); }
    else if (part.type === "h2") { y -= 3; room(44); text(part.text, 10, bold, 0, 2); }
    else if (part.type === "li") {
      const lines = wrap(part.text, USABLE - 24, 10, font);
      lines.forEach((line, i) => { room(14); if (!i) page.drawText("•", { x: MARGIN + 10, y: y - 10, size: 10, font, color: ink }); page.drawText(line, { x: MARGIN + 24, y: y - 10, size: 10, font, color: ink }); y -= 14; });
      y -= 1;
    } else text(part.text);
  }

  // Assinaturas sempre inteiras numa página.
  const signatures = 150 + (data.witnesses ? 80 : 0);
  room(signatures);
  y -= 12;
  text(`${data.city || "____________"}, ${dateText(data.date)}`);
  const column = (USABLE - 30) / 2;
  const box = (x: number, top: number, lines: [string, PDFFont][]) => {
    page.drawLine({ start: { x, y: top }, end: { x: x + column, y: top }, thickness: 0.8, color: ink });
    let at = top - 4;
    for (const [value, f] of lines) for (const part of wrap(value, column, 9, f)) { page.drawText(part, { x, y: at - 9, size: 9, font: f, color: ink }); at -= 12; }
  };
  const company = contractor[0] ?? "", document = contractor.find((l) => /^CNPJ/i.test(l));
  y -= 44;
  box(MARGIN, y, [["CONTRATANTE", bold], [c.name, font], ...(c.doc ? [[`CPF/CNPJ: ${c.doc}`, font] as [string, PDFFont]] : []), ...(c.representative ? [[c.representative, font] as [string, PDFFont]] : []), ["CPF: ________________", font]]);
  box(MARGIN + column + 30, y, [["CONTRATADA", bold], [company, font], ...(document ? [[document, font] as [string, PDFFont]] : []), ...(data.signer ? [[data.signer, font] as [string, PDFFont]] : []), ["CPF: ________________", font]]);
  y -= 96;
  if (data.witnesses) {
    y -= 18;
    [MARGIN, MARGIN + column + 30].forEach((x, i) => box(x, y, [[`TESTEMUNHA ${i + 1}`, bold], ["Nome: ___________________________", font], ["CPF: ________________", font]]));
    y -= 60;
  }

  const pages = doc.getPages(), footer = clean(`Contrato – Orçamento nº ${data.number}${c.name ? ` – ${c.name}` : ""}`).slice(0, 80);
  pages.forEach((p, i) => {
    const label = `${footer} | Página ${i + 1} de ${pages.length}`;
    p.drawText(label, { x: (WIDTH - font.widthOfTextAtSize(label, 8)) / 2, y: 28, size: 8, font, color: muted });
  });
  doc.setTitle(clean(`Contrato ${data.number}`)); doc.setAuthor(clean(company || "Marquinhos Calhas e Esquadrias"));
  return doc.save();
}
