// Retirada na empresa tem uma única fonte: o tipo de venda do pedido. O orçamento pela tabela de retirada, a ficha da OS
// e o checklist têm que concordar, sem pedir endereço nem criar etapa de instalação.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres@localhost:5499/crm";
const MARK = "Orçamento pela tabela de retirada na empresa";
let db, company, user;
before(async () => {
  db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  ({ id: user, company_id: company } = (await db.query("select id, company_id from profiles order by created_at limit 1")).rows[0]);
});
after(async () => db?.end());

async function inTx(fn) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    await db.query("select set_config('app.pular_travas_aprovacao', 'off', true)");
    return await fn();
  } finally { await db.query("rollback"); }
}
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const typeName = async (id) => (await one("select name from sale_types where id=$1", [id])).name;
const typeOf = async (table, id) => typeName((await one(`select sale_type_id t from ${table} where id=$1`, [id])).t);

async function newQuote(notes) {
  const inst = (await one("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  const cli = (await one("insert into clients(company_id,name,phone,address) values($1,'Cliente Retirada',$2,'') returning id",
    [company, "4798" + Math.floor(1000000 + Math.random() * 8999999)])).id;
  await db.query("select set_test_flag('client',$1,true)", [cli]);
  const q = (await one("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal,notes) values($1,$2,$3,$4,600,$5) returning id",
    [company, "ORC-RT-" + Math.random().toString(36).slice(2, 8), cli, inst, notes])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha dobrada','m',1,600,'calha')", [company, q]);
  return q;
}
const terms = (q) => db.query(`update quotes set payment_method='pix', entry_percent=100, entry_due_date=current_date, installments_count=0,
  production_deadline=current_date+5, sent_at=now() where id=$1`, [q]);

test("orçamento pela tabela de retirada vira o tipo de retirada e aprova sem endereço nem instalação", () => inTx(async () => {
  const q = await newQuote(`${MARK}: valores sem instalação.`);
  assert.equal(await typeOf("quotes", q), "Calhas para retirada");
  await terms(q);   // sem installation_date e sem endereço: a aprovação não exige
  const sale = (await one("select approve_quote($1) id", [q])).id;
  const order = (await one("select id from orders where sale_id=$1", [sale])).id;
  assert.equal(await typeOf("orders", order), "Calhas para retirada");
  assert.equal(await typeOf("sales", sale), "Calhas para retirada");
  const titles = (await rows("select title from order_checklist_items where order_id=$1", [order])).map((r) => r.title);
  assert.ok(titles.includes("Produto retirado pelo cliente"));
  assert.ok(!titles.includes("Instalação agendada") && !titles.includes("Instalação realizada"), titles.join(", "));
  // A ficha da OS já nasce como retirada.
  await db.query("insert into factory_sheets(order_id,company_id) values($1,$2)", [order, company]);
  assert.equal((await one("select pickup from factory_sheets where order_id=$1", [order])).pickup, true);
  // A produção e o resumo do pedido falam de retirada, não de instalação.
  await db.query("set constraints all immediate");
  const op = (await one("select id from production_orders where order_id=$1", [order])).id;
  const entry = (await one("select id from financial_entries where sale_id=$1", [sale])).id;
  await db.query("select register_payment_with_adjustment($1, 600, current_date, 'pix')", [entry]);
  await db.query("update orders set op_stage='aguardando_liberacao_corte' where id=$1", [order]);
  await db.query("select order_release_cut($1)", [order]);
  await db.query("update production_orders set current_step=5, status='em_producao' where id=$1", [op]);
  const view = await one("select etapa, etapa_acao from v_order_overview where id=$1", [order]);
  assert.deepEqual([view.etapa, view.etapa_acao], ["Pronto para retirada", "Avisar o cliente para retirar"]);
  await db.query("select advance_production_step($1)", [op]);
  assert.equal((await one("select step_name s from production_step_logs where production_order_id=$1 and step_number=5", [op])).s, "Aviso de retirada");
  await db.query("update production_orders set current_step=6 where id=$1", [op]);
  assert.equal((await one("select etapa_acao a from v_order_overview where id=$1", [order])).a, "Registrar a retirada");
}));

test("tirar a nota de retirada antes de aprovar devolve o orçamento a Calhas instaladas", () => inTx(async () => {
  const q = await newQuote(`${MARK}: valores sem instalação.`);
  assert.equal(await typeOf("quotes", q), "Calhas para retirada");
  await db.query("update quotes set notes='Orçamento comum' where id=$1", [q]);
  assert.equal(await typeOf("quotes", q), "Calhas instaladas");
}));

test("orçamento comum continua pedindo instalação", () => inTx(async () => {
  const q = await newQuote("Sem retirada aqui.");
  assert.equal(await typeOf("quotes", q), "Calhas instaladas");
  await terms(q);
  await assert.rejects(db.query("select approve_quote($1)", [q]), /Faltam dados para aprovar/);
}));

test("ficha da OS marcada como retirada acerta pedido, venda e checklist; desmarcar devolve", () => inTx(async () => {
  const q = await newQuote("Orçamento comum.");
  await db.query(`update quotes set payment_method='pix', entry_percent=100, entry_due_date=current_date, installments_count=0,
    production_deadline=current_date+5, installation_date=current_date+9, sent_at=now() where id=$1`, [q]);
  await db.query("update clients set address='Rua A, 1' where id=(select client_id from quotes where id=$1)", [q]);
  const sale = (await one("select approve_quote($1) id", [q])).id;
  const order = (await one("select id from orders where sale_id=$1", [sale])).id;
  assert.equal(await typeOf("orders", order), "Calhas instaladas");
  await db.query("insert into factory_sheets(order_id,company_id,pickup) values($1,$2,false)", [order, company]);
  await db.query("update factory_sheets set pickup=true where order_id=$1", [order]);
  assert.equal(await typeOf("orders", order), "Calhas para retirada");
  assert.equal(await typeOf("sales", sale), "Calhas para retirada");
  let titles = (await rows("select title from order_checklist_items where order_id=$1", [order])).map((r) => r.title);
  assert.ok(titles.includes("Produto retirado pelo cliente") && !titles.includes("Instalação agendada"));
  await db.query("update factory_sheets set pickup=false where order_id=$1", [order]);
  assert.equal(await typeOf("orders", order), "Calhas instaladas");
  titles = (await rows("select title from order_checklist_items where order_id=$1", [order])).map((r) => r.title);
  assert.ok(titles.includes("Instalação agendada") && titles.includes("Instalação realizada") && !titles.includes("Produto retirado pelo cliente"));
}));
