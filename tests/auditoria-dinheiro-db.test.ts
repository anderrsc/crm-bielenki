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

test("compra paga com desconto continua paga ao editar só a observação", async () => {
  const [sup] = await rows("insert into suppliers(company_id,name) values($1,'Fornecedor X') returning id", [company]);
  const [po] = await rows("insert into purchase_orders(company_id,order_number,supplier_id,total) values($1,'COM-T1',$2,1000) returning id", [company, sup.id]);
  const [entry] = await rows("select id from financial_entries where purchase_order_id=$1", [po.id]);
  await rows("select register_payment_with_adjustment($1,950,current_date,'pix',null,0,50)", [entry.id]);
  expect((await rows("select status,total_amount from financial_entries where id=$1", [entry.id]))[0]).toMatchObject({ status: "pago", total_amount: "950.00" });
  await rows("update purchase_orders set notes='obs', total=total where id=$1", [po.id]);
  expect((await rows("select status,total_amount from financial_entries where id=$1", [entry.id]))[0]).toMatchObject({ status: "pago", total_amount: "950.00" });
  await rows("update purchase_orders set total=1100 where id=$1", [po.id]);
  expect((await rows("select status,total_amount from financial_entries where id=$1", [entry.id]))[0]).toMatchObject({ status: "parcialmente_pago", total_amount: "1050.00" });
});

test("estornar baixa paga a mais devolve o valor à conta e zera o crédito", async () => {
  const [sup] = await rows("insert into suppliers(company_id,name) values($1,'Fornecedor Y') returning id", [company]);
  const [acc] = await rows("insert into receiving_accounts(company_id,name) values($1,'Sicoob') returning id", [company]);
  const [e] = await rows("insert into financial_entries(company_id,entry_type,origin,supplier_id,description,total_amount,due_date) values($1,'pagar','manual',$2,'Conta',1000,current_date) returning id", [company, sup.id]);
  const [{ pid }] = await rows("select register_payment_with_supplier_credit($1,1200,current_date,'pix',null,0,0,1,null,$2) pid", [e.id, acc.id]);
  expect((await rows("select receiving_account_id from payments where id=$1", [pid]))[0].receiving_account_id).toBe(acc.id);
  await rows("select reverse_payment($1,'teste')", [pid]);
  const [credit] = await rows("select coalesce(sum(amount),0)::numeric n from supplier_credits where supplier_id=$1", [sup.id]);
  const [cash] = await rows("select coalesce(sum(amount),0)::numeric n from supplier_credits where account_id=$1 and kind in ('excedente','adiantamento')", [acc.id]);
  expect(Number(credit.n)).toBe(0);
  expect(Number(cash.n)).toBe(0);
});
