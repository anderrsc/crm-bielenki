import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// QA-014: conta tem tipo; as que já existiam ficam "a classificar" e só tipos válidos entram.
let db: PGlite, company: string;
const user = "00000000-0000-4000-8000-0000000007dc";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'contas@test.invalid')", [user]);
  company = (await row("select bootstrap_company('Contas',null,$1) id", [user])).id;
});
afterAll(async () => { await db?.close(); });

test("conta nova sem tipo fica a classificar; tipo inválido é recusado", async () => {
  const id = (await row("insert into receiving_accounts(company_id,name) values($1,'Conta X') returning id", [company])).id;
  expect((await row("select kind from receiving_accounts where id=$1", [id])).kind).toBe("a_classificar");
  await db.query("update receiving_accounts set kind='banco' where id=$1", [id]);
  expect((await row("select kind from receiving_accounts where id=$1", [id])).kind).toBe("banco");
  await expect(db.query("update receiving_accounts set kind='qualquer' where id=$1", [id])).rejects.toThrow();
});
