import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Auditoria geral de 30/11/2026: travas de permissão que antes só existiam na tela.
let db: PGlite, company: string, account: string;
const admin = "00000000-0000-4000-8000-000000000301", manager = "00000000-0000-4000-8000-000000000302", installer = "00000000-0000-4000-8000-000000000303";
async function rows(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows; }
async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return await fn(); } finally { await db.exec("reset role"); }
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'a@test.invalid'),($2,'g@test.invalid'),($3,'i@test.invalid')", [admin, manager, installer]);
  company = (await rows("select bootstrap_company('Permissões',null,$1) id", [admin]))[0].id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$3,'Gerente'),($2,$3,'Instalador')", [manager, installer, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'gerente'),($1,$3,'instalador')", [company, manager, installer]);
  account = (await rows("insert into receiving_accounts(company_id,name,pix_key) values($1,'Sicoob','empresa@pix') returning id", [company]))[0].id;
  await db.exec("grant usage on schema auth to authenticated");
  await db.exec("grant select, insert, update, delete on public.receiving_accounts, public.user_roles, public.audit_logs, public.pricing_paints to authenticated");
});
afterAll(async () => { await db?.close(); });

test("instalador não troca a chave Pix; gerente troca", async () => {
  await as(installer, () => rows("update receiving_accounts set pix_key='golpe@pix' where id=$1", [account]));
  expect((await rows("select pix_key from receiving_accounts where id=$1", [account]))[0].pix_key).toBe("empresa@pix");
  await as(manager, () => rows("update receiving_accounts set pix_key='nova@pix' where id=$1", [account]));
  expect((await rows("select pix_key from receiving_accounts where id=$1", [account]))[0].pix_key).toBe("nova@pix");
});

test("gerente não se promove a administrador nem tira o administrador pela API", async () => {
  await expect(as(manager, () => rows("insert into user_roles(company_id,profile_id,role) values($1,$2,'administrador')", [company, manager]))).rejects.toThrow(/administrador/);
  await expect(as(manager, () => rows("delete from user_roles where profile_id=$1 and role='administrador'", [admin]))).rejects.toThrow(/administrador/);
  expect((await rows("select count(*)::int n from user_roles where role='administrador'"))[0].n).toBe(1);
});

test("histórico não se apaga; preços só com permissão", async () => {
  await db.query("insert into audit_logs(company_id,table_name,action) values($1,'x','INSERT')", [company]);
  await as(admin, () => rows("delete from audit_logs where company_id=$1", [company]));
  expect((await rows("select count(*)::int n from audit_logs where table_name='x'"))[0].n).toBe(1);
  await expect(as(installer, () => rows("select bulk_save_prices('[]'::jsonb)"))).rejects.toThrow();
  await as(installer, () => rows("insert into pricing_paints(company_id,color) values($1,'Golpe')", [company]).catch(() => null));
  expect((await rows("select count(*)::int n from pricing_paints where color='Golpe'"))[0].n).toBe(0);
});

test("permissão mudada por uma empresa não muda a de outra", async () => {
  const otherAdmin = "00000000-0000-4000-8000-000000000304", otherSeller = "00000000-0000-4000-8000-000000000305", seller = "00000000-0000-4000-8000-000000000306";
  await db.query("insert into auth.users(id,email) values($1,'oa@test.invalid'),($2,'os@test.invalid'),($3,'s@test.invalid')", [otherAdmin, otherSeller, seller]);
  const other = (await rows("select bootstrap_company('Outra',null,$1) id", [otherAdmin]))[0].id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Vendedor B'),($3,$4,'Vendedor A')", [otherSeller, other, seller, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'vendedor'),($3,$4,'vendedor')", [other, otherSeller, company, seller]);
  await db.exec("grant select, insert, update on public.company_permissions, public.permissions to authenticated");
  await expect(as(otherAdmin, () => rows("update permissions set can_view=true where role='vendedor' and resource='financial_entries' returning id"))).resolves.toEqual([]);
  await as(otherAdmin, () => rows("insert into company_permissions(company_id,role,resource,can_view) values($1,'vendedor','financial_entries',true)", [other]));
  expect((await as(otherSeller, () => rows("select has_table_access('financial_entries','select') ok")))[0].ok).toBe(true);
  expect((await as(seller, () => rows("select has_table_access('financial_entries','select') ok")))[0].ok).toBe(false);
});
