import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

const manager = "00000000-0000-4000-8000-0000000000f4";
let db: PGlite, company: string, client: string, type: string;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const report = async () => (await row("select reporting_summary($1,$2) r", [today.slice(0, 8) + "01", today])).r;
const painel = async () => (await row("select dashboard_executivo() r")).r;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'nc@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Numeros',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Número','47999990444') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  for (const [number, total, status] of [["VEN-NC1", 100, "novo"], ["VEN-NC2", 900, "cancelado"]]) {
    await db.query("insert into sales(company_id,sale_number,client_id,sale_type_id,total,operational_status) values($1,$2,$3,$4,$5,$6)", [company, number, client, type, total, status]);
  }
});
afterAll(async () => { await db?.close(); });

test("venda cancelada nao conta nos relatorios nem no painel", async () => {
  const r = await report(), p = await painel();
  expect([Number(r.sales_total), r.sales_count, Number(p.vendas_mes)]).toEqual([100, 1, 100]);
  expect(r.monthly_sales.map((m: { total: number }) => Number(m.total))).toEqual([100]);
});

test("funil mostra ganhas e perdidas recentes, como o pipeline", async () => {
  const stage = async (where: string) => (await row(`select id,name from pipeline_stages where company_id=$1 and ${where} order by sort_order limit 1`, [company]));
  const open = await stage("not is_won and not is_lost"), won = await stage("is_won");
  const lead = (stageId: string, status: string, extra = "now()", deleted = "null") =>
    db.query(`insert into leads(company_id,name,stage_id,status,estimated_value,stage_changed_at,deleted_at) values($1,'Oportunidade',$2,$3,50,${extra},${deleted})`, [company, stageId, status]);
  await lead(open.id, "aberto");
  await lead(won.id, "ganho");
  await lead(won.id, "ganho", "now() - interval '90 days'");
  await lead(won.id, "ganho", "now()", "now()");
  const funnel = Object.fromEntries((await report()).pipeline_by_stage.map((s: { name: string; quantity: number }) => [s.name, s.quantity]));
  expect([funnel[open.name], funnel[won.name]]).toEqual([1, 1]);
});

test("compra atrasada e so a que passou da data prevista", async () => {
  const supplier = (await row("insert into suppliers(company_id,name) values($1,'Fornecedor') returning id", [company])).id;
  await db.query("insert into purchase_orders(company_id,supplier_id,order_number,expected_at,status) values($1,$2,'OC-NC1','2020-01-01','pedido_realizado'),($1,$2,'OC-NC2',null,'pedido_realizado'),($1,$2,'OC-NC3','2099-01-01','pedido_realizado')", [company, supplier]);
  expect((await report()).late_purchases).toBe(1);
  expect(Number((await painel()).compras_pendentes)).toBe(3);
});
