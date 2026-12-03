import { beforeAll, afterAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";
import { phaseOf } from "@/lib/production-phase";

// 30/11/2026: pedido "finalizado" pelo checklist continuava com a produção aberta em /producao.
let db: PGlite, company: string, client: string, type: string, seq = 0;
const admin = "00000000-0000-4000-8000-000000000321";
async function rows(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows; }

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'p@test.invalid')", [admin]);
  company = (await rows("select bootstrap_company('Produção',null,$1) id", [admin]))[0].id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  client = (await rows("insert into clients(company_id,name) values($1,'Cliente') returning id", [company]))[0].id;
  // Calhas: esquadrias, fachadas e portões têm a trilha de etapas no lugar deste checklist.
  type = (await rows("select id from sale_types where company_id=$1 and name='Calhas instaladas'", [company]))[0].id;
});
afterAll(async () => { await db?.close(); });

/** Pedido liberado para corte, com a ordem de produção (criada sozinha) e duas etapas obrigatórias. */
async function newOrder() {
  const n = ++seq;
  const sale = (await rows("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, `VEN-${n}`, client, type]))[0].id;
  const order = (await rows("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id,op_stage) values($1,$2,$3,$4,$5,'liberado_corte') returning id", [company, `PED-${n}`, sale, client, type]))[0].id;
  const list = (await rows("insert into order_checklists(company_id,order_id) values($1,$2) returning id", [company, order]))[0].id;
  const items: string[] = [];
  for (const [i, title] of ["Medir", "Instalar"].entries()) {
    items.push((await rows("insert into order_checklist_items(company_id,checklist_id,order_id,title,sort_order) values($1,$2,$3,$4,$5) returning id", [company, list, order, title, i + 1]))[0].id);
  }
  return { order: order as string, items };
}
const finish = (order: string) => rows("update order_checklist_items set status='concluido',completed_at=now() where order_id=$1", [order]);
const reopen = (item: string) => rows("update order_checklist_items set status='pendente',completed_at=null where id=$1", [item]);
const production = async (order: string) => (await rows("select * from production_orders where order_id=$1", [order]))[0];
const orderRow = async (order: string) => (await rows("select operational_status,next_action from orders where id=$1", [order]))[0];

test("concluir o checklist fecha o pedido e a produção; a ordem sai das colunas abertas", async () => {
  const { order } = await newOrder();
  await finish(order);
  expect((await orderRow(order)).operational_status).toBe("finalizado");
  const po = await production(order);
  expect(po).toMatchObject({ status: "finalizado", closed_by_order_from: "aguardando_material", current_step: 1 });
  expect(po.finished_at).not.toBeNull();
  expect(phaseOf({ flow_type: po.flow_type, current_step: po.current_step, status: po.status })).toBe("concluido");
});

test("produção encerrada com o pedido não avança nem volta etapa", async () => {
  const { order } = await newOrder();
  await rows("select advance_production_step($1)", [(await production(order)).id]);
  await finish(order);
  const po = await production(order);
  await expect(rows("select advance_production_step($1)", [po.id])).rejects.toThrow(/encerrada junto com o pedido/);
  await expect(rows("select production_step_back($1,'engano')", [po.id])).rejects.toThrow(/encerrada junto com o pedido/);
  expect(await production(order)).toMatchObject({ status: "finalizado", current_step: 2 });
});

test("reabrir uma etapa reabre o pedido e devolve a produção ao ponto em que estava", async () => {
  const { order, items } = await newOrder();
  const id = (await production(order)).id;
  await rows("select advance_production_step($1)", [id]);
  await rows("select advance_production_step($1)", [id]);
  await finish(order);
  await reopen(items[1]);
  expect(await orderRow(order)).toEqual({ operational_status: "novo", next_action: "Concluir etapa reaberta do checklist" });
  expect(await production(order)).toMatchObject({ status: "em_producao", current_step: 3, closed_by_order_from: null, finished_at: null });
  await rows("select advance_production_step($1)", [id]);
  // Calhas sem pintura pula da Dobra (3) para o Agendamento (5).
  expect((await production(order)).current_step).toBe(5);
  // Concluir de novo fecha de novo.
  await finish(order);
  expect(await production(order)).toMatchObject({ status: "finalizado", closed_by_order_from: "em_producao" });
});

test("liberação por material recebido não falha nem reabre; vale quando o pedido é reaberto", async () => {
  const { order, items } = await newOrder();
  await finish(order);
  // É o que receive_purchase_item faz quando o último material chega.
  await rows("update production_orders set status='liberado' where order_id=$1", [order]);
  expect(await production(order)).toMatchObject({ status: "finalizado", closed_by_order_from: "liberado" });
  await reopen(items[0]);
  expect(await production(order)).toMatchObject({ status: "liberado", closed_by_order_from: null });
});

test("produção concluída etapa por etapa continua concluída ao reabrir o pedido; cancelada não muda", async () => {
  const done = await newOrder();
  const id = (await production(done.order)).id;
  for (let step = 1; step <= 9; step++) {
    if ((await production(done.order)).status === "finalizado") break;
    await rows("select advance_production_step($1)", [id]);
  }
  const cancelled = await newOrder();
  await rows("update production_orders set status='cancelado' where order_id=$1", [cancelled.order]);
  for (const o of [done, cancelled]) { await finish(o.order); await reopen(o.items[0]); }
  expect(await production(done.order)).toMatchObject({ status: "finalizado", closed_by_order_from: null });
  expect(await production(cancelled.order)).toMatchObject({ status: "cancelado", closed_by_order_from: null });
});

test("o script corrige só os registros antigos, pode rodar de novo e a correção é reversível", async () => {
  const old = await newOrder(), open = await newOrder();
  // Reproduz o estado anterior à correção: pedido finalizado, produção aberta.
  await db.exec("alter table orders disable trigger orders_sync_production");
  await finish(old.order);
  await db.exec("alter table orders enable trigger orders_sync_production");
  expect((await production(old.order)).status).toBe("aguardando_material");

  const script = readFileSync("scripts/corrigir-producao-pedidos-finalizados.sql", "utf8");
  const changed = await rows(script);
  expect(changed).toHaveLength(1);
  expect(changed[0].status_anterior).toBe("aguardando_material");
  expect((await production(old.order)).status).toBe("finalizado");
  expect((await production(open.order)).status).toBe("aguardando_material");
  expect(await rows(script)).toHaveLength(0);

  await reopen(old.items[0]);
  expect((await production(old.order)).status).toBe("aguardando_material");
});

test("a migration pode ser rodada mais de uma vez", async () => {
  await db.exec(readFileSync("supabase/migrations/20261201120000_producao_fecha_com_pedido.sql", "utf8"));
});
