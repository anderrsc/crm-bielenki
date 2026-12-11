import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// QA-013: abrir o link público grava um registro de acesso (no máximo um a cada 10 minutos por link), e link revogado não grava.
let db: PGlite, company: string, link: string;
const user = "00000000-0000-4000-8000-0000000007db";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const token = "t".repeat(48);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'qr@test.invalid')", [user]);
  company = (await row("select bootstrap_company('QR',null,$1) id", [user])).id;
  const client = (await row("insert into clients(company_id,name) values($1,'C') returning id", [company])).id;
  const type = (await row("select id from sale_types where company_id=$1 limit 1", [company])).id;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,'V-QR',$2,$3,100) returning id", [company, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,'P-QR',$2,$3,$4) returning id", [company, sale, client, type])).id;
  link = (await row("insert into os_qr_links(company_id,order_id,kind,token) values($1,$2,'fabrica',$3) returning id", [company, order, token])).id;
});
afterAll(async () => { await db?.close(); });

test("o acesso é registrado uma vez por janela de 10 minutos", async () => {
  await db.query("select os_qr_log_access($1)", [token]);
  await db.query("select os_qr_log_access($1)", [token]);
  expect((await row("select count(*)::int n from os_qr_access where link_id=$1", [link])).n).toBe(1);
  await db.query("update os_qr_access set accessed_at = now() - interval '11 minutes' where link_id=$1", [link]);
  await db.query("select os_qr_log_access($1)", [token]);
  expect((await row("select count(*)::int n from os_qr_access where link_id=$1", [link])).n).toBe(2);
});

test("link revogado ou desconhecido não registra nada", async () => {
  await db.query("select os_qr_log_access($1)", ["x".repeat(48)]);
  await db.query("update os_qr_links set revoked_at = now() where id=$1", [link]);
  await db.query("update os_qr_access set accessed_at = now() - interval '1 hour' where link_id=$1", [link]);
  await db.query("select os_qr_log_access($1)", [token]);
  expect((await row("select count(*)::int n from os_qr_access where link_id=$1", [link])).n).toBe(2);
});
