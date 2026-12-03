import { afterAll, beforeAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Trilha das obras de esquadrias aplicada sobre dados como os de produção, e o uso dela depois.
const FILE = "20261208120000_trilha_de_obras.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const manager = "00000000-0000-4000-8000-0000000000e1", outsider = "00000000-0000-4000-8000-0000000000e2";
let db: PGlite, company: string, client: string;
const types: Record<string, string> = {};
let seq = 0;
async function rows(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows; }
async function row(query: string, args: unknown[] = []) { return (await rows(query, args))[0]; }
async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return await fn(); } finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]); }
}
const stages = (order: string) => rows("select stage_key,title,status::text status,skipped,state_source from order_checklist_items where order_id=$1 order by sort_order", [order]);
const stage = (order: string, key: string) => row("select * from order_checklist_items where order_id=$1 and stage_key=$2", [order, key]);
const mark = (order: string, ...changes: Record<string, unknown>[]) => as(manager, () => rows("select set_work_stages($1,$2::jsonb)", [order, JSON.stringify(changes)]));

async function newQuote(type: string, notes: string | null = null) {
  const n = ++seq;
  const quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal,notes) values($1,$2,$3,$4,1000,$5) returning id", [company, `ORC-T${n}`, client, types[type], notes])).id;
  await row("insert into quote_items(quote_id,company_id,product,unit,quantity,unit_price,requires_purchase,requires_production) values($1,$2,'Janela','un',1,1000,true,true)", [quote, company]);
  return quote as string;
}
async function approve(quote: string) {
  const sale = (await as(manager, () => row("select approve_quote($1) id", [quote]))).id;
  return { sale: sale as string, order: (await row("select id from orders where sale_id=$1", [sale])).id as string };
}
const newOrder = async (type = "Esquadrias", notes: string | null = null) => approve(await newQuote(type, notes));
const production = (order: string) => row("select * from production_orders where order_id=$1", [order]);

let old: { sale: string; order: string }, oldCalha: { sale: string; order: string }, oldDone: { sale: string; order: string }, oldFacade: { sale: string; order: string };

