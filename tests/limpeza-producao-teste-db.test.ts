import { afterAll, beforeAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Pedido de teste fechado antes de ser cancelado: a produção ficava presa em "finalizado".
const FILE = "20261209120000_limpeza_producao_teste.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const manager = "00000000-0000-4000-8000-0000000000f6";
const ANDERSON = "26336727-b474-412a-a174-89fe11b16488";
let db: PGlite, company: string, type: string, testOrder: string, realOrder: string;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }
const production = (order: string) => row("select status::text from production_orders where order_id=$1", [order]);

async function closedThenCancelled(client: string, number: string) {
  const quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,100) returning id", [company, `ORC-${number}`, client, type])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price) values($1,$2,'Calha','un',1,100)", [company, quote]);
  const sale = (await row("select approve_quote($1) id", [quote])).id;
  const order = (await row("update orders set order_number=$2 where sale_id=$1 returning id", [sale, number])).id as string;
  await db.query("update orders set operational_status='finalizado' where id=$1", [order]);
  await db.query("update orders set operational_status='cancelado' where id=$1", [order]);
  await db.query("update production_orders set status='cancelado' where order_id=$1", [order]);
  return order;
}

beforeAll(async () => {
  db = await createTestDatabase({ before: FILE });
  await db.query("insert into auth.users(id,email) values($1,'lp@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Producao',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  type = (await row("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  await db.query("insert into clients(id,company_id,name,phone) values($1,$2,'Anderson Bielenki','47999756637')", [ANDERSON, company]);
  const other = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Real','47999990777') returning id", [company])).id;
  testOrder = await closedThenCancelled(ANDERSON, "PED-2026-00044");
  realOrder = await closedThenCancelled(other, "PED-2026-00099");
  expect((await production(testOrder)).status).toBe("finalizado");
  await db.exec(sql);
  await db.exec(sql);
});
afterAll(async () => { await db?.close(); });

test("so a producao do pedido de teste sai da tela, com o estado anterior guardado", async () => {
  expect((await production(testOrder)).status).toBe("cancelado");
  expect((await production(realOrder)).status).toBe("finalizado");
  expect(Number((await row("select count(*) n from audit_logs where action='LIMPEZA_TESTE' and table_name='production_orders'")).n)).toBe(1);
});
