import { beforeAll, afterAll, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

const MIGRATION = '20261211100000_obras_do_cliente.sql';
const migration = readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8');
const owner = '00000000-0000-4000-8000-000000000ab1';
let db: PGlite, company: string, client: string;
const row = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, any>>(sql, args)).rows[0];

beforeAll(async () => {
  db = await createTestDatabase({ before: MIGRATION });
  await db.query("insert into auth.users(id,email) values($1,'obras@test.invalid')", [owner]);
  company = (await row("select bootstrap_company('Obras',null,$1) id", [owner])).id;
  client = (await row("insert into clients(company_id,name,address) values($1,'Construtora Silva','Rua Principal, 10') returning id", [company])).id;
  await db.exec(migration);
  await db.exec(migration); // pode rodar de novo
});
afterAll(async () => { await db?.close(); });

test('o cliente guarda várias obras e o endereço principal não muda', async () => {
  for (const [name, address] of [['Residencial Aurora', 'Rua A, 1'], ['Casa do Sr. João', 'Rua B, 2']])
    await db.query('insert into client_sites(company_id,client_id,name,address,postal_code) values($1,$2,$3,$4,$5)', [company, client, name, address, '89250000']);
  expect((await row('select count(*)::int n from client_sites where client_id=$1', [client])).n).toBe(2);
  expect((await row('select address from clients where id=$1', [client])).address).toBe('Rua Principal, 10');
});

test('obra sem nome ou com CEP errado é recusada', async () => {
  await expect(db.query("insert into client_sites(company_id,client_id,name) values($1,$2,'  ')", [company, client])).rejects.toThrow();
  await expect(db.query("insert into client_sites(company_id,client_id,name,postal_code) values($1,$2,'X','123')", [company, client])).rejects.toThrow();
});

test('apagar o cliente leva as obras junto', async () => {
  const other = (await row("insert into clients(company_id,name) values($1,'Outro') returning id", [company])).id;
  await db.query("insert into client_sites(company_id,client_id,name) values($1,$2,'Obra X')", [company, other]);
  await db.query('delete from clients where id=$1', [other]);
  expect((await row('select count(*)::int n from client_sites where client_id=$1', [other])).n).toBe(0);
});
