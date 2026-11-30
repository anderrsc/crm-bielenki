import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Auditoria geral de 30/11/2026: conta cancelada não aceita baixa.
let db: PGlite, company: string;
const admin = "00000000-0000-4000-8000-000000000311";
async function rows(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows; }
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'d@test.invalid')", [admin]);
  company = (await rows("select bootstrap_company('Dinheiro',null,$1) id", [admin]))[0].id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
});
afterAll(async () => { await db?.close(); });

test("conta cancelada não recebe pagamento; conta aberta recebe", async () => {
  const [open] = await rows("insert into financial_entries(company_id,entry_type,origin,description,total_amount,due_date) values($1,'receber','manual','Aberta',800,current_date) returning id", [company]);
  const [cancelled] = await rows("insert into financial_entries(company_id,entry_type,origin,description,total_amount,due_date,status) values($1,'receber','manual','Cancelada',800,current_date,'cancelado') returning id", [company]);
  await expect(rows("select register_payment($1,800,current_date,'pix')", [cancelled.id])).rejects.toThrow(/cancelada/i);
  await rows("select register_payment($1,800,current_date,'pix')", [open.id]);
  expect((await rows("select status from financial_entries where id=$1", [open.id]))[0].status).toBe("pago");
});
