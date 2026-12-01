import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { createTestDatabase } from "./helpers/database";

let db: PGlite, company: string, client: string, supplier: string;
const user = "00000000-0000-4000-8000-000000000171";
const migration = "../supabase/migrations/20261130170000_financeiro_categorias.sql";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
async function tx(fn: () => Promise<void>) { await db.exec("begin"); try { await fn(); } finally { await db.exec("rollback"); } }
/** Os gatilhos são adiados para o fim da transação; aqui forçamos antes de conferir. */
const settle = () => db.exec("set constraints all immediate");
const categoryOf = async (where: string, args: unknown[]) =>
  (await row(`select c.name from financial_entries e left join financial_categories c on c.id=e.category_id where ${where}`, args))?.name ?? null;
const categoryId = async (name: string) => (await row("select id from financial_categories where company_id=$1 and name=$2", [company, name])).id as string;
const sale = async (type: string, number: string) => {
  const t = (await row("select id from sale_types where company_id=$1 and name=$2", [company, type])).id;
  return (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, number, client, t])).id as string;
};
const entry = async (type: "pagar" | "receber", extra: Record<string, unknown> = {}) => {
  const values = { company_id: company, entry_type: type, origin: "manual", description: "x", total_amount: 100, due_date: "2026-11-10", ...extra };
  const keys = Object.keys(values);
  return (await row(`insert into financial_entries(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`, Object.values(values))).id as string;
};

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'categorias@test.invalid')", [user]);
  company = (await row("select bootstrap_company('Categorias',null,$1) id", [user])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await row("select seed_financial_classifications()");
  // A migration liga os tipos de venda às categorias já cadastradas; pode ser rodada de novo.
  await db.exec(await readFile(new URL(migration, import.meta.url), "utf8"));
  client = (await row("insert into clients(company_id,name) values($1,'Cliente') returning id", [company])).id;
  supplier = (await row("insert into suppliers(company_id,name) values($1,'Fornecedor') returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("conta de venda recebe a categoria do tipo de venda; sem venda cai em outras receitas", () => tx(async () => {
  const expected: [string, string][] = [
    ["Calhas instaladas", "Venda de calhas"], ["Venda de calhas dobradas na hora", "Venda de calhas"],
    ["Esquadrias sob medida", "Venda de esquadrias"], ["Portões", "Venda de esquadrias"],
    ["Fachadas", "Venda de estruturas e fachadas"], ["Manutenção", "Serviços"], ["Venda avulsa de acessórios", "Outras receitas"],
  ];
  const ids: string[] = [];
  for (const [i, [type]] of expected.entries()) ids.push(await entry("receber", { origin: "venda", sale_id: await sale(type, `V-${i}`), client_id: client }));
  const loose = await entry("receber");
  await settle();
  for (const [i, [, category]] of expected.entries()) expect(await categoryOf("e.id=$1", [ids[i]])).toBe(category);
  expect(await categoryOf("e.id=$1", [loose])).toBe("Outras receitas");
}));

test("categoria escolhida é respeitada; despesa à mão e transferência ficam sem categoria", () => tx(async () => {
  const chosen = await entry("receber", { category_id: await categoryId("Serviços") });
  const manual = await entry("pagar");
  const transfer = await entry("receber", { origin: "ajuste" });
  await settle();
  expect(await categoryOf("e.id=$1", [chosen])).toBe("Serviços");
  expect(await categoryOf("e.id=$1", [manual])).toBeNull();
  expect(await categoryOf("e.id=$1", [transfer])).toBeNull();
}));

test("compra recebe a categoria dos itens de maior valor, e combustível é reconhecido", () => tx(async () => {
  const buy = async (items: unknown[]) => (await row("select create_manual_purchase($1) id", [JSON.stringify({ supplier_id: supplier, allow_duplicate: true, items })])).id as string;
  const mixed = await buy([
    { category: "Acessório", description: "Fechadura", quantity: 1, unit_price: 100 },
    { category: "Perfil", description: "Marco", quantity: 2, unit_price: 80 },
  ]);
  const coil = await buy([{ category: "Alumínio bobina", description: "Bobina 0,5", quantity: 1, unit_price: 900 }]);
  const fuel = await buy([{ category: "Outro", description: "GASOLINA", quantity: 1, unit_price: 50 }]);
  const other = await buy([{ category: "Outro", description: "Papel toalha", quantity: 1, unit_price: 20 }]);
  await settle();
  const of = (po: string) => categoryOf("e.purchase_order_id=$1", [po]);
  expect(await of(mixed)).toBe("Compra de perfis");
  expect(await of(coil)).toBe("Compra de bobinas");
  expect(await of(fuel)).toBe("Combustível");
  expect(await of(other)).toBe("Materiais diversos");
}));

