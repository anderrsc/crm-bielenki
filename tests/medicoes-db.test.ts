import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

let db: PGlite, company: string, client: string, type: string, seq = 0;
const manager = "00000000-0000-4000-8000-0000000000f1";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const count = async (sql: string, args: unknown[] = []) => Number((await row(`select count(*)::int n from ${sql}`, args)).n);
async function newOrder() {
  seq++;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, `VEN-MD${seq}`, client, type])).id;
  return (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id", [company, `PED-MD${seq}`, sale, client, type])).id as string;
}
const board = (where: string, args: unknown[]) => row(`select * from v_measurements_board where ${where}`, args);
const agenda = (clientName: string) => count("v_operational_agenda where client_name=$1 and event_type='medicao'", [clientName]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'md@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Medidas',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone,neighborhood) values($1,'Cliente Medida','47999990111','Rau') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("conferencia do pedido vira medicao e muda junto com a agenda e o pedido", async () => {
  const order = await newOrder();
  await row("select order_measure_decision($1,true)", [order]);
  let m = await board("order_id=$1", [order]);
  expect([m.stage, m.service_kind, m.neighborhood]).toEqual(["a_agendar", "calhas", "Rau"]);
  await row("select order_schedule_measure_check($1,'2026-12-10T12:00:00Z',null,null)", [order]);
  expect(await count("measurements where order_id=$1", [order])).toBe(1);
  m = await board("order_id=$1", [order]);
  expect(m.stage).toBe("agendada");
  expect(m.event_id).toBeTruthy();
  expect(m.scheduled_by_name).toBeTruthy();
  expect(await agenda("Cliente Medida")).toBe(1);
  // Reagendar pela medição atualiza compromisso e conferência.
  await db.query("update measurements set scheduled_at='2026-12-11T13:00:00Z' where id=$1", [m.id]);
  expect((await row("select starts_at=timestamptz '2026-12-11T13:00:00Z' ok from operational_events where id=$1", [m.event_id])).ok).toBe(true);
  expect((await row("select scheduled_at=timestamptz '2026-12-11T13:00:00Z' ok from order_measure_checks where order_id=$1", [order])).ok).toBe(true);
  // Concluir exige resultado.
  await expect(db.query("update measurements set status='medicao_concluida' where id=$1", [m.id])).rejects.toThrow(/informe o resultado/);
  await row("select order_finish_measure_check($1,'conferidas',null)", [order]);
  expect((await board("id=$1", [m.id])).stage).toBe("encerrada");
  expect((await row("select status from operational_events where id=$1", [m.event_id])).status).toBe("concluido");
});

test("nova visita abre outra medicao", async () => {
  const order = await newOrder();
  await row("select order_measure_decision($1,true)", [order]);
  await row("select order_finish_measure_check($1,'nova_visita',null)", [order]);
  expect(await count("measurements where order_id=$1", [order])).toBe(2);
  expect(await count("v_measurements_board where order_id=$1 and stage='a_agendar'", [order])).toBe(1);
});

test("visita criada direto na agenda aparece nas medicoes, uma vez so", async () => {
  const other = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Agenda','47999990222') returning id", [company])).id;
  const ev = (await row("insert into operational_events(company_id,event_type,title,client_id,starts_at) values($1,'medicao','Medir box',$2,'2026-12-12T12:00:00Z') returning id", [company, other])).id;
  const m = await board("event_id=$1", [ev]);
  expect([m.stage, m.client_name]).toEqual(["agendada", "Cliente Agenda"]);
  expect(await agenda("Cliente Agenda")).toBe(1);
  await db.query("update operational_events set status='concluido' where id=$1", [ev]);
  expect((await board("id=$1", [m.id])).stage).toBe("feita");
  await db.query("update measurements set status='cancelado' where id=$1", [m.id]);
  expect((await row("select status from operational_events where id=$1", [ev])).status).toBe("cancelado");
});

test("medicao sem compromisso continua na agenda pela propria data", async () => {
  const other = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Ficha','47999990333') returning id", [company])).id;
  const id = (await row("select create_measurement_from_client($1,null) id", [other])).id;
  expect((await board("id=$1", [id])).stage).toBe("a_agendar");
  await db.query("update measurements set scheduled_at='2026-12-13T12:00:00Z' where id=$1", [id]);
  expect(await agenda("Cliente Ficha")).toBe(1);
  expect((await board("id=$1", [id])).stage).toBe("agendada");
});
