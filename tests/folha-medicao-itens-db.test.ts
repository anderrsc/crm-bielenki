import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// O QR da folha de medida de um pedido mostra o que foi vendido, sem valores.
const FILE = "20261212110000_folha_medicao_com_itens.sql";
const manager = "00000000-0000-4000-8000-0000000000e7";
let db: PGlite, company: string, client: string;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }
async function asUser<T>(id: string, work: () => Promise<T>) {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec("set role authenticated");
  try { return await work(); } finally { await db.exec("reset role"); }
}

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'fmi@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Folha',null,$1) id", [manager])).id;
  await db.exec("grant usage on schema auth to authenticated; grant select on all tables in schema public to authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Folha','47999990444') returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("a folha de medida do pedido traz os itens do orcamento aprovado, sem valores", async () => {
  const type = (await row("select id from sale_types where company_id=$1 and name ilike 'Esquadrias%' limit 1", [company])).id;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,'VEN-F1',$2,$3,987654.32) returning id", [company, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,'PED-F1',$2,$3,$4) returning id", [company, sale, client, type])).id;
  const quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal,sale_id) values($1,'ORC-F1',$2,$3,987654.32,$4) returning id", [company, client, type, sale])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,description,unit,quantity,unit_price) values($1,$2,'Janela','Suprema | 1200 x 1000','un',2,987654.32)", [company, quote]);
  const measure = (await row("insert into measurements(company_id,client_id,order_id,measurement_number) values($1,$2,$3,'MED-F1') returning id", [company, client, order])).id;
  const token = (await asUser(manager, () => row("select sheet_qr_measure_link($1) t", [measure]))).t as string;
  const sheet = (await row("select sheet_qr_open($1,'Carlos') s", [token])).s;
  expect(sheet.sale_number).toBe("VEN-F1");
  expect(sheet.items).toEqual([expect.objectContaining({ product: "Janela", quantity: 2 })]);
  expect(JSON.stringify(sheet)).not.toMatch(/price|total|subtotal|987654/i);
});

test("a migration pode rodar de novo", async () => {
  await db.exec(readFileSync(`supabase/migrations/${FILE}`, "utf8"));
});
