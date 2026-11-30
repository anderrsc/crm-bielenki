import chromium from "@sparticuz/chromium-min";
import puppeteer from "puppeteer-core";
import { addQuotePdfCredit } from "./quote-pdf-credit";

const CHROMIUM_PACK_URL = "https://github.com/Sparticuz/chromium/releases/download/v149.0.0/chromium-v149.0.0-pack.x64.tar";

// Reaproveita o Chromium headless entre chamadas na mesma instancia da
// lambda ("quente"). Lancar o Chromium do zero (baixar o pack remoto +
// subir o processo) e o maior custo de tempo na geracao do PDF.
let browserPromise: Promise<import("puppeteer-core").Browser> | null = null;

// No máximo 2 PDFs sendo gerados ao mesmo tempo: Node e Chromium dividem a memória do container,
// e vários orçamentos + recibos juntos derrubavam o site inteiro.
const MAX_PDF_PAGES = 2;
let activePages = 0;
const waiting: (() => void)[] = [];
export async function acquirePdfSlot(): Promise<() => void> {
  if (activePages >= MAX_PDF_PAGES) await new Promise<void>((resolve) => waiting.push(resolve));
  activePages++;
  let released = false;
  return () => { if (released) return; released = true; activePages--; waiting.shift()?.(); };
}

export async function getBrowser() {
  if (browserPromise) {
    // Uma falha ao abrir o Chromium não pode ficar guardada: a próxima chamada tenta de novo.
    const existing = await browserPromise.catch(() => null);
    if (existing?.connected) return existing;
    browserPromise = null;
  }
  const launching = (async () => {
    // Servidor comum (Railway/Docker): usa o Chromium instalado no sistema.
    // Vercel (lambda): baixa o pack do @sparticuz/chromium-min.
    const systemChromium = process.env.CHROMIUM_PATH;
    const executablePath = systemChromium || await chromium.executablePath(CHROMIUM_PACK_URL);
    return puppeteer.launch({
      args: systemChromium
        ? ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--font-render-hinting=none"]
        : chromium.args,
      // A4 (210mm x 297mm) a 96 CSS DPI = 794 x 1123 px. Um viewport fora
      // dessa proporcao faz o Chromium renderizar o conteudo em outra
      // escala antes de encaixar na folha A4 do PDF, distorcendo qualquer
      // medida em mm (ex.: o ladrilho da marca d'agua).
      defaultViewport: { width: 794, height: 1123 },
      executablePath,
      headless: true,
    });
  })();
  browserPromise = launching;
  launching.catch(() => { if (browserPromise === launching) browserPromise = null; });
  return launching;
}

export function parseCookieHeader(cookieHeader: string, origin: string) {
  return cookieHeader
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c.includes("="))
    .map((c) => {
      const idx = c.indexOf("=");
      return { name: c.slice(0, idx), value: c.slice(idx + 1), url: origin };
    });
}

// Gera o PDF do orcamento renderizando a propria pagina do sistema em um
// Chromium headless (mesmo motor do navegador), com emulateMediaType("print").
// Isso garante que o PDF fique sempre identico ao que aparece na tela.
export async function generateQuotePdfBuffer(params: {
  origin: string;
  quoteId: string;
  cookieHeader: string;
  host: string;
}): Promise<Buffer> {
  const releaseSlot = await acquirePdfSlot();
  try {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    // A folha e 100% renderizada no servidor; sem JS o Chromium nao precisa
    // baixar/executar os bundles do Next nem hidratar a pagina.
    await page.setJavaScriptEnabled(false);
    const cookies = parseCookieHeader(params.cookieHeader, params.origin);
    if (cookies.length > 0) await page.setCookie(...cookies);

    // Rota de impressao dedicada (app/(print)/orcamentos/[id]/impressao):
    // so a folha do orcamento, sem o layout do CRM. Renderizar a pagina
    // normal trazia menu/cabecalho escondidos por visibility:hidden, que
    // continuavam ocupando espaco e tiravam a folha do tamanho A4.
    // O evento "load" so dispara depois que todas as <img> (logo, QR) terminaram
    // de carregar, e os dados ja vem prontos no HTML (server component).
    await page.goto(`${params.origin}/orcamentos/${params.quoteId}/impressao`, { waitUntil: "load", timeout: 45000 });

    await page.emulateMediaType("print");

    await page.evaluate(()=>document.fonts.ready);
    if(!await page.$('.quote-sheet'))throw new Error('Documento indisponível. Entre novamente para gerar o PDF.');
    const credit = await page.$eval(".quote-paper-credit", (element) =>
      Array.from(element.children, (child) => child.textContent?.trim() ?? ""),
    );
    // A margem inferior do @page reserva espaço para o crédito do PDF.
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });

    return Buffer.from(await addQuotePdfCredit(pdfBuffer, credit[0], credit[1]));
  } finally {
    await page.close();
  }
  } finally { releaseSlot(); }
}
