// QA-009: aprovar duas vezes não duplica nada, e reaprovar depois de reverter gera código novo (nunca reaproveita).
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

let db: PGlite, company: string, client: string;
const admin = '00000000-0000-4000-8000-000000000019';
async function rows(sql: string, params: unknown[] = []) { return (await db.query<Record<string, any>>(sql, params)).rows; }
async function first(sql: string, params: unknown[] = []) { return (await rows(sql, params))[0]; }

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'idem@test.invalid')", [admin]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  company = (await first("select bootstrap_company('Idem',null,$1) id", [admin])).id;
  client = (await first("insert into clients(company_id,name) values($1,'Cliente Idem') returning id", [company])).id;
});
afterAll(async () => { if (db) await db.close(); });

async function newQuote() {
  return (await first('select create_gutter_quote($1::jsonb) id', [JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: [{ product: 'Calha de Beiral', category: 'Calhas', thickness: '0.50 mm', cut: '200', quantity: 1, meters: 1, color: 'Aluminio Natural', unit_price: 100 }] })])).id as string;
}
const approve = async (q: string) => (await first('select approve_quote($1, null, true) id', [q])).id as string;
const counts = async (q: string) => first(`select (select count(*)::int from sales where id=(select sale_id from quotes where id=$1)) sales,
  (select count(*)::int from orders where sale_id=(select sale_id from quotes where id=$1)) orders,
  (select count(*)::int from financial_entries where sale_id=(select sale_id from quotes where id=$1) and status<>'cancelado') entries`, [q]);

test('clique duplo ou nova tentativa na aprovação devolve a mesma venda e não duplica pedido nem financeiro', async () => {
  await db.query("select set_config('app.pular_travas_aprovacao','on',false)");
  const q = await newQuote();
  const a = await approve(q), b = await approve(q), c = await approve(q);
  expect(b).toBe(a); expect(c).toBe(a);
  expect(await counts(q)).toEqual({ sales: 1, orders: 1, entries: 1 });
});

test('reverter e aprovar de novo gera pedido com código novo e a venda continua ligada ao mesmo orçamento', async () => {
  await db.query("select set_config('app.pular_travas_aprovacao','on',false)");
  const q = await newQuote();
  const sale1 = await approve(q);
  const first1 = await first('select s.sale_number, o.order_number from sales s join orders o on o.sale_id=s.id where s.id=$1', [sale1]);
  await db.query('select revert_quote_approval($1)', [q]);
  const sale2 = await approve(q);
  const second = await first('select s.sale_number, o.order_number from sales s join orders o on o.sale_id=s.id where s.id=$1', [sale2]);
  expect(second.order_number).not.toBe(first1.order_number);
  // A venda segue o número do orçamento (vínculo inequívoco); só o pedido ganha código novo.
  expect(second.sale_number).toBe(first1.sale_number);
  expect(await counts(q)).toEqual({ sales: 1, orders: 1, entries: 1 });
});
