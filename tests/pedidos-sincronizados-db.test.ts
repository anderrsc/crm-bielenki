import { afterAll, beforeAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// A migração aplicada sobre pedidos que já existem, como em produção.
const FILE = "20261208110000_pedidos_sincronizados.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const manager = "00000000-0000-4000-8000-0000000000f3";
let db: PGlite, company: string, client: string, calhas: string, old: string, done: string, seq = 0;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }

async function newOrder() {
  seq++;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, `VEN-PS${seq}`, client, calhas])).id;
  const id = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id,next_action) values($1,$2,$3,$4,$5,'Executar checklist inicial') returning id", [company, `PED-PS${seq}`, sale, client, calhas])).id as string;
  const list = (await row("insert into order_checklists(company_id,order_id) values($1,$2) returning id", [company, id])).id;
  await db.query("insert into order_checklist_items(company_id,checklist_id,order_id,title,required,sort_order) select $1,$2,$3,i.title,i.required,i.sort_order from checklist_template_items i join checklist_templates t on t.id=i.template_id where t.sale_type_id=$4", [company, list, id, calhas]);
  return id;
}
async function production(order: string, step: number, status = "em_producao") {
  const found = await row("select id from production_orders where order_id=$1", [order]);
  const id = found?.id ?? (await row("insert into production_orders(company_id,production_number,order_id,flow_type) values($1,$2,$3,'calhas') returning id", [company, `OP-PS${++seq}`, order])).id;
  await db.query("update production_orders set current_step=$2,status=$3 where id=$1", [id, step, status]);
  return id as string;
}
const marked = async (order: string) => (await db.query<{ title: string }>("select title from order_checklist_items where order_id=$1 and status='concluido' order by sort_order", [order])).rows.map((r) => r.title);
const overview = (order: string) => row("select etapa,etapa_acao,operational_status from v_order_overview where id=$1", [order]);

beforeAll(async () => {
  db = await createTestDatabase({ before: FILE });
  await db.query("insert into auth.users(id,email) values($1,'ps@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Pedidos',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Pedido','47999990555') returning id", [company])).id;
  calhas = (await row("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company])).id;
  old = await newOrder();
  await db.query("update orders set op_stage=null where id=$1", [old]);
  await production(old, 4);
  done = await newOrder();
  await db.query("update orders set op_stage=null where id=$1", [done]);
  await production(done, 8, "finalizado");
  await db.exec(sql);
  await db.exec(sql);
});
afterAll(async () => { await db?.close(); });

test("pedidos antigos ganham o que ja aconteceu no checklist, sem fechar sozinhos", async () => {
  expect(await marked(old)).toEqual(["Orçamento aprovado", "Medidas conferidas", "Chapa separada", "Calhas dobradas"]);
  expect((await overview(old)).etapa).toBe("Produção: Pintura");
  const view = await overview(done);
  expect([view.etapa, view.operational_status]).toEqual(["Produção concluída", "novo"]);
  expect(await marked(done)).toContain("Instalação realizada");
  expect(await marked(done)).not.toContain("Pedido finalizado");
});

test("a lista de pedidos abre para a equipe e para as rotinas do servidor, nunca sem login", async () => {
  const can = async (role: string) => (await row("select has_function_privilege($1,'crm_private.order_install_at(uuid)','execute') ok", [role])).ok;
  expect([await can("authenticated"), await can("service_role"), await can("anon")]).toEqual([true, true, false]);
});

test("etapa acompanha medidas, producao e instalacao", async () => {
  const order = await newOrder();
  expect((await overview(order)).etapa).toBe("Definir conferência de medidas");
  await row("select order_measure_decision($1,false)", [order]);
  await row("select order_release_cut($1)", [order]);
  expect(await marked(order)).toContain("Medidas conferidas");
  await production(order, 5);
  expect([(await overview(order)).etapa, (await overview(order)).etapa_acao]).toEqual(["Pronto para instalar", "Agendar a instalação"]);
  await db.query("insert into operational_events(company_id,event_type,title,client_id,order_id,starts_at) values($1,'instalacao','Instalar',$2,$3,'2030-03-10T12:00:00Z')", [company, client, order]);
  expect([(await overview(order)).etapa, (await overview(order)).etapa_acao]).toEqual(["Instalação agendada", "Instalar em (10/03)"]);
  expect(await marked(order)).toContain("Instalação agendada");
  expect((await db.query("select origin,situation from v_installation_board where order_id=$1", [order])).rows).toEqual([{ origin: "agenda", situation: "agendada" }]);
});

test("quando so falta o que o sistema sabe, quem fecha o pedido e uma pessoa", async () => {
  const order = await newOrder();
  await db.query("update order_checklist_items set status='concluido' where order_id=$1 and title<>'Entrada recebida'", [order]);
  await db.query("update sales set paid_amount=50 where id=(select sale_id from orders where id=$1)", [order]);
  expect(await marked(order)).not.toContain("Entrada recebida");
  expect((await overview(order)).operational_status).toBe("novo");
});
