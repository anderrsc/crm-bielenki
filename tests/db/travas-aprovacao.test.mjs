// CRM-006 / CRM-024 (parte 1): travas de aprovação do orçamento e conta a receber como combinado.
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
const phone = () => "4798" + Math.floor(1000000 + Math.random() * 8999999);
async function quote({ phoneValue = phone(), address = "Rua das Flores, 10", total = 1000, terms = true, test = false, saleType = null } = {}) {
  const st = (await db.query(saleType ? "select id from sale_types where company_id=$1 and name=$2" : "select id from sale_types where company_id=$1 limit 1", saleType ? [company, saleType] : [company])).rows[0].id;
  const cli = (await db.query("insert into clients(company_id,name,phone,address,is_test) values($1,$2,$3,$4,$5) returning id", [company, "Cliente Trava " + Math.random(), phoneValue, address, test])).rows[0].id;
  const q = (await db.query("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,$5) returning id", [company, "ORC-T-" + Math.random().toString(36).slice(2, 8), cli, st, total])).rows[0].id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha','m',1,$3,'calha')", [company, q, total]);
  if (terms) await db.query(`update quotes set payment_method='pix', entry_percent=50, entry_due_date=current_date+1, installments_count=2, first_due_date=current_date+30,
    production_deadline=current_date+15, installation_date=current_date+20, sent_at=now() where id=$1`, [q]);
  return q;
}
const issues = async (q) => (await db.query("select quote_approval_issues($1) i", [q])).rows[0].i.map((x) => x.campo);
// Erro dentro da transação do teste: savepoint para a transação continuar de pé.
const rejects = async (sql, params, re) => { await db.query("savepoint s"); await assert.rejects(db.query(sql, params), re); await db.query("rollback to savepoint s"); };

test("orçamento sem telefone não aprova e aponta a pendência", () => inTx(async () => {
  const q = await quote({ phoneValue: "123" });
  assert.deepEqual(await issues(q), ["telefone"]);
  await rejects("select approve_quote($1)", [q], /telefone válido/);
  assert.equal((await db.query("select count(*)::int n from sales where id=(select sale_id from quotes where id=$1)", [q])).rows[0].n, 0);
}));

test("orçamento sem pagamento, prazo e data de instalação lista tudo que falta", () => inTx(async () => {
  const q = await quote({ terms: false });
  assert.deepEqual(await issues(q), ["payment_method", "entry_percent", "installments_count", "first_due_date", "production_deadline", "installation_date"]);
}));

test("completo com 50% de entrada e 2 parcelas: 3 lançamentos nos valores e datas combinados", () => inTx(async () => {
  const q = await quote({ total: 1000 });
  const sale = (await db.query("select approve_quote($1) id", [q])).rows[0].id;
  const rows = (await db.query(`select i.installment_number n, i.amount::float a, (i.due_date - current_date) d from financial_installments i
    join financial_entries f on f.id=i.financial_entry_id where f.sale_id=$1 order by 1`, [sale])).rows;
  assert.deepEqual(rows.map((r) => [r.n, r.a]), [[1, 500], [2, 250], [3, 250]]);
  assert.equal(rows[0].d, 1);
  assert.equal(rows[1].d, 30);
  assert.ok(rows[2].d >= 58 && rows[2].d <= 62, "última parcela um mês depois da anterior");
}));

test("rascunho não enviado só aprova com a confirmação de aprovação fora do sistema, registrada", () => inTx(async () => {
  const q = await quote();
  await db.query("update quotes set sent_at=null where id=$1", [q]);
  await rejects("select approve_quote($1)", [q], /ainda não foi enviado/);
  await db.query("select approve_quote($1, null, true)", [q]);
  assert.equal((await db.query("select count(*)::int n from audit_logs where record_id=$1 and action='APROVACAO_FORA_DO_SISTEMA'", [q])).rows[0].n, 1);
}));

test("aprovar duas vezes mantém uma venda e um conjunto de parcelas", () => inTx(async () => {
  const q = await quote();
  const a = (await db.query("select approve_quote($1) id", [q])).rows[0].id;
  const b = (await db.query("select approve_quote($1) id", [q])).rows[0].id;
  assert.equal(a, b);
  assert.equal((await db.query("select count(*)::int n from financial_installments i join financial_entries f on f.id=i.financial_entry_id where f.sale_id=$1", [a])).rows[0].n, 3);
}));

test("venda para retirar na empresa não exige endereço da obra nem data de instalação", () => inTx(async () => {
  const q = await quote({ saleType: "Venda de calhas dobradas na hora", address: "", terms: false });
  assert.deepEqual(await issues(q), ["payment_method", "entry_percent", "installments_count", "first_due_date", "production_deadline"]);
  await db.query(`update quotes set payment_method='pix', entry_percent=100, entry_due_date=current_date, installments_count=0,
    production_deadline=current_date+1, sent_at=now() where id=$1`, [q]);
  assert.deepEqual(await issues(q), []);
  assert.ok((await db.query("select approve_quote($1) id", [q])).rows[0].id);
}));

test("venda instalada continua exigindo endereço e data de instalação", () => inTx(async () => {
  const q = await quote({ saleType: "Calhas instaladas", address: "", terms: false });
  const campos = await issues(q);
  assert.ok(campos.includes("endereco")); assert.ok(campos.includes("installation_date"));
}));
