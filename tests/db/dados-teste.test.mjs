// CRM-001 + fluxo central (parte 1 do CRM-024): teste fica fora do que o usuário vê e herda a marca ao aprovar.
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
  try { await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]); return await fn(); }
  finally { await db.query("rollback"); }
}
const count = async (sql) => Number((await db.query(sql)).rows[0].n);

async function quoteFor(name, total) {
  const st = (await db.query("select id from sale_types where company_id=$1 limit 1", [company])).rows[0].id;
  const cli = (await db.query("insert into clients(company_id,name,phone) values($1,$2,$3) returning id", [company, name, "4798" + Math.floor(1000000 + Math.random() * 8999999)])).rows[0].id;
  const q = (await db.query("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,$5) returning id", [company, "ORC-X-" + Math.random().toString(36).slice(2, 8), cli, st, total])).rows[0].id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price,item_type) values($1,$2,'Calha','m',1,$3,'calha')", [company, q, total]);
  return { cli, q };
}

test("orçamento de teste aprovado: venda, pedido e conta nascem de teste e somem para o usuário", () => inTx(async () => {
  const antes = await count("select count(*) n from sales");
  const { cli, q } = await quoteFor("Cliente Teste Automatizado", 180);
  await db.query("select set_test_flag('client',$1,true)", [cli]);
  await db.query("select approve_quote($1)", [q]);
  assert.equal(await count("select count(*) n from sales where is_test"), 1);
  assert.equal(await count("select count(*) n from orders where is_test"), 1);
  assert.equal(await count("select count(*) n from financial_entries where is_test"), 1);
  await db.query("set local role authenticated");
  assert.equal(await count("select count(*) n from sales"), antes, "totais iguais aos de antes do teste");
  assert.equal(await count("select count(*) n from financial_entries where total_amount = 180 and is_test"), 0);
  await db.query("select set_show_tests(true)");
  assert.equal(await count("select count(*) n from sales"), antes + 1);
}));

test("aprovar duas vezes não duplica venda nem conta (idempotência)", () => inTx(async () => {
  const { q } = await quoteFor("Cliente Real Dois Cliques", 100);
  await db.query("select approve_quote($1)", [q]);
  await db.query("select approve_quote($1)", [q]);
  assert.equal(await count(`select count(*) n from sales s join quotes z on z.sale_id=s.id where z.id='${q}'`), 1);
  assert.equal(await count(`select count(*) n from financial_entries f join quotes z on z.sale_id=f.sale_id where z.id='${q}'`), 1);
}));
