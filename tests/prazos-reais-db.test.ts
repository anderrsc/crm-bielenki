// CRM-012: o prazo de produção do orçamento vira a data da ordem de produção (planned_end) e acompanha mudanças.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

let db: PGlite;
let company: string, client: string;
const admin = '00000000-0000-4000-8000-000000000012';
async function rows(sql: string, params: unknown[] = []) { return (await db.query<Record<string, any>>(sql, params)).rows; }
async function first(sql: string, params: unknown[] = []) { return (await rows(sql, params))[0]; }
async function actAs(id: string) { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); }
const day = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : null);

async function approved(deadline: string | null) {
  const quote = (await first('select create_gutter_quote($1::jsonb) id', [JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: [{ product: 'Calha de Beiral', category: 'Calhas', thickness: '0.50 mm', cut: '200', quantity: 2, meters: 5, color: 'Aluminio Natural', unit_price: 10 }] })])).id as string;
  if (deadline) await db.query('update quotes set production_deadline=$2 where id=$1', [quote, deadline]);
  const sale = (await first('select approve_quote($1) id', [quote])).id as string;
  await db.exec('set constraints all immediate');
  const order = (await first('select id from orders where sale_id=$1', [sale])).id as string;
  const op = (await first('select id from production_orders where order_id=$1', [order])).id as string;
  return { quote, sale, order, op };
}
const planned = async (op: string) => day((await first('select planned_end from production_orders where id=$1', [op])).planned_end);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'prazos@test.invalid')", [admin]);
  await actAs(admin);
  company = (await first("select bootstrap_company('Prazos',null,$1) id", [admin])).id;
  client = (await first("insert into clients(company_id,name) values($1,'Cliente Prazos') returning id", [company])).id;
});
beforeEach(async () => { await db.exec('begin'); await actAs(admin); });
afterEach(async () => { await db.exec('rollback'); });
afterAll(async () => { if (db) await db.close(); });

describe('prazo real da ordem de produção (CRM-012)', () => {
  test('a OP nasce com o prazo de produção do orçamento aprovado', async () => {
    const { op } = await approved('2026-12-30');
    expect(await planned(op)).toBe('2026-12-30');
  });

  test('sem prazo no orçamento, a OP fica sem data (não inventa)', async () => {
    const { op } = await approved(null);
    expect(await planned(op)).toBeNull();
  });

  test('mudar o prazo do orçamento move a OP aberta que seguia o prazo antigo', async () => {
    const { quote, op } = await approved('2026-12-30');
    await db.query("update quotes set production_deadline='2027-01-10' where id=$1", [quote]);
    expect(await planned(op)).toBe('2027-01-10');
  });

  test('data ajustada à mão na OP não é sobrescrita', async () => {
    const { quote, op } = await approved('2026-12-30');
    await db.query("update production_orders set planned_end='2026-12-22' where id=$1", [op]);
    await db.query("update quotes set production_deadline='2027-01-10' where id=$1", [quote]);
    expect(await planned(op)).toBe('2026-12-22');
  });

  test('OP sem data recebe o prazo quando o orçamento passa a ter um', async () => {
    const { quote, op } = await approved(null);
    await db.query("update quotes set production_deadline='2027-01-15' where id=$1", [quote]);
    expect(await planned(op)).toBe('2027-01-15');
  });

  test('OP cancelada ou finalizada não muda de prazo', async () => {
    const { quote, op } = await approved('2026-12-30');
    await db.query("update production_orders set status='cancelado' where id=$1", [op]);
    await db.query("update quotes set production_deadline='2027-01-10' where id=$1", [quote]);
    expect(await planned(op)).toBe('2026-12-30');
  });
});
