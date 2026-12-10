// CRM-007: a forma de pagamento é uma escolha só (quotes.payment_method), e a padrão da empresa já vem escolhida.
import { beforeAll, afterAll, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

const manager = '00000000-0000-4000-8000-000000000e07';
let db: PGlite, company: string, client: string, type: string, seq = 0;
const row = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, any>>(sql, args)).rows[0];
const save = (values: Record<string, string>) => db.query('select save_system_texts($1::jsonb)', [JSON.stringify(values)]);
const bare = (extra = '') => row(`insert into quotes(company_id,quote_number,client_id,sale_type_id${extra ? ',payment_method' : ''}) values($1,$2,$3,$4${extra ? ',$5' : ''}) returning payment_method`,
  extra ? [company, `ORC-P${++seq}`, client, type, extra] : [company, `ORC-P${++seq}`, client, type]);
const gutter = async () => { const id = (await row('select create_gutter_quote($1::jsonb) id', [JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: [{ product: 'Calha de Beiral', thickness: '0.50 mm', cut: '300', color: 'Aluminio Natural', quantity: 1, meters: 2, unit_price: 50 }] })])).id; return (await row('select payment_method from quotes where id=$1', [id])).payment_method; };

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'pagamento@test.invalid')", [manager]);
  company = (await row("select bootstrap_company('Pagamento',null,$1) id", [manager])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Pagamento','47999990777') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
});
afterAll(async () => { await db?.close(); });

test('sem forma padrão, o orçamento novo sai sem forma escolhida', async () => {
  expect((await bare()).payment_method).toBeNull();
  expect(await gutter()).toBeNull();
});

test('com uma forma padrão, o orçamento novo já sai com ela; a escolhida no orçamento vale', async () => {
  await save({ formas_pagamento: 'pix' });
  expect((await bare()).payment_method).toBe('pix');
  expect(await gutter()).toBe('pix');
  expect((await bare('cheque')).payment_method).toBe('cheque');
  await save({ formas_pagamento: 'transferencia' });
  expect((await bare()).payment_method).toBe('transferencia');
});

test('padrão antigo com várias marcadas não escolhe nenhuma', async () => {
  await save({ formas_pagamento: 'pix,dinheiro' });
  expect((await bare()).payment_method).toBeNull();
  await save({ formas_pagamento: '' });
  expect((await bare()).payment_method).toBeNull();
});

test('orçamento novo de qualquer origem mostra o valor unitário por padrão (ocultar é escolha do orçamento)', async () => {
  const id = (await row('select create_window_quote($1::jsonb) id', [JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: [{ product: 'Janela', thickness: '0.50 mm', cut: '200', color: 'Branco', measurements: '1200 x 1000', quantity: 1, meters: 2, unit_price: 100 }] })])).id;
  expect((await row('select hide_unit_prices from quotes where id=$1', [id])).hide_unit_prices).toBe(false);
  expect((await row(`insert into quotes(company_id,quote_number,client_id,sale_type_id) values($1,'ORC-H1',$2,$3) returning hide_unit_prices`, [company, client, type])).hide_unit_prices).toBe(false);
});
