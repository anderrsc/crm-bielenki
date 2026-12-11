import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MARQUINHOS_CATALOG } from "@/lib/gutter-catalog";

const fixture=vi.hoisted(()=>({count:6,hidePrices:false,notes:'',payment:null as string|null,discount:0}));
vi.mock("@/app/(crm)/actions",()=>({approveQuote:vi.fn(),deleteQuote:vi.fn(),duplicateQuote:vi.fn(),updateQuoteSeller:vi.fn(),updateQuotePaymentMethod:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>{const createClient=async()=>({from:(table:string)=>{
  let result: unknown;
  if(table==='quotes') result={id:'00000000-0000-4000-8000-000000000123',quote_number:'EXEMPLO-001',status:'rascunho',subtotal:fixture.count*100,discount:fixture.discount,payment_method:fixture.payment,payment_methods:['pix','cartao','cheque','dinheiro'],freight:0,total:fixture.count*100,created_at:'2026-11-02',valid_until:'2026-12-02',installation_deadline:'A combinar',installation_duration_minutes:135,seller_name:'Equipe Marquinhos',hide_unit_prices:fixture.hidePrices,notes:fixture.notes||'EXEMPLO SEM VALIDADE COMERCIAL. Ilustrações de referência. Medidas e detalhes devem ser confirmados antes da fabricação.',client:{name:'CLIENTE DE EXEMPLO',city:'Jaraguá do Sul',state:'SC'},company:{name:'Calhas e Esquadrias Marquinhos',trade_name:'Calhas e Esquadrias Marquinhos'}};
  else if(table==='gutter_quotes')result={items:MARQUINHOS_CATALOG.pieces.slice(0,fixture.count).map(piece=>({product:piece.name,category:piece.category,thickness:'0.50 mm',cut:'300',color:'Aluminio Natural',quantity:1,meters:2,unit_price:50,total:100}))};
  else result=[];
  const query={select:()=>query,eq:()=>query,single:async()=>({data:result,error:null}),maybeSingle:async()=>({data:result,error:null}),then:(resolve:(value:unknown)=>unknown)=>Promise.resolve({data:result,error:null}).then(resolve)};
  return query;
}});return {createClient,getRequestClient:createClient};});

import { QuoteDocument } from "@/components/quote-document";

test.each([1,6,20])("printed quote embeds %i item drawings and QR codes",async count=>{
  fixture.count=count;
  const html=renderToStaticMarkup(await QuoteDocument({id:'00000000-0000-4000-8000-000000000123',printOnly:true}));
  expect((html.match(/class="quote-piece-image"/g)||[]).length).toBe(count);
  expect((html.match(/class="quote-piece-qr"/g)||[]).length).toBe(count);
  expect(html).not.toContain('src="/catalogo/');
  expect(html).not.toContain('Planejamento da instalação');
  expect(html).not.toContain('Duração da instalação (horas da equipe)');
  expect(html).toContain('pecas-3d.html#platibanda');
  expect(html).not.toContain('api.qrserver.com');
  // So a peca e o QR code; a foto "na obra" aparece no modelo 3D (via QR).
  expect(html).not.toContain("quote-installed-image");
  // Logo original no orcamento (sem os textos redesenhados do menu).
  const logo=Buffer.from(html.match(/class="quote-logo-img"[^>]*src="data:image\/svg\+xml;base64,([^"]+)"|src="data:image\/svg\+xml;base64,([^"]+)"[^>]*class="quote-logo-img"/)?.slice(1).find(Boolean)??'','base64').toString();
  expect(logo).toContain('<svg');
  expect(logo).not.toContain('aria-label="CALHAS E ESQUADRIAS"');
  // Marca d'agua: logo original da Marquinhos, quase invisivel.
  const wm=Buffer.from(html.match(/class="quote-watermark"[^>]*background-image:url\(&quot;data:image\/svg\+xml;base64,([^&]+)&quot;\)/)?.[1]??'','base64').toString();
  // Sem transparencia (senao o Windows rasteriza a folha e o texto sai borrado).
  expect(wm).not.toContain('opacity');
  const wmLogo=Buffer.from(wm.match(/href="data:image\/svg\+xml;base64,([^"]+)"/)?.[1]??'','base64').toString();
  expect(wmLogo).toContain('<svg');
  expect(wmLogo).toContain('fill="#f5f5f5"');
  expect(wmLogo).not.toContain('fill="#000000"');
  expect(html).toContain('Anderson Bielenki');
  expect(html).not.toContain('Anexos internos');
  expect(html).not.toContain('quote_attachments');
  expect(html).not.toContain('quote-empty-row');
  if(process.env.CATALOG_PREVIEW_DIR){mkdirSync(process.env.CATALOG_PREVIEW_DIR,{recursive:true});writeFileSync(path.join(process.env.CATALOG_PREVIEW_DIR,`quote-${count}.html`),html);}
});

test.each([true,false])("sem unitário, com total por item: flag ou proposta WVetro antiga (flag %s)", async hidePrices => {
  fixture.count=2;
  fixture.hidePrices=hidePrices;
  fixture.notes=hidePrices?'':'Referente à proposta nº 1768 de 19/08/2026.';
  try {
    const html=renderToStaticMarkup(await QuoteDocument({id:'00000000-0000-4000-8000-000000000123',printOnly:true}));
    expect(html).not.toContain('quote-unit-value');
    // Decisão de 25/11 (commit 4605b35): o total por item continua; só o unitário some.
    expect(html).toContain('quote-td-total');
    // CRM-007: subtotal, desconto e frete aparecem mesmo sem o unitário.
    expect(html).toContain('quote-fin-row');
    expect(html).toContain('DESCONTO');
    expect(html).toContain('TOTAL GERAL');
    expect(html).toContain('200,00');
    expect(html).toContain('DESCRIÇÃO');
    expect(html).toContain('QTD.');
    // 100,00 aparece como total de cada item (o unitário segue escondido: sem 'quote-unit-value').
    expect(html).toContain('100,00');
  } finally {fixture.hidePrices=false;fixture.notes='';}
});

test("estilo da marca d'agua presente (cobre a folha inteira, por cima do conteudo)", () => {
  const css = require("node:fs").readFileSync(path.join(process.cwd(), "app/quote-paper.css"), "utf8") as string;
  const rule = css.match(/\.quote-watermark\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(rule).toMatch(/position:\s*absolute/);
  expect(rule).toMatch(/inset:\s*0/);
  expect(rule).toMatch(/pointer-events:\s*none/);
});

test("CRM-007: a proposta mostra só a forma de pagamento escolhida, com unitário e desconto", async () => {
  fixture.count=2; fixture.payment='pix'; fixture.discount=15;
  try {
    const html=renderToStaticMarkup(await QuoteDocument({id:'00000000-0000-4000-8000-000000000123',printOnly:true}));
    const pay=html.match(/data-testid="quote-payment-chosen">([^<]*)</)?.[1];
    expect(pay).toBe('PIX');
    for (const other of ['Cartão','Cheque','Dinheiro']) expect(html).not.toContain('>'+other+'<');
    expect(html).toContain('quote-unit-value');
    expect(html).toContain('UNIT.');
    expect(html).toMatch(/DESCONTO<\/span><span>R\$\s*15,00/);
  } finally { fixture.payment=null; fixture.discount=0; }
});

test("CRM-007: sem forma escolhida a proposta mostra um traço, nunca todas as formas", async () => {
  fixture.count=2;
  const html=renderToStaticMarkup(await QuoteDocument({id:'00000000-0000-4000-8000-000000000123',printOnly:true}));
  expect(html.match(/data-testid="quote-payment-chosen">([^<]*)</)?.[1]).toBe('—');
  for (const other of ['PIX','Cartão','Cheque','Dinheiro']) expect(html).not.toContain('>'+other+'<');
});
