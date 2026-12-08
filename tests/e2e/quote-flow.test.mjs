// Fluxo comercial completo pela interface, como o usuario faz:
// cliente -> orcamento de calhas (preco automatico) -> PDF A4 -> editar ->
// duplicar -> excluir -> aprovar (venda, pedido, financeiro) -> pagamento.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import { launch, login, BASE, pageProblem, clickAndWait, selectByText } from "./helpers.mjs";
import zlib from "node:zlib";

// Largura x altura (pt) da 1a pagina. O Chromium pode gravar o /MediaBox
// dentro de "object streams" compactados, entao os blocos FlateDecode sao
// descompactados antes de procurar.
function pdfText(buffer) {
  const raw = buffer.toString("latin1");
  let text = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) continue;
    try { text += zlib.inflateSync(buffer.subarray(start, end)).toString("latin1"); } catch { /* imagem ou outro filtro */ }
  }
  return text;
}
function pdfMediaBox(buffer) {
  const box = pdfText(buffer).match(/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/);
  return box ? [Number(box[3]) - Number(box[1]), Number(box[4]) - Number(box[2])] : null;
}

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres@localhost:5499/crm";
const RUN = Date.now().toString();
const CLIENT = `Cliente Fluxo ${RUN}`;

let browser, page, db;
const state = {};

before(async () => {
  db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  // Preco gravado no formato das migrations ("0.50 mm"); a tela usa "0.5mm".
  await db.query(`
    insert into gutter_prices(company_id, product, category, thickness, cut_mm, color, unit_price, active)
    select company_id, 'Calha de Beiral', 'Calhas', '0.50 mm', 200, 'Aluminio Natural', 95, true
    from profiles order by created_at limit 1
    on conflict do nothing`);
  browser = await launch();
  page = await browser.newPage();
  page.on("dialog", (d) => d.accept());
  await login(page, process.env.E2E_EMAIL ?? "admin@teste.local", process.env.E2E_PASSWORD ?? "senha-de-teste-123");
});
after(async () => { await browser?.close(); await db?.end(); });

async function noProblem(step) {
  const problem = await pageProblem(page);
  assert.equal(problem, null, `${step}: ${problem} (${page.url()})`);
}

async function setNumberByLabel(label, value, nth = 0) {
  const inputs = await page.$$eval("label", (ls, l) => ls.map((x, i) => (x.textContent.trim() === l ? i : -1)).filter((i) => i >= 0), label);
  assert.ok(inputs.length > nth, `campo "${label}" nao encontrado`);
  const handle = await page.evaluateHandle((l, n) => [...document.querySelectorAll("label")].filter((x) => x.textContent.trim() === l)[n].parentElement.querySelector("input"), label, nth);
  // Campo controlado pelo React: troca o valor pelo setter nativo e dispara input.
  await handle.asElement().evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, String(value));
}

async function readNumberByLabel(label, nth = 0) {
  return page.evaluate((l, n) => [...document.querySelectorAll("label")].filter((x) => x.textContent.trim() === l)[n].parentElement.querySelector("input").value, label, nth);
}

test("cadastrar cliente", async () => {
  await page.goto(`${BASE}/clientes/novo`, { waitUntil: "networkidle0" });
  await page.type('input[name="name"]', CLIENT);
  await page.type('input[name="phone"]', "(47) 98888-7777");
  assert.equal(await page.$eval('input[name="phone"]', el => el.autocomplete), 'off');
  await page.type('input[placeholder="Ex. Rua Vicente Bernardes"]', "Rua das Calhas");
  await page.type('input[placeholder="Ex. 120 ou S/N"]', "100");
  await page.type('input[name="city"]', "Jaraguá do Sul");
  assert.equal(await page.$eval('select[name="state"]', (el) => el.value), "SC", "UF deve vir SC por padrao");
  await clickAndWait(page, "Salvar cliente");
  await noProblem("cadastrar cliente");
  assert.match(page.url(), /\/clientes\/[0-9a-f-]{36}$/);
  state.clientId = page.url().split("/").pop();
  const savedClient=(await db.query('select name from clients where id=$1',[state.clientId])).rows[0];
  assert.equal(savedClient?.name,CLIENT,'nome do cliente deve preservar palavras e espaços');
  // A tela do cliente chega em partes (esboço de carregamento primeiro): espera o nome aparecer.
  await page.waitForFunction((n) => document.body.innerText.includes(n), { timeout: 15000 }, CLIENT);
  const { rows: leads } = await db.query("select l.client_id, s.name from leads l join pipeline_stages s on s.id = l.stage_id where l.client_id = $1", [state.clientId]);
  assert.equal(leads.length, 1, "cadastro deve lancar o cliente no pipeline");
  assert.equal(leads[0].name, "Novo lead");
});

