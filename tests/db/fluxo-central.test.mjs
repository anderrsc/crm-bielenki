// CRM-024: teste permanente do fluxo central. Orçamento de teste → aprovação com travas → venda/pedido/OP/parcelas →
// entrada paga → corte → produção → instalação → financeiro quitado, tudo com dados de teste fora dos totais.
// Falha aqui bloqueia a publicação. Ainda não cobertos (dependem das CRM-009/010): reserva e baixa de estoque.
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
    await db.query("select set_config('app.pular_travas_aprovacao', 'off', true)"); // em produção a trava sempre vale
    return await fn();
  } finally { await db.query("rollback"); }
}
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const count = async (sql, params) => Number((await one(sql, params)).n);
const rejects = async (sql, params, re) => { await db.query("savepoint s"); await assert.rejects(db.query(sql, params), re); await db.query("rollback to savepoint s"); };
const iso = (v) => (v instanceof Date ? v.toLocaleDateString("sv-SE") : String(v).slice(0, 10));

test("fluxo central: do orçamento de teste ao financeiro quitado, sem sujar os totais", () => inTx(async () => {
  const before = {
    sales: await count("select count(*) n from sales"), orders: await count("select count(*) n from orders"),
    entries: await count("select count(*) n from financial_entries"), production: await count("select count(*) n from production_orders"),
  };

  // 1. Orçamento de teste com cliente válido.
  const st = (await one("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  const cli = (await one("insert into clients(company_id,name,phone,address) values($1,'Cliente Fluxo Central',$2,'Rua do Teste, 100') returning id",
    [company, "4798" + Math.floor(1000000 + Math.random() * 8999999)])).id;
  await db.query("select set_test_flag('client',$1,true)", [cli]);
  const q = (await one("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,1000) returning id",
    [company, "ORC-FC-" + Math.random().toString(36).slice(2, 8), cli, st])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha','m',1,1000,'calha')", [company, q]);

  // 2. Regra: não aprova sem pagamento, prazo e instalação.
  await rejects("select approve_quote($1)", [q], /Faltam dados para aprovar/);
  assert.equal(await count("select count(*) n from sales where id=(select sale_id from quotes where id=$1)", [q]), 0);

  // 3. Combinado: Pix, 30% de entrada amanhã, saldo em 2 parcelas mensais a partir de +30 dias.
  await db.query(`update quotes set payment_method='pix', entry_percent=30, entry_due_date=current_date+1, installments_count=2,
    first_due_date=current_date+30, production_deadline=current_date+15, installation_date=current_date+20, sent_at=now() where id=$1`, [q]);
  const sale = (await one("select approve_quote($1) id", [q])).id;
  const order = (await one("select id from orders where sale_id=$1", [sale])).id;
  await db.query("set constraints all immediate"); // a OP nasce numa verificação adiada para o commit; aqui a transação é desfeita

  // 4. Venda, pedido, OP e parcelas nasceram como combinado, sem vencimento inventado.
  assert.ok(await count("select count(*) n from production_orders where order_id=$1", [order]) >= 1, "OP criada");
  const parcels = (await db.query(`select i.amount::numeric a, i.due_date, i.is_entry from financial_installments i join financial_entries f on f.id=i.financial_entry_id
    where f.sale_id=$1 order by i.due_date, i.is_entry desc`, [sale])).rows;
  assert.equal(parcels.length, 3);
  assert.deepEqual(parcels.map((p) => Number(p.a)), [300, 350, 350]);
  assert.equal(parcels[0].is_entry, true);
  assert.equal(iso(parcels[0].due_date), iso((await one("select current_date+1 d")).d));
  assert.equal(iso(parcels[1].due_date), iso((await one("select current_date+30 d")).d));
  assert.equal(iso(parcels[2].due_date), iso((await one("select (current_date+30 + interval '1 month')::date d")).d));

  // 5. Regra: sem a entrada recebida, o corte não é liberado.
  await db.query("update orders set op_stage='aguardando_liberacao_corte' where id=$1", [order]);
  await rejects("select order_release_cut($1)", [order], /Entrada de R\$ 300,00 ainda não foi recebida/);
  assert.equal((await one("select op_stage s from orders where id=$1", [order])).s, "aguardando_liberacao_corte");

  // 6. Entrada recebida no financeiro libera o corte e a produção começa.
  const entry = (await one("select id from financial_entries where sale_id=$1", [sale])).id;
  await db.query("select register_payment_with_adjustment($1, 300, current_date, 'pix')", [entry]);
  await db.query("select order_release_cut($1)", [order]);
  assert.equal((await one("select order_stage($1) s", [order])).s, "em_producao");

  // 7. Produção avança por todas as etapas, uma única vez cada, e fecha.
  const po = (await one("select id from production_orders where order_id=$1 and status<>'cancelado' limit 1", [order])).id;
  for (let i = 0; i < 10; i++) {
    if ((await one("select status s from production_orders where id=$1", [po])).s === "finalizado") break;
    await db.query("select advance_production_step($1)", [po]);
  }
  assert.equal((await one("select status s from production_orders where id=$1", [po])).s, "finalizado");
  await rejects("select advance_production_step($1)", [po], /finalizado/); // não repete a etapa final
  assert.equal((await one("select order_stage($1) s", [order])).s, "pronto");

  // 8. Instalação agendada e concluída pelo checklist atualiza o pedido.
  const inst = (await one("insert into installations(company_id,order_id,status,scheduled_at) values($1,$2,'agendada',now()) returning id", [company, order])).id;
  // O agendamento pelo QR também grava a situação no pedido (é o que o estágio lê).
  await db.query("update orders set installation_status='agendada' where id=$1", [order]);
  assert.equal((await one("select order_stage($1) s", [order])).s, "em_instalacao");
  await db.query("update installation_checklists set completed=true where installation_id=$1", [inst]);
  assert.equal((await one("select installation_status s from orders where id=$1", [order])).s, "concluida");

  // 9. Financeiro: o saldo recebido quita a conta; pedido com pagamento não cancela.
  await rejects("select order_cancel($1, 'tentativa de cancelar após pagamento')", [order], /pagamento recebido/);
  await db.query("select register_payment_with_adjustment($1, 700, current_date, 'pix')", [entry]);
  assert.equal((await one("select status s from financial_entries where id=$1", [entry])).s, "pago");

  // 10. Tudo isso era teste: os totais que o usuário vê não mudaram.
  await db.query("set local role authenticated");
  assert.equal(await count("select count(*) n from sales"), before.sales);
  assert.equal(await count("select count(*) n from orders"), before.orders);
  assert.equal(await count("select count(*) n from financial_entries"), before.entries);
  assert.equal(await count("select count(*) n from production_orders"), before.production);
}));

test("venda para retirar segue o mesmo fluxo sem endereço nem instalação", () => inTx(async () => {
  const st = (await one("select id from sale_types where company_id=$1 and name='Venda de calhas dobradas na hora'", [company])).id;
  const cli = (await one("insert into clients(company_id,name,phone,address) values($1,'Cliente Retirada',$2,'') returning id",
    [company, "4798" + Math.floor(1000000 + Math.random() * 8999999)])).id;
  await db.query("select set_test_flag('client',$1,true)", [cli]);
  const q = (await one("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,400) returning id",
    [company, "ORC-RT-" + Math.random().toString(36).slice(2, 8), cli, st])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha dobrada','m',1,400,'calha')", [company, q]);
  await db.query(`update quotes set payment_method='dinheiro', entry_percent=100, entry_due_date=current_date, installments_count=0,
    production_deadline=current_date+1, sent_at=now() where id=$1`, [q]);
  const sale = (await one("select approve_quote($1) id", [q])).id;
  assert.ok(sale);
  assert.equal(await count("select count(*) n from financial_installments i join financial_entries f on f.id=i.financial_entry_id where f.sale_id=$1", [sale]), 1);
}));

test("segunda aprovação do mesmo orçamento não duplica venda, pedido nem parcelas", () => inTx(async () => {
  const st = (await one("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  const cli = (await one("insert into clients(company_id,name,phone,address) values($1,'Cliente Dois Cliques',$2,'Rua B, 2') returning id",
    [company, "4798" + Math.floor(1000000 + Math.random() * 8999999)])).id;
  await db.query("select set_test_flag('client',$1,true)", [cli]);
  const q = (await one("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,500) returning id",
    [company, "ORC-DC-" + Math.random().toString(36).slice(2, 8), cli, st])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha','m',1,500,'calha')", [company, q]);
  await db.query(`update quotes set payment_method='pix', entry_percent=50, entry_due_date=current_date+1, installments_count=1,
    first_due_date=current_date+30, production_deadline=current_date+10, installation_date=current_date+15, sent_at=now() where id=$1`, [q]);
  const s1 = (await one("select approve_quote($1) id", [q])).id;
  const s2 = (await one("select approve_quote($1) id", [q])).id;
  assert.equal(s1, s2);
  assert.equal(await count("select count(*) n from orders where sale_id=$1", [s1]), 1);
  assert.equal(await count("select count(*) n from financial_installments i join financial_entries f on f.id=i.financial_entry_id where f.sale_id=$1", [s1]), 2);
}));