beforeAll(async () => {
  db = await createTestDatabase({ before: FILE });
  await db.query("insert into auth.users(id,email) values($1,'g@test.invalid'),($2,'o@test.invalid')", [manager, outsider]);
  company = (await row("select bootstrap_company('Obras',null,$1) id", [manager])).id;
  await row("select bootstrap_company('Outra',null,$1) id", [outsider]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  await db.exec("grant usage on schema auth to authenticated");
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Obra','47999990111') returning id", [company])).id;
  for (const [key, like] of [["Esquadrias", "Esquadrias%"], ["Calhas", "Calhas%"], ["Fachadas", "Fachadas%"], ["Portões", "Port%"]]) {
    types[key] = (await row("select id from sale_types where company_id=$1 and name ilike $2 limit 1", [company, like])).id;
  }
  // Como está hoje em produção: pedido aberto com entrada recebida e uma etapa marcada à mão.
  old = await newOrder("Esquadrias", "Referente à proposta nº 1942 de 01/10/2026.\nVidro incolor.");
  await db.query("update sales set paid_amount=600 where id=$1", [old.sale]);
  await db.query("update order_checklist_items set status='concluido',completed_at=now() where order_id=$1 and sort_order=1", [old.order]);
  oldCalha = await newOrder("Calhas");
  oldDone = await newOrder("Esquadrias");
  await db.query("update order_checklist_items set status='concluido',completed_at=now() where order_id=$1", [oldDone.order]);
  oldFacade = await newOrder("Fachadas");
  await db.exec(sql);
  await db.exec(sql);
});
afterAll(async () => { await db?.close(); });

test("pedido aberto entra na trilha com marca só onde há registro e guarda o checklist anterior", async () => {
  const list = await stages(old.order);
  expect(list.map((s) => s.stage_key)).toEqual(["relacao_final", "contrato", "entrada", "materiais", "medidas", "compra", "conferencia_material", "vidros", "producao", "pronto_instalar", "instalado", "conferencia_final", "pos_venda"]);
  expect(list.filter((s) => s.status !== "pendente").map((s) => [s.stage_key, s.status, s.state_source])).toEqual([["entrada", "concluido", "auto"]]);
  const saved = (await row("select previous_items from order_checklists where order_id=$1", [old.order])).previous_items;
  expect(saved.filter((i: { status: string }) => i.status === "concluido")).toHaveLength(1);
  expect((await row("select wvetro_number from orders where id=$1", [old.order])).wvetro_number).toBe("1942");
});

test("calhas e pedidos finalizados ficam como estavam", async () => {
  for (const o of [oldCalha, oldDone]) expect((await stages(o.order)).some((s) => s.stage_key)).toBe(false);
  expect((await production(oldCalha.order)).flow_type).toBe("calhas");
});

test("fachada aberta e ainda não iniciada passa para a produção de esquadrias", async () => {
  expect((await production(oldFacade.order)).flow_type).toBe("esquadrias");
  expect(await stages(oldFacade.order)).toHaveLength(13);
});

test("pedido novo nasce só com as 13 etapas e leva o número do WVetro", async () => {
  for (const type of ["Esquadrias", "Portões"]) {
    const quote = await newQuote(type);
    await db.query("update quotes set wvetro_number='2171' where id=$1", [quote]);
    const { order } = await approve(quote);
    const list = await stages(order);
    expect(list).toHaveLength(13);
    expect(list.every((s) => s.status === "pendente")).toBe(true);
    expect((await row("select wvetro_number from orders where id=$1", [order])).wvetro_number).toBe("2171");
    expect((await production(order)).flow_type).toBe("esquadrias");
  }
  const calha = await newOrder("Calhas");
  expect((await stages(calha.order)).some((s) => s.stage_key)).toBe(false);
  expect((await stages(calha.order)).length).toBeGreaterThan(0);
});

test("marcar várias, pular e aguardar alvenaria com lembrete na Agenda", async () => {
  const { order } = await newOrder();
  await mark(order, { stage: "relacao_final", action: "concluir" }, { stage: "contrato", action: "pular" },
    { stage: "medidas", action: "aguardar", reason: "alvenaria", note: "falta contramarco", until: "2026-12-20" });
  expect(await stage(order, "relacao_final")).toMatchObject({ status: "concluido", skipped: false, completed_by: manager });
  expect(await stage(order, "contrato")).toMatchObject({ status: "concluido", skipped: true });
  const waiting = await stage(order, "medidas");
  expect(waiting).toMatchObject({ status: "bloqueado", waiting_reason: "alvenaria", waiting_note: "falta contramarco" });
  const event = await row("select event_type,status,title,order_id,to_char(starts_at at time zone 'America/Sao_Paulo','YYYY-MM-DD HH24:MI') at from operational_events where id=$1", [waiting.reminder_event_id]);
  expect(event).toMatchObject({ event_type: "outro", status: "agendado", order_id: order, at: "2026-12-20 08:00" });
  expect(event.title).toMatch(/alvenaria/);
  const next = await row("select next_action,to_char(next_action_date,'YYYY-MM-DD') d from orders where id=$1", [order]);
  expect(next).toEqual({ next_action: "Aguardando alvenaria (Conferência das medidas)", d: "2026-12-20" });
  // Nada de dinheiro, compra ou instalação por marcar etapa.
  await mark(order, { stage: "entrada", action: "concluir" }, { stage: "instalado", action: "concluir" });
  expect((await row("select paid_amount::float p from sales where id=(select sale_id from orders where id=$1)", [order])).p).toBe(0);
  expect((await row("select installation_status s from orders where id=$1", [order])).s).toBe("nao_agendada");
  // Resolvida a espera, o lembrete sai da Agenda.
  await mark(order, { stage: "medidas", action: "concluir" });
  expect((await row("select status from operational_events where id=$1", [waiting.reminder_event_id])).status).toBe("concluido");
  const log = await row("select new_data from audit_logs where table_name='order_operations' and record_id=$1 and action='ETAPAS_OBRA' order by id limit 1", [order]);
  expect(log.new_data.mudancas).toHaveLength(3);
});

test("registros marcam a etapa; o que a pessoa decidiu não é desfeito", async () => {
  const { order, sale } = await newOrder();
  await db.query("update sales set paid_amount=100 where id=$1", [sale]);
  expect(await stage(order, "entrada")).toMatchObject({ status: "em_andamento", state_source: "auto" });
  await db.query("update sales set paid_amount=500 where id=$1", [sale]);
  expect(await stage(order, "entrada")).toMatchObject({ status: "concluido", state_source: "auto" });
  await db.query("update sales set paid_amount=0 where id=$1", [sale]);
  expect(await stage(order, "entrada")).toMatchObject({ status: "pendente", state_source: null });
  await mark(order, { stage: "entrada", action: "concluir" });
  await db.query("update sales set paid_amount=50 where id=$1", [sale]);
  expect((await stage(order, "entrada")).status).toBe("concluido");
  await db.query("update sales set paid_amount=900 where id=$1", [sale]);
  await mark(order, { stage: "entrada", action: "reabrir" });
  await db.query("update sales set paid_amount=1000 where id=$1", [sale]);
  expect((await stage(order, "entrada")).status).toBe("pendente");

  const supplier = (await row("insert into suppliers(company_id,name) values($1,'Perfis') returning id", [company])).id;
  const po = (await row("insert into purchase_orders(company_id,order_number,supplier_id,total) values($1,$2,$3,10) returning id", [company, `CP-${++seq}`, supplier])).id;
  const item = (await row("insert into purchase_order_items(company_id,purchase_order_id,category,description,unit,requested_quantity,purchased_quantity,order_id) values($1,$2,'Perfil','Perfil','un',2,2,$3) returning id", [company, po, order])).id;
  await row("insert into purchase_order_items(company_id,purchase_order_id,category,description,unit,requested_quantity,purchased_quantity,order_id) values($1,$2,'Vidro','Vidro','un',1,1,$3) returning id", [company, po, order]);
  expect((await stage(order, "compra")).status).toBe("em_andamento");
  expect((await stage(order, "vidros")).status).toBe("em_andamento");
  expect((await stage(order, "conferencia_material")).status).toBe("pendente");
  await db.query("update purchase_order_items set received_quantity=1 where id=$1", [item]);
  expect((await stage(order, "conferencia_material")).status).toBe("em_andamento");
  await db.query("update purchase_orders set status='cancelado' where id=$1", [po]);
  for (const key of ["compra", "vidros", "conferencia_material"]) expect((await stage(order, key)).status).toBe("pendente");
});

test("nada trava: a produção anda sem liberação para corte e sem material, e depois segue aberta para instalar", async () => {
  const { order } = await newOrder();
  const po = await production(order);
  expect((await row("select op_stage from orders where id=$1", [order])).op_stage).toBe("aguardando_decisao");
  const material = (await row("insert into materials(company_id,name,unit) values($1,'Roldana','un') returning id", [company])).id;
  await db.query("insert into production_materials(company_id,production_order_id,material_id,required_quantity) values($1,$2,$3,4)", [company, po.id, material]);
  await as(manager, () => rows("select advance_production_step($1)", [po.id]));
  expect((await stage(order, "producao")).status).toBe("em_andamento");
  for (let i = 0; i < 8; i++) await as(manager, () => rows("select advance_production_step($1)", [po.id]));
  expect((await production(order)).status).toBe("finalizado");
  expect((await stage(order, "producao")).status).toBe("concluido");
  expect((await stage(order, "pronto_instalar")).status).toBe("em_andamento");
  expect((await row("select operational_status s from orders where id=$1", [order])).s).not.toBe("finalizado");
  // Etapas "operacionais" antigas não se somam à trilha.
  await db.query("update orders set production_status='em_producao' where id=$1", [order]);
  expect(await stages(order)).toHaveLength(13);
});

test("calhas continuam com a trava de liberação para corte", async () => {
  const { order } = await newOrder("Calhas");
  const po = await production(order);
  await expect(as(manager, () => rows("select advance_production_step($1)", [po.id]))).rejects.toThrow(/libere o pedido para corte/);
});

test("resolver as 13 etapas finaliza o pedido; reabrir uma devolve", async () => {
  const { order } = await newOrder();
  const all = (await stages(order)).map((s) => ({ stage: s.stage_key, action: s.stage_key === "vidros" ? "pular" : "concluir" }));
  await mark(order, ...all);
  expect((await row("select operational_status s from orders where id=$1", [order])).s).toBe("finalizado");
  await mark(order, { stage: "pos_venda", action: "reabrir" });
  expect(await row("select operational_status s,next_action n from orders where id=$1", [order])).toEqual({ s: "novo", n: "Pós-venda" });
});

test("número do WVetro guarda os anteriores e outra empresa não mexe no pedido", async () => {
  const { order, sale } = await newOrder();
  await as(manager, () => rows("select set_wvetro_numbers($1,' 1942 ',array['1931','1906','1942',''])", [order]));
  const saved = await row("select wvetro_number n,wvetro_previous_numbers p from orders where id=$1", [order]);
  expect(saved.n).toBe("1942");
  expect([...saved.p].sort()).toEqual(["1906", "1931"]);
  expect((await row("select wvetro_number n from quotes where sale_id=$1", [sale])).n).toBe("1942");
  await expect(as(outsider, () => rows("select set_wvetro_numbers($1,'1',array[]::text[])", [order]))).rejects.toThrow(/não encontrado/);
  await expect(as(outsider, () => rows("select set_work_stages($1,$2::jsonb)", [order, JSON.stringify([{ stage: "contrato", action: "concluir" }])]))).rejects.toThrow(/não encontrado/);
});
