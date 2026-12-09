import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Portal do calheiro: login sem perfil na empresa, enxerga só o que é dele.
let db: PGlite, company: string, quote: string;
const admin = "00000000-0000-4000-8000-000000000401", calheiro = "00000000-0000-4000-8000-000000000402", other = "00000000-0000-4000-8000-000000000403", installer = "00000000-0000-4000-8000-000000000404";
async function rows(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows; }
async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return await fn(); } finally { await db.exec("reset role"); }
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'a@test.invalid')", [admin]);
  company = (await rows("select bootstrap_company('Calhas',null,$1) id", [admin]))[0].id;
  // Calheiro criado sem company_id no app_metadata: o gatilho não cria perfil.
  await db.query(`insert into auth.users(id,email,raw_app_meta_data) values($1,'c@test.invalid','{"calheiro":true}'),($2,'o@test.invalid','{"calheiro":true}'),($3,'i@test.invalid','{}')`, [calheiro, other, installer]);
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Instalador')", [installer, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'instalador')", [company, installer]);
  await db.query("insert into calheiros(id,company_id,name) values($1,$3,'Zé Calhas'),($2,$3,'Outro')", [calheiro, other, company]);
  quote = (await rows("insert into calheiro_quotes(company_id,calheiro_id,number,items,cost_total) values($1,$2,1,'[{\"product\":\"x\"}]',100) returning id", [company, calheiro]))[0].id;
  await db.query("insert into calheiro_quotes(company_id,calheiro_id,number,status) values($1,$2,1,'fechado')", [company, other]);
  await db.query("insert into clients(company_id,name) values($1,'Cliente secreto')", [company]);
  await db.exec("grant usage on schema auth to authenticated");
  await db.exec("grant select, insert, update, delete on all tables in schema public to authenticated");
});
afterAll(async () => { await db?.close(); });

test("calheiro não tem perfil nem enxerga o CRM", async () => {
  expect((await rows("select count(*)::int n from profiles where id=$1", [calheiro]))[0].n).toBe(0);
  const seen = await as(calheiro, async () => ({
    clients: (await rows("select count(*)::int n from clients"))[0].n,
    prices: (await rows("select count(*)::int n from gutter_prices"))[0].n,
    company: (await rows("select current_company_id() c"))[0].c,
  }));
  expect(seen).toEqual({ clients: 0, prices: 0, company: null });
});

test("calheiro vê só os próprios orçamentos e não grava direto", async () => {
  const mine = await as(calheiro, () => rows("select id from calheiro_quotes"));
  expect(mine.map(r => r.id)).toEqual([quote]);
  await as(calheiro, () => rows("update calheiro_quotes set cost_total=1 where id=$1", [quote]));
  await expect(as(calheiro, () => rows("insert into calheiro_quotes(company_id,calheiro_id,number) values($1,$2,9)", [company, calheiro]))).rejects.toThrow();
  expect((await rows("select cost_total from calheiro_quotes where id=$1", [quote]))[0].cost_total).toBe("100.00");
  expect((await as(calheiro, () => rows("select id from calheiros"))).map(r => r.id)).toEqual([calheiro]);
});

test("empresa vê pedidos fechados (não rascunhos) e só muda a etapa", async () => {
  const seen = await as(installer, () => rows("select status from calheiro_quotes"));
  expect(seen.map(r => r.status)).toEqual(["fechado"]);
  await as(admin, () => rows("update calheiro_quotes set status='em_producao' where status='fechado'"));
  expect((await rows("select status from calheiro_quotes where calheiro_id=$1", [other]))[0].status).toBe("em_producao");
  await expect(as(admin, () => rows("update calheiro_quotes set cost_total=1 where calheiro_id=$1", [other]))).rejects.toThrow(/etapa/);
});
