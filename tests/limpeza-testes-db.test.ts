import { afterAll, beforeAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// A limpeza aplicada sobre um banco que já tem os cadastros de teste, como em produção.
const FILE = "20261209110000_limpeza_cadastros_teste.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const manager = "00000000-0000-4000-8000-0000000000f5";
const TESTE = "81f3e8d2-9370-4bf4-bf7f-fabb89c1ae18", ANDERSON = "26336727-b474-412a-a174-89fe11b16488", MASTERSON = "ce039726-3333-4cbe-8219-dad3f8f016b0";
let db: PGlite, company: string, type: string, queued = 0;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }
const rows = async (query: string, args: unknown[] = []) => (await db.query<Record<string, any>>(query, args)).rows;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const report = async () => (await row("select reporting_summary('2000-01-01',$1) r", [today])).r;

async function client(id: string, name: string, phone: string) {
  await db.query("insert into clients(id,company_id,name,phone) values($1,$2,$3,$4)", [id, company, name, phone]);
}
async function quote(client: string, number: string, total: number) {
  const id = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,$2,$3,$4,$5) returning id", [company, number, client, type, total])).id as string;
  await db.query("insert into quote_items(company_id,quote_id,product,unit,quantity,unit_price) values($1,$2,'Calha','un',1,$3)", [company, id, total]);
  return id;
}
async function sold(client: string, number: string, order: string, total: number, paid: number) {
  const sale = (await row("select approve_quote($1) id", [await quote(client, number, total)])).id as string;
  const o = (await row("update orders set order_number=$2 where sale_id=$1 returning id", [sale, order])).id as string;
  if (number === "ORC-2026-00005") await db.query("update sales set sale_number='VEN-2026-00005' where id=$1", [sale]);
  else await db.query("update sales set sale_number=$2 where id=$1", [sale, number]);
  if (paid) {
    const entry = (await row("select id from financial_entries where sale_id=$1 and entry_type='receber'", [sale])).id;
    await row("select register_payment($1,$2,current_date,'pix','')", [entry, paid]);
  }
  await row("select order_measure_decision($1,false)", [o]);
  await row("select order_release_cut($1)", [o]);
  await db.query("update production_orders set status='finalizado',current_step=8 where order_id=$1", [o]);
  return o;
}

beforeAll(async () => {
  db = await createTestDatabase({ before: FILE });
  await db.query("insert into auth.users(id,email) values($1,'lt@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Limpeza',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  type = (await row("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  await client(TESTE, "Cliente Teste Verificação", "47999990000");
  await client(ANDERSON, "Anderson Bielenki", "47999756637");
  await client(MASTERSON, "Masterson S Nogueira", "47992318286");
  await quote(TESTE, "ORC-2026-00001", 100);
  await sold(TESTE, "ORC-2026-00005", "PED-2026-00005", 1624, 1624);
  const o44 = await sold(ANDERSON, "ORC-2026-00215", "PED-2026-00044", 720, 0);
  const o46 = await sold(ANDERSON, "ORC-2026-00222", "PED-2026-00046", 1400, 0);
  // Conferência de medidas ainda aberta: a limpeza precisa passar pela trava da medição.
  await db.query("insert into order_measure_checks(company_id,order_id,status,scheduled_at) values($1,$2,'agendada',now())", [company, o46]);
  await db.query("insert into installations(company_id,order_id,status,completed_at) values($1,$2,'concluida',now())", [company, o44]);
  await db.query("insert into operational_events(company_id,event_type,title,client_id,order_id,starts_at,status) values($1,'instalacao','Instalar',$2,$3,now(),'concluido')", [company, ANDERSON, o44]);
  await db.query("insert into measurements(company_id,client_id,measurement_number) values($1,$2,'MED-2026-00016')", [company, ANDERSON]);
  await sold(MASTERSON, "ORC-2026-00098", "PED-2026-00007", 20668, 100);
  const open = (await row("select id from pipeline_stages where company_id=$1 and name='Contato realizado'", [company])).id;
  await db.query("insert into leads(company_id,client_id,name,stage_id,status,estimated_value) values($1,$2,'Masterson S Nogueira',$3,'aberto',0)", [company, MASTERSON, open]);
  queued = Number((await row("select count(*) n from outbound_messages")).n);
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec(sql);
  await db.exec(sql);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
});
afterAll(async () => { await db?.close(); });

test("os cadastros de teste saem das contas sem nada ser apagado", async () => {
  const r = await report();
  expect([Number(r.sales_total), r.sales_count, Number(r.received), Number(r.receivable)]).toEqual([20668, 1, 100, 20568]);
  const test = [TESTE, ANDERSON];
  expect(await rows("select distinct operational_status::text s from sales where client_id=any($1)", [test])).toEqual([{ s: "cancelado" }]);
  expect(await rows("select distinct operational_status::text s from orders where client_id=any($1)", [test])).toEqual([{ s: "cancelado" }]);
  expect(await rows("select distinct status::text s from quotes where client_id=any($1)", [test])).toEqual([{ s: "cancelado" }]);
  expect(await rows("select distinct status::text s from clients where id=any($1)", [test])).toEqual([{ s: "inativo" }]);
  expect(Number((await row("select count(*) n from sales where client_id=any($1)", [test])).n)).toBe(3);
  expect(Number((await row("select count(*) n from payments where reversed_at is not null")).n)).toBe(1);
  expect(Number((await row("select count(*) n from audit_logs where action='LIMPEZA_TESTE' and table_name='sales'")).n)).toBe(3);
});

test("nao sobram pendencias, cartoes nem avisos, e o Masterson fica so com o ganho", async () => {
  expect(await rows("select 1 from v_order_pending where order_id in (select id from orders where client_id=any($1))", [[TESTE, ANDERSON]])).toEqual([]);
  expect(await rows("select 1 from leads where client_id=any($1) and deleted_at is null", [[TESTE, ANDERSON]])).toEqual([]);
  expect(await rows("select status from leads where client_id=$1 and deleted_at is null", [MASTERSON])).toEqual([{ status: "ganho" }]);
  expect(await rows("select 1 from v_installation_board where order_id in (select id from orders where client_id=$1) and situation in ('sem_data','agendada','em_andamento','concluida')", [ANDERSON])).toEqual([]);
  expect(await rows("select status from measurements where measurement_number='MED-2026-00016'")).toEqual([{ status: "cancelado" }]);
  expect(Number((await row("select count(*) n from outbound_messages")).n)).toBe(queued);
});

test("o cliente de verdade continua igual", async () => {
  expect(await row("select s.operational_status::text venda,s.paid_amount::float pago,o.operational_status::text pedido from sales s join orders o on o.sale_id=s.id where s.client_id=$1", [MASTERSON]))
    .toEqual({ venda: "pedido_aberto", pago: 100, pedido: "novo" });
});
