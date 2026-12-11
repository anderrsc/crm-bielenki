// QA-002: subtotal, desconto, frete e total da proposta fecham centavo a centavo; desconto maior que o subtotal é barrado.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

let db: PGlite;
let company: string, client: string;
const admin = '00000000-0000-4000-8000-000000000014';
async function first(sql: string, params: unknown[] = []) { return (await db.query<Record<string, any>>(sql, params)).rows[0]; }
async function actAs(id: string) { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); }
const make = (discount: number, freight: number, price = 1500) => db.query<{ id: string }>('select create_gutter_quote($1::jsonb) id', [JSON.stringify({
  client_id: client, discount, freight, notes: '',
  items: [{ product: 'Calha de Beiral', category: 'Calhas', thickness: '0.50 mm', cut: '200', quantity: 1, meters: 1, color: 'Aluminio Natural', unit_price: price }] })]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'totais@test.invalid')", [admin]);
  await actAs(admin);
  company = (await first("select bootstrap_company('Totais',null,$1) id", [admin])).id;
  client = (await first("insert into clients(company_id,name) values($1,'Cliente Totais') returning id", [company])).id;
});
beforeEach(async () => { await db.exec('begin'); await actAs(admin); });
afterEach(async () => { await db.exec('rollback'); });
afterAll(async () => { if (db) await db.close(); });

describe('totais da proposta (QA-002)', () => {
  test('subtotal 1.500 − desconto 200 + frete 100 = total 1.400', async () => {
    const id = (await make(200, 100)).rows[0].id;
    const q = await first('select subtotal::float s, discount::float d, freight::float f, total::float t from quotes where id=$1', [id]);
    expect(q).toEqual({ s: 1500, d: 200, f: 100, t: 1400 });
  });

  test('o subtotal é a soma dos itens gravados', async () => {
    const id = (await make(0, 0, 1234.56)).rows[0].id;
    const q = await first('select subtotal::float s, (select sum(total)::float from gutter_quote_items i join gutter_quotes g on g.id=i.gutter_quote_id where g.quote_id=quotes.id) itens from quotes where id=$1', [id]);
    expect(q.s).toBe(1234.56);
    expect(q.itens).toBe(1234.56);
  });

  test('desconto maior que o subtotal é barrado, não vira total negativo', async () => {
    await expect(make(1600, 0)).rejects.toThrow(/desconto/i);
  });
});
