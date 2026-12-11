// QA-001: o plano de pagamento combinado no orçamento é o que a aprovação grava no financeiro.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

let db: PGlite;
let company: string, client: string;
const admin = '00000000-0000-4000-8000-000000000013';
async function rows(sql: string, params: unknown[] = []) { return (await db.query<Record<string, any>>(sql, params)).rows; }
async function first(sql: string, params: unknown[] = []) { return (await rows(sql, params))[0]; }
async function actAs(id: string) { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); }
const day = (v: unknown) => new Date(v as string).toISOString().slice(0, 10);

type Plan = { total: number; method?: string; entryPercent?: number | null; entryDue?: string; parts?: number | null; firstDue?: string };
async function quoteWith(p: Plan) {
  const quote = (await first('select create_gutter_quote($1::jsonb) id', [JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: [{ product: 'Calha de Beiral', category: 'Calhas', thickness: '0.50 mm', cut: '200', quantity: 1, meters: 1, color: 'Aluminio Natural', unit_price: p.total }] })])).id as string;
  await db.query('update quotes set payment_method=$2, entry_percent=$3, entry_due_date=$4, installments_count=$5, first_due_date=$6 where id=$1',
    [quote, p.method ?? 'pix', p.entryPercent ?? null, p.entryDue ?? null, p.parts ?? null, p.firstDue ?? null]);
  expect(Number((await first('select total::float t from quotes where id=$1', [quote])).t)).toBe(p.total);
  return quote;
}
async function approve(quote: string) {
  await db.query("select set_config('app.pular_travas_aprovacao','on',false)");
  const sale = (await first('select approve_quote($1, null, true) id', [quote])).id as string;
  await db.exec('set constraints all immediate');
  return sale;
}
async function receivables(sale: string) {
  return rows(`select e.id entry, e.total_amount::float entry_total, i.installment_number n, i.amount::float amount, i.due_date, i.is_entry
                 from financial_entries e left join financial_installments i on i.financial_entry_id = e.id
                where e.sale_id=$1 and e.entry_type='receber' and e.origin='venda' and e.status<>'cancelado' order by i.installment_number`, [sale]);
}
const view = (r: Record<string, any>[]) => r.map(x => [x.amount, day(x.due_date), !!x.is_entry]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'plano@test.invalid')", [admin]);
  await actAs(admin);
  company = (await first("select bootstrap_company('Plano',null,$1) id", [admin])).id;
  client = (await first("insert into clients(company_id,name) values($1,'Cliente Plano') returning id", [company])).id;
});
beforeEach(async () => { await db.exec('begin'); await actAs(admin); });
afterEach(async () => { await db.exec('rollback'); });
afterAll(async () => { if (db) await db.close(); });

describe('plano de pagamento na aprovação (QA-001)', () => {
  test('R$ 1.400, entrada 50% + 2 parcelas: 700 / 350 / 350 nos vencimentos combinados', async () => {
    const sale = await approve(await quoteWith({ total: 1400, entryPercent: 50, entryDue: '2026-12-20', parts: 2, firstDue: '2027-01-20' }));
    const r = await receivables(sale);
    expect(new Set(r.map(x => x.entry)).size).toBe(1);
    expect(r[0].entry_total).toBe(1400);
    expect(view(r)).toEqual([[700, '2026-12-20', true], [350, '2027-01-20', false], [350, '2027-02-20', false]]);
  });

  test('à vista (entrada 100%): uma parcela só, com o total', async () => {
    const sale = await approve(await quoteWith({ total: 1400, entryPercent: 100, entryDue: '2026-12-20' }));
    expect(view(await receivables(sale))).toEqual([[1400, '2026-12-20', true]]);
  });

  test('só parcelas (sem entrada)', async () => {
    const sale = await approve(await quoteWith({ total: 900, entryPercent: 0, parts: 3, firstDue: '2027-01-10' }));
    expect(view(await receivables(sale))).toEqual([[300, '2027-01-10', false], [300, '2027-02-10', false], [300, '2027-03-10', false]]);
  });

  test('só entrada + 1 parcela do saldo', async () => {
    const sale = await approve(await quoteWith({ total: 1000, entryPercent: 30, entryDue: '2026-12-15', parts: 1, firstDue: '2027-01-15' }));
    expect(view(await receivables(sale))).toEqual([[300, '2026-12-15', true], [700, '2027-01-15', false]]);
  });

  test('arredondamento: a soma é sempre o total e a diferença cai na última parcela', async () => {
    const sale = await approve(await quoteWith({ total: 1000, entryPercent: 0, parts: 3, firstDue: '2027-01-10' }));
    const r = await receivables(sale);
    expect(r.map(x => x.amount)).toEqual([333.33, 333.33, 333.34]);
    expect(Math.round(r.reduce((s, x) => s + x.amount, 0) * 100)).toBe(100000);
  });

  test('reverter e reaprovar não duplica contas nem reaproveita o número do pedido', async () => {
    const quote = await quoteWith({ total: 1400, entryPercent: 50, entryDue: '2026-12-20', parts: 2, firstDue: '2027-01-20' });
    const sale = await approve(quote);
    const order1 = (await first('select order_number from orders where sale_id=$1', [sale])).order_number;
    await db.query('select revert_quote_approval($1)', [quote]);
    expect((await receivables(sale)).length).toBe(0);
    const sale2 = await approve(quote);
    const r = await receivables(sale2);
    expect(new Set(r.map(x => x.entry)).size).toBe(1);
    expect(view(r)).toEqual([[700, '2026-12-20', true], [350, '2027-01-20', false], [350, '2027-02-20', false]]);
    const orders2 = (await rows("select order_number from orders where sale_id=$1 and operational_status<>'cancelado'", [sale2])).map(o => o.order_number);
    expect(orders2.length).toBe(1);
    expect(orders2).not.toContain(order1);
  });
});
