import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// QA-004: dado de teste nunca gera mensagem externa (recibo ao cliente, aviso de produção à equipe).
let db: PGlite, company: string, client: string, testClient: string;
const user = "00000000-0000-4000-8000-0000000007d9";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const receivable = (clientId: string, isTest = false) => row("insert into financial_entries(company_id,entry_type,origin,client_id,description,total_amount,due_date,is_test) values($1,'receber','manual',$2,'Pedido',1000,current_date,$3) returning id", [company, clientId, isTest]);
const pay = async (entry: string) => (await row("select register_payment_with_adjustment($1,500,current_date,'pix') id", [entry])).id as string;
const receipt = (payment: string) => row("select status,last_error from payment_receipts where payment_id=$1", [payment]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'semteste@test.invalid')", [user]);
  company = (await row("select bootstrap_company('Sem teste',null,$1) id", [user])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Real','47996980082') returning id", [company])).id;
  testClient = (await row("insert into clients(company_id,name,phone,is_test) values($1,'Cliente Teste','47900000000',true) returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("baixa de cliente real gera recibo na fila", async () => {
  expect(await receipt(await pay((await receivable(client)).id))).toEqual({ status: "pendente", last_error: null });
});

test("baixa de conta de teste ou de cliente de teste não vira recibo para enviar", async () => {
  for (const entry of [await receivable(client, true), await receivable(testClient)]) {
    expect(await receipt(await pay(entry.id))).toEqual({ status: "cancelado", last_error: "Registro de teste: nenhum envio ao cliente." });
  }
});

test("a fila de envio não pega recibo de teste e tentar de novo explica o motivo", async () => {
  const p = await pay((await receivable(testClient)).id);
  const claimed = (await db.query<Record<string, any>>("select payment_id from claim_payment_receipts(20)")).rows.map((r) => r.payment_id);
  expect(claimed).not.toContain(p);
  await expect(db.query("select retry_payment_receipt($1)", [p])).rejects.toThrow(/Registro de teste/);
});

test("pedido de teste não gera aviso de produção para a equipe", async () => {
  await db.query("insert into os_alert_phones(company_id,label,phone,active) values($1,'Fábrica','5547999990000',true)", [company]);
  const mk = async (isTest: boolean) => {
    const type = (await row("select id from sale_types where company_id=$1 limit 1", [company])).id;
    const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, `V-${isTest}`, client, type])).id;
    return (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id,is_test) values($1,$2,$3,$4,$5,$6) returning id", [company, `P-${isTest}`, sale, client, type, isTest])).id as string;
  };
  const real = await mk(false), test_ = await mk(true);
  for (const o of [real, test_]) await db.query("select crm_private.enqueue_production_whatsapp($1,1::smallint,'ready_fold')", [o]);
  expect((await row("select count(*)::int n from production_whatsapp_outbox where order_id=$1", [real])).n).toBe(1);
  expect((await row("select count(*)::int n from production_whatsapp_outbox where order_id=$1", [test_])).n).toBe(0);
});
