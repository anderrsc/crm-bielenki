// CRM-013: limpeza do cadastro de estoque. Roda o texto da migration (sem begin/commit) sobre dados sujos,
// confere o resultado e confere que rodar de novo não muda nada.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres@localhost:5499/crm";
const MIGRATION = readFileSync(new URL("../../supabase/migrations/20261213170000_limpeza_cadastro_estoque.sql", import.meta.url), "utf8")
  .replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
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
    return await fn();
  } finally { await db.query("rollback"); }
}
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

async function category(name) {
  const found = await one("select id from material_categories where company_id=$1 and name=$2", [company, name]);
  return found?.id ?? (await one("insert into material_categories(company_id,name) values($1,$2) returning id", [company, name])).id;
}
async function material(name, cat, { sku = null, unit = "un" } = {}) {
  return (await one("insert into materials(company_id,category_id,sku,name,unit) values($1,$2,$3,$4,$5) returning id", [company, await category(cat), sku, name, unit])).id;
}
async function location() {
  return (await one("select id from stock_locations where company_id=$1 limit 1", [company]))?.id
    ?? (await one("insert into stock_locations(company_id,name) values($1,'Depósito teste') returning id", [company])).id;
}
const enter = async (mat, qty) => db.query("insert into stock_movements(company_id,material_id,location_id,movement_type,quantity) values($1,$2,$3,'entrada',$4)", [company, mat, await location(), qty]);
const byName = (name) => one("select * from materials where company_id=$1 and name=$2", [company, name]);

async function sujeira() {
  const velha = await material("167 - ARRUELA TESTE LIMPEZA C/500", "Acessório");
  const nova = await material("ARRUELA TESTE LIMPEZA C/500", "Componentes para calhas", { sku: "167-TESTE" });
  await enter(velha, 5); await enter(nova, 7);
  await material("ASU-001-TESTE - TRILHO TESTE LIMPEZA", "Perfil");
  await material("BOB NAT 250X0,5 LIGA TESTE", "Alumínio bobina");
  await material("Bobina de Alumínio 0.7mm C/800mm TESTE", "Alumínio bobina");
  await material("Calha 300*0,5 TESTE", "Alumínio bobina");
  await material("Rufo Teste Catalogo", "Rufos", { unit: "m" });
  const comMov = await material("Rufo Teste Com Movimento", "Rufos", { unit: "m" });
  await enter(comMov, 3);
  await material("Mao de Obra Teste", "Mao de Obra", { unit: "serv" });
  return { velha, nova };
}

test("a limpeza junta duplicados, tira o código do nome, põe bobina em kg e tira catálogo do estoque", () => inTx(async () => {
  await sujeira();
  await db.query(MIGRATION);

  // Duplicado: fica o que tem código, com as duas movimentações.
  const arruelas = await all("select * from materials where company_id=$1 and name like '%ARRUELA TESTE LIMPEZA%'", [company]);
  assert.equal(arruelas.length, 1);
  assert.equal(arruelas[0].name, "ARRUELA TESTE LIMPEZA C/500");
  assert.equal(arruelas[0].sku, "167-TESTE");
  assert.equal((await one("select count(*)::int n from stock_movements where material_id=$1", [arruelas[0].id])).n, 2);
  const saldo = await one("select sum(balance)::numeric s from v_stock_balance where id=$1", [arruelas[0].id]);
  assert.equal(Number(saldo.s), 12);

  // Código vai para o campo próprio; perfil em barra.
  const trilho = await byName("TRILHO TESTE LIMPEZA");
  assert.equal(trilho.sku, "ASU-001-TESTE");
  assert.equal(trilho.unit, "barra");

  // Bobina em kg, com peso por metro quando a medida está no nome.
  const b1 = await byName("BOB NAT 250X0,5 LIGA TESTE");
  assert.equal(b1.unit, "kg");
  assert.equal(Number(b1.kg_por_metro), 0.3375);
  const b2 = await byName("Bobina de Alumínio 0.7mm C/800mm TESTE");
  assert.equal(Number(b2.kg_por_metro), 1.512);
  const b3 = await byName("Calha 300*0,5 TESTE");
  assert.equal(b3.unit, "kg");
  assert.equal(b3.kg_por_metro, null);       // medida desconhecida: não se inventa

  // Catálogo e serviço saem do estoque; o que já teve movimentação fica.
  assert.equal((await byName("Rufo Teste Catalogo")).controla_estoque, false);
  assert.equal((await byName("Mao de Obra Teste")).controla_estoque, false);
  assert.equal((await byName("Rufo Teste Com Movimento")).controla_estoque, true);
  assert.equal((await one("select count(*)::int n from v_stock_balance where name='Rufo Teste Catalogo'")).n, 0);
  assert.ok((await one("select count(*)::int n from v_stock_balance where name='Rufo Teste Com Movimento'")).n >= 1);
}));

