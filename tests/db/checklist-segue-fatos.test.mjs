// Checklist de calhas segue a produção: etapa da produção ou da instalação não se marca à mão antes da hora
// (caso real: pedido aparecia pronto e a produção seguia na dobra).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres@localhost:5499/crm";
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

// Pedido de calhas instaladas já com entrada paga, corte liberado e produção criada (etapa 2).
async function pedidoEmProducao() {
  const inst = (await one("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  const cli = (await one("insert into clients(company_id,name,phone,address) values($1,'Cliente Checklist',$2,'Rua A, 1') returning id",
    [company, "4798" + Math.floor(1000000 + Math.random() * 8999999)])).id;
  await db.query("select set_test_flag('client',$1,true)", [cli]);
  const q = (await one("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,600) returning id",
    [company, "ORC-CK-" + Math.random().toString(36).slice(2, 8), cli, inst])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha dobrada','m',1,600,'calha')", [company, q]);
  await db.query(`update quotes set payment_method='pix', entry_percent=100, entry_due_date=current_date, installments_count=0,
    production_deadline=current_date+5, installation_date=current_date+9, sent_at=now() where id=$1`, [q]);
  const sale = (await one("select approve_quote($1) id", [q])).id;
  const order = (await one("select id from orders where sale_id=$1", [sale])).id;
  await db.query("set constraints all immediate");
  const op = (await one("select id from production_orders where order_id=$1", [order])).id;
  const entry = (await one("select id from financial_entries where sale_id=$1", [sale])).id;
  await db.query("select register_payment_with_adjustment($1, 600, current_date, 'pix')", [entry]);
  await db.query("update orders set op_stage='aguardando_liberacao_corte' where id=$1", [order]);
  await db.query("select order_release_cut($1)", [order]);
  return { order, op };
}
const status = async (order, title) => (await one("select status from order_checklist_items where order_id=$1 and title=$2", [order, title])).status;
const mark = (order, title) => db.query("update order_checklist_items set status='concluido', completed_by=$3, completed_at=now() where order_id=$1 and title=$2", [order, title, user]);
async function rejects(fn, pattern) {
  await db.query("savepoint s");
  await assert.rejects(fn, pattern);
  await db.query("rollback to savepoint s");
}

test("etapas da produção e da instalação não se marcam à mão antes da hora", () => inTx(async () => {
  const { order, op } = await pedidoEmProducao();
  assert.equal(await status(order, "Medidas conferidas"), "concluido");           // veio da liberação do corte
  await rejects(() => mark(order, "Chapa separada"), /acompanha a Produção/);
  await rejects(() => mark(order, "Calhas dobradas"), /acompanha a Produção/);
  await rejects(() => mark(order, "Instalação agendada"), /acompanha a Produção/);
  await rejects(() => mark(order, "Instalação realizada"), /acompanha a Produção/);
  await rejects(() => mark(order, "Pós-venda realizado"), /depois da instalação/);
  await rejects(() => mark(order, "Pedido finalizado"), /Conclua as outras etapas/);
  // A produção avança e o checklist acompanha sozinho.
  await db.query("update production_orders set current_step=3, status='em_producao' where id=$1", [op]);
  assert.equal(await status(order, "Chapa separada"), "concluido");
  assert.equal(await status(order, "Calhas dobradas"), "pendente");
  await rejects(() => mark(order, "Calhas dobradas"), /acompanha a Produção/);
  await db.query("update production_orders set current_step=4 where id=$1", [op]);
  assert.equal(await status(order, "Calhas dobradas"), "concluido");
  // Instalação concluída: o sistema marca instalação; o pós-venda e o fechamento passam a poder ser marcados por uma pessoa.
  await db.query("update orders set installation_status='concluida' where id=$1", [order]);
  assert.equal(await status(order, "Instalação realizada"), "concluido");
  await mark(order, "Pós-venda realizado");
  await mark(order, "Pedido finalizado");
  assert.equal(await status(order, "Pedido finalizado"), "concluido");
}));

test("reconciliação reabre só o que foi marcado à mão sem a produção ter chegado lá", () => inTx(async () => {
  const { order, op } = await pedidoEmProducao();
  await db.query("update production_orders set current_step=3, status='em_producao' where id=$1", [op]);
  await db.query("alter table order_checklist_items disable trigger order_checklist_items_guard");
  for (const t of ["Chapa separada", "Calhas dobradas", "Instalação realizada", "Pós-venda realizado", "Pedido finalizado"]) await mark(order, t);
  await db.query("alter table order_checklist_items enable trigger order_checklist_items_guard");
  const n = (await one("select crm_private.checklist_reconcile($1) n", [order])).n;
  assert.equal(n, 4);
  assert.equal(await status(order, "Chapa separada"), "concluido");          // a produção já está na etapa 3
  for (const t of ["Calhas dobradas", "Instalação realizada", "Pós-venda realizado", "Pedido finalizado"]) assert.equal(await status(order, t), "pendente", t);
  assert.equal(await status(order, "Medidas conferidas"), "concluido");
  assert.equal((await one("select crm_private.checklist_reconcile($1) n", [order])).n, 0);   // rodar de novo não muda nada
}));
