// CRM-003/004 (passo 1): estágio calculado do pedido e cancelamento com motivo, permissão por estágio e trava de pagamento.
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
const stageOf = async (order) => (await db.query("select order_stage($1) s", [order])).rows[0].s;
async function asRole(role, id) {
  await db.query("insert into auth.users(id,email) values($1,$2) on conflict do nothing", [id, `${role}-${id.slice(-4)}@test.invalid`]);
  await db.query("insert into profiles(id,company_id,full_name,status) values($1,$2,$3,'ativo') on conflict (id) do update set company_id=excluded.company_id, status='ativo'", [id, company, "Teste " + role]);
  await db.query("delete from user_roles where profile_id=$1", [id]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,$3)", [company, id, role]);
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
}

test("o estágio sai das colunas existentes: aprovado = novo/aguardando, corte liberado = em produção", () => inTx(async () => {
  const { order } = await approvedOrder({ entryPercent: 0 });
  assert.ok(["novo", "aguardando_material", "liberado_producao"].includes(await stageOf(order)));
  await db.query("select order_release_cut($1)", [order]);
  assert.equal(await stageOf(order), "em_producao");
}));

test("cancelar exige motivo e grava autor e motivo no histórico", () => inTx(async () => {
  const { order, sale } = await approvedOrder({ entryPercent: 0 });
  await db.query("update orders set op_stage=null where id=$1", [order]);
  await rejects("select order_cancel($1, '  ')", [order], /motivo/i);
  await db.query("select order_cancel($1, 'Cliente desistiu da obra')", [order]);
  assert.equal(await stageOf(order), "cancelado");
  assert.equal((await db.query("select operational_status s from sales where id=$1", [sale])).rows[0].s, "cancelado");
  assert.equal((await db.query("select count(*)::int n from financial_entries where sale_id=$1 and status<>'cancelado'", [sale])).rows[0].n, 0);
  const log = (await db.query("select profile_id, new_data from audit_logs where record_id=$1 and action='PEDIDO_CANCELADO'", [order])).rows;
  assert.equal(log.length, 1); assert.equal(log[0].new_data.motivo, "Cliente desistiu da obra"); assert.equal(log[0].profile_id, admin);
  await db.query("select order_cancel($1, 'Cliente desistiu da obra')", [order]); // clique repetido não duplica
  assert.equal((await db.query("select count(*)::int n from audit_logs where record_id=$1 and action='PEDIDO_CANCELADO'", [order])).rows[0].n, 1);
}));

test("depois que a produção começa, vendedor não cancela; gerente cancela", () => inTx(async () => {
  const { order } = await approvedOrder({ entryPercent: 0 });
  await db.query("select order_release_cut($1)", [order]);
  await asRole("vendedor", "00000000-0000-4000-8000-0000000c0011");
  await rejects("select order_cancel($1, 'mudou de ideia')", [order], /gerente|permiss/i);
  assert.equal(await stageOf(order), "em_producao");
  await asRole("gerente", "00000000-0000-4000-8000-0000000c0012");
  await db.query("select order_cancel($1, 'mudou de ideia')", [order]);
  assert.equal(await stageOf(order), "cancelado");
}));

test("pedido com pagamento recebido não cancela até estornar", () => inTx(async () => {
  const { order, sale } = await approvedOrder();
  const entry = (await db.query("select id from financial_entries where sale_id=$1", [sale])).rows[0].id;
  await db.query("select register_payment_with_adjustment($1, 500, current_date, 'pix')", [entry]);
  await db.query("update orders set op_stage=null where id=$1", [order]);
  await rejects("select order_cancel($1, 'desistência do cliente')", [order], /pagamento recebido/i);
  assert.notEqual(await stageOf(order), "cancelado");
}));

test("pedido finalizado não cancela", () => inTx(async () => {
  const { order } = await approvedOrder({ entryPercent: 0 });
  await db.query("update orders set operational_status='finalizado' where id=$1", [order]);
  await rejects("select order_cancel($1, 'tentando cancelar')", [order], /finalizado/i);
}));