test("editar cliente", async () => {
  await page.goto(`${BASE}/clientes/${state.clientId}/editar`, { waitUntil: "networkidle0" });
  await page.$eval('input[name="email"]', (el) => (el.value = ""));
  await page.type('input[name="email"]', "cliente@teste.local");
  await clickAndWait(page, "Salvar cliente");
  await noProblem("editar cliente");
  const { rows } = await db.query("select email, address from clients where id=$1", [state.clientId]);
  assert.equal(rows[0].email, "cliente@teste.local");
  assert.equal(rows[0].address, "Rua das Calhas, 100");
});

// Orçamento novo começa vazio: adiciona o primeiro item pelo botão "+ Calhas".
async function addCalha() {
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Calhas")?.click());
  await page.waitForFunction(() => [...document.querySelectorAll("label")].some((l) => l.textContent.trim() === "Metros"));
}

test("criar orcamento de calhas com preco automatico da tabela", async () => {
  await page.goto(`${BASE}/orcamentos/calhas`, { waitUntil: "networkidle0" });
  await selectByText(page, "select.field", CLIENT);
  await addCalha();
  assert.equal(Number(await readNumberByLabel("R$/metro")), 95, "preco da tabela nao foi aplicado (espessura 0.5mm x 0.50 mm)");
  await setNumberByLabel("Metros", 10);
  await page.type('[data-testid="installation-duration-hours"]','1.5');
  const fixture=path.resolve('.test-work',`medidas-internas-${RUN}.txt`);
  fs.mkdirSync(path.dirname(fixture),{recursive:true});fs.writeFileSync(fixture,'MEDIDAS INTERNAS DE TESTE: largura 10 m.');
  await (await page.$('input[name="quote_attachments"]')).uploadFile(fixture);
  await clickAndWait(page, "Salvar orçamento");
  await noProblem("salvar orcamento");
  assert.match(page.url(), /\/orcamentos\/[0-9a-f-]{36}$/);
  state.quoteId = page.url().split("/").pop();
  const { rows } = await db.query("select total, status, installation_duration_minutes from quotes where id=$1", [state.quoteId]);
  assert.equal(rows[0].installation_duration_minutes,90,'duração interna deve ser salva junto com o orçamento');
  assert.equal(Number(rows[0].total), 950);
  const files=(await db.query('select original_name,file_path from quote_internal_attachments where quote_id=$1',[state.quoteId])).rows;
  assert.equal(files.length,1,'arquivo interno não ficou vinculado ao orçamento');
  assert.match(files[0].original_name,/medidas-internas-/);
  const printed=await page.evaluate(async id=>(await fetch(`/orcamentos/${id}/impressao`)).text(),state.quoteId);
  assert.ok(!printed.includes(files[0].original_name),'nome do anexo interno vazou para o documento do cliente');
  assert.ok(!printed.includes(files[0].file_path),'caminho do anexo interno vazou para o documento do cliente');
});

