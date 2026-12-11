import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// CRM-017: mudar o saldo inicial da conta grava no histórico quem mudou e de quanto para quanto.
let db: PGlite, company: string, account: string;
const user = "00000000-0000-4000-8000-0000000007dd";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const logs = async () => (await db.query<Record<string, any>>("select summary, profile_id, old_data, new_data from audit_logs where record_id=$1 and summary like 'Saldo inicial%' order by id", [account])).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'saldo@test.invalid')", [user]);
  company = (await row("select bootstrap_company('Saldo',null,$1) id", [user])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  account = (await row("insert into receiving_accounts(company_id,name,kind) values($1,'Sicoob','banco') returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("alterar saldo inicial grava histórico; outras alterações não", async () => {
  await db.query("update receiving_accounts set name='Sicoob PJ' where id=$1", [account]);
  expect(await logs()).toHaveLength(0);
  await db.query("update receiving_accounts set opening_balance=1500, opening_date='2026-12-01' where id=$1", [account]);
  const [l] = await logs();
  expect(l.summary).toMatch(/Saldo inicial de Sicoob PJ: 0,00 → 1\.500,00|Saldo inicial de Sicoob PJ: 0\.00 → 1,500\.00/);
  expect(l.profile_id).toBe(user);
  expect(Number(l.old_data.opening_balance)).toBe(0); expect(Number(l.new_data.opening_balance)).toBe(1500);
  await db.query("update receiving_accounts set opening_balance=1500, opening_date='2026-12-01' where id=$1", [account]);
  expect(await logs()).toHaveLength(1);
});
