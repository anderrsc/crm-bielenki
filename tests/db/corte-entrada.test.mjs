// CRM-005 + CRM-024 (parte 1): corte só com entrada paga; exceção só do gerente, com justificativa registrada.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres@localhost:5499/crm";
let db, company, admin;
before(async () => {
  db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  ({ id: admin, company_id: company } = (await db.query("select id, company_id from profiles order by created_at limit 1")).rows[0]);
});
after(async () => db?.end());

async function inTx(fn) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [admin]);
    await db.query("select set_config('app.pular_travas_aprovacao', 'off', true)");
    return await fn();
  } finally { await db.query("rollback"); }
}
const rejects = async (sql, params, re) => { await db.query("savepoint s"); await assert.rejects(db.query(sql, params), re); await db.query("rollback to savepoint s"); };
async function approvedOrder({ entryPercent = 50 } = {}) {
  const st = (await db.query("select id from sale_types where company_id=$1 limit 1", [company])).rows[0].id;
  const cli = (await db.query("insert into clients(company_id,name,phone,address) values($1,$2,$3,'Rua A, 1') returning id", [company, "Cliente Corte " + Math.random(), "4798" + Math.floor(1000000 + Math.random() * 8999999)])).rows[0].id;
  const q = (await db.query("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,1000) returning id", [company, "ORC-C-" + Math.random().toString(36).slice(2, 8), cli, st])).rows[0].id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha','m',1,1000,'calha')", [company, q]);
  await db.query(`update quotes set payment_method='pix', entry_percent=$2, entry_due_date=current_date+1, installments_count=2, first_due_date=current_date+30,
    production_deadline=current_date+15, installation_date=current_date+20, sent_at=now() where id=$1`, [q, entryPercent]);
  const sale = (await db.query("select approve_quote($1) id", [q])).rows[0].id;
  const order = (await db.query("select id from orders where sale_id=$1", [sale])).rows[0].id;
  await db.query("update orders set op_stage='aguardando_liberacao_corte' where id=$1", [order]);
  return { order, sale };
}
const status = async (order) => (await db.query("select order_entry_status($1) s", [order])).rows[0].s;
const stage = async (order) => (await db.query("select op_stage from orders where id=$1", [order])).rows[0].op_stage;

test("entrada em aberto bloqueia o corte e explica o valor", () => inTx(async () => {
  const { order } = await approvedOrder();
  const s = await status(order);
  assert.equal(s.blocked, true); assert.equal(Number(s.open), 500);
  await rejects("select order_release_cut($1)", [order], /Entrada de R\$ 500,00 ainda não foi recebida/);
  assert.equal(await stage(order), "aguardando_liberacao_corte");
}));

test("entrada baixada no financeiro libera o corte sem marcação manual", () => inTx(async () => {
  const { order, sale } = await approvedOrder();
  const entry = (await db.query("select id from financial_entries where sale_id=$1", [sale])).rows[0].id;
  await db.query("select register_payment_with_adjustment($1, 500, current_date, 'pix')", [entry]);
  assert.equal((await status(order)).blocked, false);
  await db.query("select order_release_cut($1)", [order]);
  assert.equal(await stage(order), "liberado_corte");
}));

test("exceção com justificativa (gerente/administrador) libera e fica registrada com o autor", () => inTx(async () => {
  const { order } = await approvedOrder();
  await db.query("select order_release_cut($1, null, null, null, 'Cliente antigo, paga na entrega')", [order]);
  assert.equal(await stage(order), "liberado_corte");
  const s = await status(order);
  assert.equal(s.override_reason, "Cliente antigo, paga na entrega");
  assert.ok(s.override_by);
  assert.equal((await db.query("select count(*)::int n from audit_logs where record_id=$1 and action='CORTE_SEM_ENTRADA'", [order])).rows[0].n, 1);
}));

test("quem não é gerente não consegue usar a exceção", () => inTx(async () => {
  const { order } = await approvedOrder();
  const vend = "00000000-0000-4000-8000-0000000c0001";
  await db.query("insert into auth.users(id,email) values($1,'vend-corte@test.invalid') on conflict do nothing", [vend]);
  await db.query("insert into profiles(id,company_id,full_name,status) values($1,$2,'Vendedor Corte','ativo') on conflict (id) do update set company_id=excluded.company_id, status='ativo'", [vend, company]);
  await db.query("delete from user_roles where profile_id=$1", [vend]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'vendedor')", [company, vend]);
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [vend]);
  await rejects("select order_release_cut($1, null, null, null, 'quero cortar')", [order], /gerente|permiss/i);
  assert.equal(await stage(order), "aguardando_liberacao_corte");
}));

test("pedido sem entrada combinada (já em andamento) entra normalmente", () => inTx(async () => {
  const { order } = await approvedOrder({ entryPercent: 0 });
  assert.equal((await status(order)).blocked, false);
  await db.query("select order_release_cut($1)", [order]);
  assert.equal(await stage(order), "liberado_corte");
}));