test("rodar a limpeza de novo não muda nada", () => inTx(async () => {
  await sujeira();
  await db.query(MIGRATION);
  const antes = await all("select id,name,sku,unit,kg_por_metro,controla_estoque,category_id from materials where company_id=$1 order by id", [company]);
  await db.query(MIGRATION);
  const depois = await all("select id,name,sku,unit,kg_por_metro,controla_estoque,category_id from materials where company_id=$1 order by id", [company]);
  assert.deepEqual(depois, antes);
}));

test("juntar materiais de empresas diferentes é recusado", () => inTx(async () => {
  const a = await material("MATERIAL TESTE A", "Outro");
  const outra = (await one("insert into companies(name) values('Outra empresa teste') returning id")).id;
  const b = (await one("insert into materials(company_id,name,unit) values($1,'MATERIAL TESTE B','un') returning id", [outra])).id;
  await db.query("savepoint s");
  await assert.rejects(() => db.query("select crm_private.merge_materials($1,$2)", [a, b]), /empresas diferentes/);
  await db.query("rollback to savepoint s");
}));

test("compra importada acha o material pelo código ou pelo nome sem o código e não cria categoria", () => inTx(async () => {
  await sujeira();
  await db.query(MIGRATION);
  const supplier = (await one("select id from suppliers where company_id=$1 limit 1", [company]))?.id
    ?? (await one("insert into suppliers(company_id,name) values($1,'Fornecedor teste') returning id", [company])).id;
  const categoriasAntes = (await one("select count(*)::int n from material_categories where company_id=$1", [company])).n;
  const po = (await one("select create_manual_purchase_unchecked($1::jsonb) id", [JSON.stringify({
    supplier_id: supplier, payment_method: "pix",
    items: [
      { description: "ASU-001-TESTE - TRILHO TESTE LIMPEZA", category: "Perfil", unit: "un", quantity: 2, unit_price: 10, code: "ASU-001-TESTE" },
      { description: "ZZ-9 - ITEM NOVO TESTE", category: "Categoria Que Nao Existe", unit: "un", quantity: 1, unit_price: 5 },
    ],
  })])).id;
  const itens = await all("select m.name, m.sku, mc.name categoria from purchase_order_items i join materials m on m.id=i.material_id left join material_categories mc on mc.id=m.category_id where i.purchase_order_id=$1 order by m.name", [po]);
  assert.deepEqual(itens.map((i) => [i.name, i.sku, i.categoria]), [
    ["ITEM NOVO TESTE", "ZZ-9", "Outro"],
    ["TRILHO TESTE LIMPEZA", "ASU-001-TESTE", "Perfil"],
  ]);
  assert.equal((await all("select 1 from materials where company_id=$1 and name like '%TRILHO TESTE LIMPEZA%'", [company])).length, 1);
  const categoriasDepois = (await one("select count(*)::int n from material_categories where company_id=$1", [company])).n;
  assert.ok(categoriasDepois <= categoriasAntes + 1);   // no máximo "Outro", se ainda não existia
}));
