import { afterAll, beforeAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// A migração das Medições aplicada sobre dados como os de produção.
const FILE = "20261207100000_medicoes_organizadas.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const manager = "00000000-0000-4000-8000-0000000000f2";
let db: PGlite, company: string, client: string, closedEvent: string, openEvent: string, closedOrder: string, openOrder: string;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }

async function checkedOrder(n: number, type: string) {
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, `VEN-EX${n}`, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id", [company, `PED-EX${n}`, sale, client, type])).id;
  await row("select order_measure_decision($1,true)", [order]);
  await row("select order_schedule_measure_check($1,$2,null,null)", [order, `2026-12-1${n}T12:00:00Z`]);
  const event = (await row("select agenda_event_id id from order_measure_checks where order_id=$1", [order])).id;
  return [order, event] as const;
}

beforeAll(async () => {
  db = await createTestDatabase({ before: FILE });
  await db.query("insert into auth.users(id,email) values($1,'ex@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Existente',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone,address) values($1,'Cliente Antigo','47999990444','Rua A') returning id", [company])).id;
  const type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
  [closedOrder, closedEvent] = await checkedOrder(1, type);
  [openOrder, openEvent] = await checkedOrder(2, type);
  // Compromisso marcado como concluído na Agenda, sem o resultado no pedido.
  await db.query("update operational_events set status='concluido' where id=$1", [closedEvent]);
  // Medição antiga sem endereço, do pedido cuja visita está na Agenda com endereço.
  await db.query("insert into measurements(company_id,client_id,order_id) values($1,$2,$3)", [company, client, openOrder]);
});
afterAll(async () => { await db?.close(); });

test("aplica sobre compromisso concluido com conferencia aberta, sem apagar a agenda, e pode repetir", async () => {
  // Como ficou a produção: a primeira tentativa parou depois das conferências.
  await db.exec(sql.slice(0, sql.indexOf("-- Compromisso já encerrado")));
  await db.exec(sql);
  await db.exec(sql);
  for (const [order, event, status] of [[closedOrder, closedEvent, "concluido"], [openOrder, openEvent, "agendado"]]) {
    const rows = (await db.query<Record<string, any>>("select status,event_id from measurements where order_id=$1", [order])).rows;
    expect(rows).toEqual([{ status: "agendado", event_id: event }]);
    const ev = await row("select status,address,phone from operational_events where id=$1", [event]);
    expect([ev.status, !!ev.address, !!ev.phone]).toEqual([status, true, true]);
  }
  expect((await row("select tgenabled e from pg_trigger where tgname='measurements_pipeline_sync'")).e).toBe("O");
  // Mudar só o horário na medição não apaga o endereço do compromisso.
  await db.query("update measurements set scheduled_at='2026-12-20T12:00:00Z' where order_id=$1", [openOrder]);
  expect((await row("select address from operational_events where id=$1", [openEvent])).address).toBeTruthy();
});
