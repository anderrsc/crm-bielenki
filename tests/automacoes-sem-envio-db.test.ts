import { beforeAll, afterAll, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Sem motor de envio: a fila antiga é cancelada (nada sai atrasado) e nada novo é registrado.
const MIGRATION = readFileSync("supabase/migrations/20261130171500_automacoes_sem_envio.sql", "utf8");
let db: PGlite, company: string, flow: string;
const user = "00000000-0000-4000-8000-0000000009b1";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const execution = async (status: string) =>
  (await row("insert into workflow_executions(company_id,workflow_id,trigger_type,status) values($1,$2,'orcamento_enviado',$3) returning id", [company, flow, status])).id as string;
const read = (id: string) => row("select status, completed_at, error_message from workflow_executions where id=$1", [id]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'w@t.invalid')", [user]);
  company = (await row("select bootstrap_company('Automacoes',null,$1) id", [user])).id;
  flow = (await row("insert into workflows(company_id,name,status,trigger_type) values($1,'Follow-up','ativo','orcamento_enviado') returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("a migração desativa o fluxo e cancela só o que não terminou", async () => {
  const pending = await execution("pendente"), running = await execution("executando"), done = await execution("concluido"), failed = await execution("falhou");
  await db.exec(MIGRATION);
  expect((await row("select status from workflows where id=$1", [flow])).status).toBe("inativo");
  for (const id of [pending, running]) {
    const r = await read(id);
    expect(r.status).toBe("cancelado");
    expect(r.completed_at).not.toBeNull();
    expect(r.error_message).toMatch(/sem envio/);
  }
  expect((await read(done)).status).toBe("concluido");
  expect((await read(failed)).status).toBe("falhou");
  const before = await read(pending);
  await db.exec(MIGRATION); // rodar de novo não altera o histórico
  expect(await read(pending)).toEqual(before);
});

test("mesmo reativado, nenhum evento registra execução nova", async () => {
  await db.query("update workflows set status='ativo', trigger_type='lead_criado' where id=$1", [flow]);
  const total = async () => (await row("select count(*)::int n from workflow_executions")).n;
  const before = await total();
  await db.query("insert into leads(company_id,name,phone) values($1,'Lead novo','47900000001')", [company]);
  expect((await row("select trigger_workflow_event($1,'lead_criado','{}'::jsonb) n", [company])).n).toBe(0);
  expect(await total()).toBe(before);
  expect((await row("select runs_count from workflows where id=$1", [flow])).runs_count).toBe(0);
});
