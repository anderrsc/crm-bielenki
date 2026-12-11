import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// QA-004: opt-out por cliente e recibo duplicado (mesma conta, mesmo valor, até 10 minutos).
let db: PGlite, company: string, client: string, optedOut: string;
const user = "00000000-0000-4000-8000-0000000007da";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const receivable = (clientId: string) => row("insert into financial_entries(company_id,entry_type,origin,client_id,description,total_amount,due_date) values($1,'receber','manual',$2,'Pedido',2000,current_date,$3) returning id".replace(",$3)", ")"), [company, clientId]);
const pay = async (entry: string, amount = 500) => (await row("select register_payment_with_adjustment($1,$2,current_date,'pix') id", [entry, amount])).id as string;
const receipt = (payment: string) => row("select status,last_error from payment_receipts where payment_id=$1", [payment]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'optout@test.invalid')", [user]);
  company = (await row("select bootstrap_company('Opt-out',null,$1) id", [user])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente','47996980082') returning id", [company])).id;
  optedOut = (await row("insert into clients(company_id,name,phone,auto_messages_optout) values($1,'Sem mensagens','47996980083',true) returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("cliente com opt-out não gera recibo para enviar", async () => {
  const r = await receipt(await pay((await receivable(optedOut)).id));
  expect(r).toEqual({ status: "cancelado", last_error: "Cliente optou por não receber mensagens automáticas." });
});

test("marcar o opt-out depois tira da fila o recibo ainda não enviado, e tentar de novo é recusado", async () => {
  const p = await pay((await receivable(client)).id);
  expect((await receipt(p)).status).toBe("pendente");
  await db.query("update clients set auto_messages_optout=true where id=$1", [client]);
  expect((await receipt(p)).status).toBe("cancelado");
  const claimed = (await db.query<Record<string, any>>("select payment_id from claim_payment_receipts(20)")).rows.map((x) => x.payment_id);
  expect(claimed).not.toContain(p);
  await expect(db.query("select retry_payment_receipt($1)", [p])).rejects.toThrow(/optou/);
  await db.query("update clients set auto_messages_optout=false where id=$1", [client]);
  expect((await row("select auto_messages_optout_at from clients where id=$1", [client])).auto_messages_optout_at).toBeNull();
});

test("mesma conta e mesmo valor em até 10 minutos não gera segundo recibo", async () => {
  const entry = (await receivable(client)).id;
  const first = await pay(entry, 300), second = await pay(entry, 300), other = await pay(entry, 301);
  expect((await receipt(first)).status).toBe("pendente");
  expect(await receipt(second)).toEqual({ status: "cancelado", last_error: "Recibo duplicado: mesma conta e mesmo valor nos últimos 10 minutos." });
  expect((await receipt(other)).status).toBe("pendente");
  await db.query("update payment_receipts set created_at = now() - interval '11 minutes' where payment_id=$1", [first]);
  expect((await receipt(await pay(entry, 300))).status).toBe("pendente");
});

test("a consulta do pós-instalação enxerga o opt-out do cliente da OS", async () => {
  const type = (await row("select id from sale_types where company_id=$1 limit 1", [company])).id;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,'V-OPT',$2,$3,100) returning id", [company, optedOut, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,'P-OPT',$2,$3,$4) returning id", [company, sale, optedOut, type])).id;
  const msg = (await row("insert into os_messages(company_id,order_id,kind,client_name,phone,reference,body,source_key) values($1,$2,'concluido','X','5547996980083','P-OPT','oi','k-opt') returning id", [company, order])).id;
  expect((await row("select os_message_client_optout($1) v", [msg])).v).toBe(true);
});
