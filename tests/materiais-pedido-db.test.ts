import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Materiais do pedido: cada material aparece uma vez, mesmo com vários produtos no pedido.
let db: PGlite;
const admin = "00000000-0000-4000-8000-000000000501";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
beforeAll(async () => { db = await createTestDatabase(); await db.query("insert into auth.users(id,email) values($1,'mat@test.invalid')", [admin]); });
afterAll(async () => { await db?.close(); });

test("um material comprado para um pedido com 3 produtos aparece uma vez, com os produtos juntos", async () => {
  const company = (await row("select bootstrap_company('Materiais',null,$1) id", [admin])).id;
  const client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Mat','47999990555') returning id", [company])).id;
  const type = (await row("select id from sale_types where company_id=$1 limit 1", [company])).id;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,'VEN-M1',$2,$3,100) returning id", [company, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,'PED-M1',$2,$3,$4) returning id", [company, sale, client, type])).id;
  for (const p of ["Calha", "Rufo", "Calha"]) await db.query("insert into order_items(company_id,order_id,product,quantity) values($1,$2,$3,1)", [company, order, p]);
  const sup = (await row("insert into suppliers(company_id,name) values($1,'Forn M') returning id", [company])).id;
  const po = (await row("insert into purchase_orders(company_id,order_number,supplier_id) values($1,'COM-M1',$2) returning id", [company, sup])).id;
  await db.query("insert into purchase_order_items(company_id,purchase_order_id,order_id,description,purchased_quantity,unit_price,unit) values($1,$2,$3,'Bobina',2,10,'un')", [company, po, order]);
  const rows = (await db.query<Record<string, any>>("select material_name, product from v_order_materials where order_number='PED-M1'")).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ material_name: "Bobina", product: "Calha, Rufo" });
});
