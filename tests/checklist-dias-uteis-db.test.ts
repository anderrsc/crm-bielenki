import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// CRM-020: prazo em dias úteis, pulando fim de semana e feriado.
let db: PGlite;
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const addDays = async (from: string, n: number) => new Date((await row("select add_business_days($1::date,$2) d", [from, n])).d).toISOString().slice(0, 10);

beforeAll(async () => { db = await createTestDatabase(); });
afterAll(async () => { await db?.close(); });

test("pula sábado e domingo", async () => {
  expect(await addDays("2026-12-11", 1)).toBe("2026-12-14"); // sexta -> segunda
  expect(await addDays("2026-12-11", 5)).toBe("2026-12-18");
  expect(await addDays("2026-12-14", 0)).toBe("2026-12-14");
});
test("pula feriado nacional e o de Jaraguá do Sul", async () => {
  expect(await addDays("2026-12-24", 1)).toBe("2026-12-28"); // 25/12 é Natal
  expect(await addDays("2026-07-24", 1)).toBe("2026-07-27"); // 25/07 sábado de aniversário já cai no fim de semana
  expect(await addDays("2026-11-19", 1)).toBe("2026-11-23"); // 20/11 Consciência Negra
  expect(await addDays("2026-02-13", 1)).toBe("2026-02-18"); // Carnaval
});
test("o checklist gerado como hoje+N passa a contar dias úteis", async () => {
  const user = "00000000-0000-4000-8000-0000000007de";
  await db.query("insert into auth.users(id,email) values($1,'dias@test.invalid')", [user]);
  const company = (await row("select bootstrap_company('Dias',null,$1) id", [user])).id;
  const client = (await row("insert into clients(company_id,name) values($1,'C') returning id", [company])).id;
  const type = (await row("select id from sale_types where company_id=$1 limit 1", [company])).id;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,'V-DU',$2,$3,10) returning id", [company, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,'P-DU',$2,$3,$4) returning id", [company, sale, client, type])).id;
  const ck = (await row("select id from order_checklists where order_id=$1 limit 1", [order]))?.id
    ?? (await row("insert into order_checklists(company_id,order_id,name) values($1,$2,'Teste') returning id", [company, order])).id;
  const item = (await row("insert into order_checklist_items(company_id,checklist_id,order_id,title,due_date,required,sort_order) values($1,$2,$3,'Teste',current_date + 7,true,9) returning due_date", [company, ck, order])).due_date;
  const expected = (await row("select add_business_days(current_date, 7) d")).d;
  expect(new Date(item).toISOString().slice(0, 10)).toBe(new Date(expected).toISOString().slice(0, 10));
});