test("contas antigas são apenas sugeridas; aplicar grava só o confirmado e nunca troca categoria", () => tx(async () => {
  // Simula lançamentos anteriores à regra: categoria nula depois do gatilho.
  const old = await entry("receber", { origin: "venda", sale_id: await sale("Calhas instaladas", "V-antiga"), client_id: client });
  const manual = await entry("pagar");
  const kept = await entry("pagar", { category_id: await categoryId("Aluguel") });
  await settle();
  await db.query("update financial_entries set category_id=null where id=$1", [old]);
  const list = (await row("select financial_category_suggestions() s")).s as any[];
  expect(list.find((r) => r.id === old).category_id).toBe(await categoryId("Venda de calhas"));
  expect(list.find((r) => r.id === manual).category_id).toBeNull();
  expect(list.some((r) => r.id === kept)).toBe(false);
  expect(await categoryOf("e.id=$1", [old])).toBeNull();
  const applied = await row("select apply_financial_categories($1) n", [JSON.stringify([
    { id: old, category_id: await categoryId("Venda de calhas") },
    { id: kept, category_id: await categoryId("Energia") },
  ])]);
  expect(applied.n).toBe(1);
  expect(await categoryOf("e.id=$1", [old])).toBe("Venda de calhas");
  expect(await categoryOf("e.id=$1", [kept])).toBe("Aluguel");
  expect(await categoryOf("e.id=$1", [manual])).toBeNull();
}));

test("como usuário logado: sugestões respeitam a empresa e mexer em compra antiga não classifica sozinho", () => tx(async () => {
  const po = (await row("select create_manual_purchase($1) id", [JSON.stringify({ supplier_id: supplier, allow_duplicate: true, items: [{ category: "Perfil", description: "Marco", quantity: 1, unit_price: 10 }] })])).id;
  await settle();
  await db.query("update financial_entries set category_id=null, created_at=now()-interval '2 days' where purchase_order_id=$1", [po]);
  await db.exec("set constraints all deferred");
  await db.query("insert into purchase_order_items(company_id,purchase_order_id,category,description,unit,requested_quantity,purchased_quantity,unit_price,supplier_id,status) values($1,$2,'Perfil','Outro marco','un',1,1,5,$3,'comprado')", [company, po, supplier]);
  await settle();
  expect(await categoryOf("e.purchase_order_id=$1", [po])).toBeNull();
  const other = (await row("insert into companies(name) values('Outra') returning id")).id;
  const foreign = (await row("insert into financial_entries(company_id,entry_type,origin,description,total_amount) values($1,'receber','manual','alheia',9) returning id", [other])).id;
  await db.exec("grant usage on schema auth to authenticated; grant select on all tables in schema public to authenticated; set local role authenticated");
  const list = (await row("select financial_category_suggestions() s")).s as any[];
  expect(list.map((r) => r.description)).toContain("Compra " + (await row("select order_number from purchase_orders where id=$1", [po])).order_number);
  expect(list.some((r) => r.id === foreign)).toBe(false);
  expect((await row("select crm_private.suggested_financial_category($1) c", [foreign])).c).toBeNull();
}));

test("DRE ignora transferência entre contas", () => tx(async () => {
  await entry("receber", { origin: "ajuste", total_amount: 500, competence_date: "2026-11-05" });
  await entry("pagar", { origin: "ajuste", total_amount: 500, competence_date: "2026-11-05" });
  await entry("receber", { total_amount: 70, competence_date: "2026-11-05" });
  await settle();
  const lines = (await db.query<{ category: string; amount: string }>("select category,amount from financial_dre_lines('2026-11-01','2026-11-30')")).rows;
  expect(lines.map((l) => [l.category, Number(l.amount)])).toEqual([["Outras receitas", 70]]);
}));

test("resumo executivo inclui o que vence depois do período e bate com a tela Financeiro", () => tx(async () => {
  await entry("receber", { total_amount: 100, due_date: "2020-01-01" });
  await db.query("insert into financial_entries(company_id,entry_type,origin,description,total_amount,due_date) values($1,'receber','manual','futura',300,current_date+90),($1,'pagar','manual','futura',40,current_date+90),($1,'pagar','manual','sem data',5,null)", [company]);
  const report = (await row("select financial_report_data('executivo',current_date-10,current_date) d")).d;
  expect([report.receber.pending_total, report.receber.overdue_total, report.pagar.pending_total, report.pagar.overdue_total]).toEqual([400, 100, 45, 0]);
  const panel = (await row("select financial_control_totals() d")).d;
  expect(report.pending_total).toBe(panel.pending_total);
  expect(report.receivable_total).toBe(panel.receivable_total);
}));

test("categoria por tipo de venda só aceita receita ativa da própria empresa", () => tx(async () => {
  const type = (await row("select id from sale_types where company_id=$1 and name='Portões'", [company])).id;
  await row("select set_sale_type_revenue_category($1,$2)", [type, await categoryId("Serviços")]);
  const id = await entry("receber", { origin: "venda", sale_id: await sale("Portões", "V-portao"), client_id: client });
  await settle();
  expect(await categoryOf("e.id=$1", [id])).toBe("Serviços");
  await expect(row("select set_sale_type_revenue_category($1,$2)", [type, await categoryId("Aluguel")])).rejects.toThrow(/receita/);
}));