// Clica no botao (confere que a tela nao mostra erro) e baixa o mesmo PDF pela pagina.
async function downloadPdf() {
  const started = Date.now();
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/orcamentos/${state.quoteId}/pdf`), { timeout: 90000 }),
    page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.includes("Baixar PDF")).click()),
  ]);
  const ms = Date.now() - started;
  await page.waitForFunction(() => ![...document.querySelectorAll("button")].some((b) => b.innerText.includes("Gerando PDF")), { timeout: 90000 });
  const alert = await page.$eval("body", (b) => b.querySelector("[role=alert]")?.textContent ?? null);
  assert.equal(alert, null, `botao mostrou erro: ${alert}`);
  const data = await page.evaluate(async (id) => {
    const r = await fetch(`/api/orcamentos/${id}/pdf`);
    const buf = new Uint8Array(await r.arrayBuffer());
    let s = ""; for (const c of buf) s += String.fromCharCode(c);
    return { type: r.headers.get("content-type"), latin1: s };
  }, state.quoteId);
  return { status: res.status(), type: data.type, body: Buffer.from(data.latin1, "latin1"), ms };
}

test("baixar PDF do orcamento em A4 (e segundo download vem do cache)", { timeout: 180000 }, async () => {
  await page.goto(`${BASE}/orcamentos/${state.quoteId}`, { waitUntil: "networkidle0" });
  const first = await downloadPdf();
  assert.equal(first.status, 200, first.body.toString().slice(0, 200));
  assert.equal(first.type, "application/pdf");
  const pdf = first.body.toString("latin1");
  assert.ok(pdf.startsWith("%PDF"), "nao e PDF: " + pdf.slice(0, 300));
  // A4 = 595,28 x 841,89 pt; o Chrome arredonda para pixels (ex.: 594,96 ou 595,92).
  const box = pdfMediaBox(first.body);
  assert.ok(box && Math.abs(box[0] - 595.28) < 1 && Math.abs(box[1] - 841.89) < 1, `PDF nao esta em A4: ${box}`);
  assert.equal((pdfText(first.body).match(/\/Type\s*\/Page[^s]/g) || []).length, 1, "orcamento curto deve caber em 1 pagina");
  const { rows } = await db.query("select pdf_generated_at >= updated_at fresh from quotes where id=$1", [state.quoteId]);
  assert.equal(rows[0].fresh, true, "cache do PDF nao ficou valido apos gerar");
  const second = await downloadPdf();
  assert.equal(second.status, 200);
  console.log(`PDF: 1o download ${first.ms}ms, 2o (cache) ${second.ms}ms`);
  assert.ok(second.ms < 1500, `download do cache demorou ${second.ms}ms`);
});

test("editar orcamento recalcula total e invalida o PDF em cache", async () => {
  await page.goto(`${BASE}/orcamentos/${state.quoteId}/editar`, { waitUntil: "networkidle0" });
  await noProblem("abrir edicao");
  await setNumberByLabel("Metros", 12);
  await clickAndWait(page, "Salvar orçamento");
  await noProblem("salvar edicao");
  const { rows } = await db.query("select total, pdf_generated_at >= updated_at fresh from quotes where id=$1", [state.quoteId]);
  assert.equal(Number(rows[0].total), 1140);
  assert.notEqual(rows[0].fresh, true);
});

test("duplicar e excluir orcamento", async () => {
  await page.goto(`${BASE}/orcamentos/${state.quoteId}`, { waitUntil: "networkidle0" });
  await clickAndWait(page, "Duplicar");
  await noProblem("duplicar");
  const dupId = page.url().match(/orcamentos\/([0-9a-f-]{36})/)?.[1];
  assert.ok(dupId && dupId !== state.quoteId, `duplicar nao abriu o novo orcamento: ${page.url()}`);
  const { rows } = await db.query("select total from quotes where id=$1", [dupId]);
  assert.equal(Number(rows[0].total), 1140);
  await page.goto(`${BASE}/orcamentos/${dupId}`, { waitUntil: "networkidle0" });
  await clickAndWait(page, "Excluir");
  await noProblem("excluir");
  assert.equal((await db.query("select 1 from quotes where id=$1", [dupId])).rowCount, 0);
});

test("aprovar orcamento gera venda, pedido e conta a receber", async () => {
  await page.goto(`${BASE}/orcamentos/${state.quoteId}`, { waitUntil: "networkidle0" });
  await clickAndWait(page, "Salvar e aprovar orçamento");
  await noProblem("aprovar");
  assert.match(page.url(), /\/vendas\/[0-9a-f-]{36}/);
  state.saleId = page.url().match(/vendas\/([0-9a-f-]{36})/)[1];
  const q = await db.query("select status, sale_id from quotes where id=$1", [state.quoteId]);
  assert.equal(q.rows[0].status, "aprovado");
  assert.equal(q.rows[0].sale_id, state.saleId);
  const s = await db.query("select total from sales where id=$1", [state.saleId]);
  assert.equal(Number(s.rows[0].total), 1140);
  assert.equal((await db.query("select 1 from orders where sale_id=$1", [state.saleId])).rowCount, 1, "pedido nao criado");
  const fe = await db.query("select id, total_amount from financial_entries where sale_id=$1 and entry_type='receber'", [state.saleId]);
  assert.ok(fe.rowCount >= 1, "conta a receber nao criada");
  state.entryId = fe.rows[0].id;
});

test("venda aprovada permite conferir medidas e registrar pagamento sem sair da venda", async () => {
  await page.goto(`${BASE}/vendas/${state.saleId}`, { waitUntil: "networkidle0" });
  const links = await page.$$eval('nav[aria-label="Ações da venda"] a', nodes => nodes.map(n => n.textContent.trim()));
  assert.ok(links.includes('Abrir pedido')); assert.ok(links.includes('Abrir orçamento'));
  assert.ok(await page.$('.sale-next-action a[href="#conferencia-medidas"]'));
  await page.click('a[href="#conferencia-medidas"]');
  await page.evaluate(() => [...document.querySelectorAll('#conferencia-medidas button')].find(b => b.textContent.includes('Confirmar medidas conferidas')).click());
  await page.waitForFunction(() => [...document.querySelectorAll('#conferencia-medidas button')].some(b => b.textContent.includes('Reabrir conferência')));
  const step = (await db.query("select i.status from order_checklist_items i join orders o on o.id=i.order_id where o.sale_id=$1 and i.title='Medidas conferidas'", [state.saleId])).rows[0];
  assert.equal(step?.status, 'concluido');
  await page.click('.sale-next-action button');
  await page.waitForSelector('[role=dialog] input[name=amount]');
  await setNumberByLabel('Valor pago', 570);
  await clickAndWait(page, 'Confirmar baixa');
  await noProblem('registrar pagamento na venda');
  assert.equal(new URL(page.url()).pathname, `/vendas/${state.saleId}`);
  const sale = (await db.query('select paid_amount,open_amount from sales where id=$1', [state.saleId])).rows[0];
  assert.equal(Number(sale.paid_amount),570); assert.equal(Number(sale.open_amount),570);
  const order = (await db.query('select paid_amount,open_amount from v_order_overview where id=(select id from orders where sale_id=$1)', [state.saleId])).rows[0];
  assert.equal(Number(order.paid_amount),570); assert.equal(Number(order.open_amount),570);
  fs.mkdirSync('.test-work/mobile', { recursive: true });
  await page.screenshot({ path: '.test-work/mobile/sale-actions-desktop.png', fullPage: true });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(`${BASE}/vendas/${state.saleId}`, { waitUntil: 'networkidle0' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'ações da venda cabem no celular');
  await page.screenshot({ path: '.test-work/mobile/sale-actions-mobile.png', fullPage: true });
  await page.setViewport({ width: 1366, height: 900 });
});

test("orcamento aprovado nao mostra Editar nem Excluir", async () => {
  await page.goto(`${BASE}/orcamentos/${state.quoteId}`, { waitUntil: "networkidle0" });
  const buttons = await page.$$eval("a, button", (els) => els.map((e) => e.innerText.trim()));
  assert.ok(!buttons.includes("Editar") && !buttons.includes("Excluir"));
});

test("orcamento salva sozinho: volta depois de recarregar, aparece na lista e sai dela ao salvar", { timeout: 120000 }, async () => {
  await page.goto(`${BASE}/orcamentos/calhas`, { waitUntil: "networkidle0" });
  await selectByText(page, "select.field", CLIENT);
  await addCalha();
  await setNumberByLabel("Metros", 7);
  const saved = () => page.waitForFunction(() => document.body.innerText.includes("Salvo automaticamente"), { timeout: 20000 });
  await saved();
  const draftId = new URL(page.url()).searchParams.get("rascunho");
  assert.ok(draftId, "a tela nao ganhou o endereco do rascunho");
  const stored = async () => (await db.query("select data, saved_quote_id from quote_drafts where id=$1", [draftId])).rows[0];
  assert.equal((await stored())?.data.items[0].meters, 7, "rascunho nao chegou ao sistema");
  const restored = () => page.waitForFunction(() => [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === "Metros")?.parentElement.querySelector("input").value === "7", { timeout: 20000 });
  await page.reload({ waitUntil: "networkidle0" });
  await restored();
  // Outro computador (ou navegador limpo): volta pelo que esta no sistema.
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await restored();
  await page.goto(`${BASE}/orcamentos`, { waitUntil: "networkidle0" });
  await page.waitForFunction((n) => document.querySelector('[aria-label="Orçamentos não finalizados"]')?.textContent.includes(n), { timeout: 20000 }, CLIENT);
  await page.goto(`${BASE}/orcamentos/calhas?rascunho=${draftId}`, { waitUntil: "networkidle0" });
  await restored();
  await clickAndWait(page, "Salvar orçamento");
  await noProblem("salvar orcamento recuperado");
  const quoteId = new URL(page.url()).pathname.split("/").pop();
  assert.match(quoteId, /^[0-9a-f-]{36}$/);
  assert.equal((await stored())?.saved_quote_id, quoteId, "rascunho continuou aberto depois de salvar");
  await page.waitForFunction((id) => !Object.keys(localStorage).some((k) => k.endsWith(id)), { timeout: 20000 }, draftId);
});
