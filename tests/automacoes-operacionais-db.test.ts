import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// CRM-027: orçamento sem resposta, estoque abaixo do mínimo e instalação concluída viram tarefa; cada regra pode ser desligada.
let db: PGlite, company: string, client: string, saleType: string, material: string, location: string;
const boss = "00000000-0000-4000-8000-0000000009a1";
async function row(sql: string, p: unknown[] = []) { return (await db.query<Record<string, any>>(sql, p)).rows[0]; }
const run = async () => (await row("select run_operational_automations() r")).r as Record<string, number>;
const autoTasks = async (kind: string) => (await db.query<Record<string, any>>("select * from tasks where related_type=$1 order by created_at", ["auto:" + kind])).rows;
// Um gatilho do banco marca sent_at = agora ao enviar; o teste volta a data depois, como se tivesse sido enviado há dias.
const quote = async (n: string, sentDaysAgo: number, opts: { test?: boolean; status?: string } = {}) => {
  const id = (await row(`insert into quotes(company_id,quote_number,client_id,sale_type_id,status,is_test,seller_id) values($1,$2,$3,$4,$5,$6,$7) returning id`,
    [company, n, client, saleType, opts.status ?? "enviado", opts.test ?? false, boss])).id;
  await db.query("update quotes set sent_at = now() - make_interval(days=>$1) where id=$2", [sentDaysAgo, id]);
  return id;
};

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'auto@test.invalid')", [boss]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [boss]);
  company = (await row("select bootstrap_company('Auto',null,$1) id", [boss])).id;
  client = (await row("insert into clients(company_id,name) values($1,'Cliente Auto') returning id", [company])).id;
  saleType = (await row("select id from sale_types limit 1")).id;
  location = (await row("insert into stock_locations(company_id,name) values($1,'Galpão') returning id", [company])).id;
  material = (await row("insert into materials(company_id,name,unit,minimum_stock) values($1,'Rebite','un',0) returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("a empresa nasce com as três regras ligadas", async () => {
  const rules = (await db.query<Record<string, any>>("select kind, enabled, days from operational_automations where company_id=$1 order by kind", [company])).rows;
  expect(rules.map(r => r.kind)).toEqual(["installation_survey", "quote_no_reply", "stock_below_min"]);
  expect(rules.every(r => r.enabled)).toBe(true);
});

test("orçamento enviado sem resposta vira uma tarefa só, para o vendedor; teste e recentes ficam de fora", async () => {
  await quote("ORC-A", 7); await quote("ORC-RECENTE", 1); await quote("ORC-TESTE", 9, { test: true }); await quote("ORC-APROVADO", 9, { status: "aprovado" });
  expect((await run()).quote_no_reply).toBe(1);
  const t = await autoTasks("quote_no_reply");
  expect(t).toHaveLength(1);
  expect(t[0].title).toContain("ORC-A"); expect(t[0].assigned_to).toBe(boss); expect(t[0].status).toBe("pendente");
  expect((await run()).quote_no_reply).toBe(0);
  expect(await autoTasks("quote_no_reply")).toHaveLength(1);
});

test("estoque abaixo do mínimo gera tarefa de compra; sem duplicar enquanto aberta e some quando repõe", async () => {
  await db.query("insert into stock_movements(company_id,material_id,location_id,movement_type,quantity) values($1,$2,$3,'entrada',20)", [company, material, location]);
  expect((await run()).stock_below_min).toBe(0); // mínimo ainda é 0: nada a comprar
  await db.query("update materials set minimum_stock=50 where id=$1", [material]);
  expect((await run()).stock_below_min).toBe(1);
  const [t] = await autoTasks("stock_below_min");
  expect(t.title).toContain("Rebite"); expect(t.description).toMatch(/Sugestão de compra: 30/); expect(t.assigned_to).toBe(boss);
  expect((await run()).stock_below_min).toBe(0);
  await db.query("update tasks set status='concluida' where id=$1", [t.id]);
  await db.query("insert into stock_movements(company_id,material_id,location_id,movement_type,quantity) values($1,$2,$3,'entrada',100)", [company, material, location]);
  expect((await run()).stock_below_min).toBe(0);
});

test("regra desligada não gera nada", async () => {
  await quote("ORC-B", 8);
  await db.query("update operational_automations set enabled=false where company_id=$1 and kind='quote_no_reply'", [company]);
  const r = await run();
  expect(r.quote_no_reply).toBeUndefined();
  expect((await autoTasks("quote_no_reply")).some(t => t.title.includes("ORC-B"))).toBe(false);
  await db.query("update operational_automations set enabled=true where company_id=$1 and kind='quote_no_reply'", [company]);
  expect((await run()).quote_no_reply).toBe(1);
});

test("cada empresa só vê as próprias regras", async () => {
  const other = "00000000-0000-4000-8000-0000000009a2";
  await db.query("insert into auth.users(id,email) values($1,'outro@test.invalid')", [other]);
  const otherCompany = (await row("select bootstrap_company('Outra',null,$1) id", [other])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
  await db.exec("set role authenticated");
  const seen = (await db.query<Record<string, any>>("select company_id from operational_automations")).rows;
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [boss]);
  expect(seen.length).toBe(3);
  expect(seen.every(r => r.company_id === otherCompany)).toBe(true);
});
