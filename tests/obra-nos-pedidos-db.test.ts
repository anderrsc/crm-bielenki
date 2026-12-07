import { beforeAll, afterAll, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

const MIGRATION = '20261211110000_obra_nos_pedidos.sql';
const migration = readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8');
const owner = '00000000-0000-4000-8000-000000000ac1';
let db: PGlite, company: string, client: string, type: string, site: string, seq = 0;
const row = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, any>>(sql, args)).rows[0];

/** Venda + pedido (e orçamento ligado à venda), com ou sem obra no orçamento. */
async function order(withSite: boolean) {
  seq++;
  const sale = (await row('insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,0) returning id', [company, `VEN-S${seq}`, client, type])).id;
  const quote = (await row('insert into quotes(company_id,quote_number,client_id,sale_type_id,client_site_id) values($1,$2,$3,$4,$5) returning id', [company, `ORC-S${seq}`, client, type, withSite ? site : null])).id;
  await db.query('update quotes set sale_id=$1 where id=$2', [sale, quote]);
  const o = (await row('insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id', [company, `PED-S${seq}`, sale, client, type])).id;
  return { sale, quote, order: o };
}
const event = (o: string, address: string | null) => row(
  "insert into operational_events(company_id,event_type,title,client_id,order_id,starts_at,address,status) values($1,'instalacao','Instalação',$2,$3,now(),$4,'agendado') returning address", [company, client, o, address]);

beforeAll(async () => {
  db = await createTestDatabase({ before: MIGRATION });
  await db.query("insert into auth.users(id,email) values($1,'obra@test.invalid')", [owner]);
  company = (await row("select bootstrap_company('Obra',null,$1) id", [owner])).id;
  client = (await row("insert into clients(company_id,name,address,neighborhood,city,state) values($1,'Construtora Silva','Rua Principal, 10','Centro','Jaraguá do Sul','SC') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 limit 1", [company])).id;
  await db.exec(migration);
  await db.exec(migration); // pode rodar de novo
  site = (await row("insert into client_sites(company_id,client_id,name,address,neighborhood,city,state) values($1,$2,'Residencial Aurora','Rua A, 1','Vila Nova','Guaramirim','SC') returning id", [company, client])).id;
});
afterAll(async () => { await db?.close(); });

test('pedido herda a obra do orçamento; sem obra, nada muda', async () => {
  expect((await row('select client_site_id s from orders where id=$1', [(await order(true)).order])).s).toBe(site);
  expect((await row('select client_site_id s from orders where id=$1', [(await order(false)).order])).s).toBeNull();
});

test('obra escolhida depois no orçamento chega ao pedido que ainda não tinha obra', async () => {
  const x = await order(false);
  await db.query('update quotes set client_site_id=$1 where id=$2', [site, x.quote]);
  expect((await row('select client_site_id s from orders where id=$1', [x.order])).s).toBe(site);
});

test('compromisso do pedido nasce com o endereço da obra; o digitado fica', async () => {
  const x = await order(true);
  expect((await event(x.order, null)).address).toBe('Rua A, 1, Vila Nova, Guaramirim/SC');
  expect((await event(x.order, 'Rua Principal, 10, Centro, Jaraguá do Sul')).address).toBe('Rua A, 1, Vila Nova, Guaramirim/SC');
  expect((await event(x.order, 'Rua da Esquina, 99')).address).toBe('Rua da Esquina, 99');
  const plain = await order(false);
  expect((await event(plain.order, null)).address).toBeNull();
});

test('pendências e OS de instalação mostram a obra', async () => {
  const x = await order(true), y = await order(false);
  await db.query("update orders set op_stage='aguardando_medicao' where id in ($1,$2)", [x.order, y.order]).catch(() => {});
  const state = async (id: string) => (await row('select crm_private.install_state($1,null,false) s', [id])).s.client.address;
  expect(await state(x.order)).toBe('Rua A, 1, Vila Nova, Guaramirim/SC');
  expect(await state(y.order)).toBe('Rua Principal, 10, Centro, Jaraguá do Sul/SC');
});

test('apagar a obra não apaga quem a usava', async () => {
  const x = await order(true);
  await db.query('delete from client_sites where id=$1', [site]);
  expect((await row('select client_site_id s from orders where id=$1', [x.order])).s).toBeNull();
  expect((await row('select count(*)::int n from quotes where id=$1', [x.quote])).n).toBe(1);
});

test('as visões do sistema (quem consulta é o usuário logado) podem usar a função da obra', async () => {
  expect((await row("select has_function_privilege('authenticated','crm_private.site_line(uuid)','execute') ok")).ok).toBe(true);
  expect((await row("select has_function_privilege('anon','crm_private.site_line(uuid)','execute') ok")).ok).toBe(false);
});
