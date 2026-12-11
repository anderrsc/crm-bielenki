// QA-018: ajuste de inventário exige motivo, grava saldo anterior e novo, e o saldo do material fecha com o histórico.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

let db: PGlite, company: string, location: string, material: string;
const admin = '00000000-0000-4000-8000-000000000018';
async function row(sql: string, p: unknown[] = []) { return (await db.query<Record<string, any>>(sql, p)).rows[0]; }

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'inv@test.invalid')", [admin]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  company = (await row("select bootstrap_company('Inv',null,$1) id", [admin])).id;
  location = (await row("insert into stock_locations(company_id,name) values($1,'Galpão') returning id", [company])).id;
  material = (await row("insert into materials(company_id,name,unit) values($1,'Parafuso','un') returning id", [company])).id;
  await db.query("insert into stock_movements(company_id,material_id,location_id,movement_type,quantity) values($1,$2,$3,'entrada',100)", [company, material, location]);
});
afterAll(async () => { await db?.close(); });

const adjust = (counted: number, reason: string) => db.query<{ d: string }>('select stock_inventory_adjust($1,$2,$3,$4) d', [material, location, counted, reason]);
const balance = async () => Number((await row("select coalesce(sum(case when movement_type in ('entrada','devolucao','ajuste') then quantity else -abs(quantity) end),0) b from stock_movements where material_id=$1", [material])).b);

test('contagem menor grava ajuste negativo com saldo anterior, novo e motivo', async () => {
  const r = await adjust(92, 'Contagem do mês');
  expect(Number(r.rows[0].d)).toBe(-8);
  expect(await balance()).toBe(92);
  const m = await row("select quantity::float q, notes, created_by from stock_movements where material_id=$1 and movement_type='ajuste'", [material]);
  expect(m.q).toBe(-8); expect(m.notes).toMatch(/saldo de 100 para 92 un\. Motivo: Contagem do mês/); expect(m.created_by).toBe(admin);
});
test('contagem maior soma; igual ao saldo, sem motivo ou negativa são recusadas', async () => {
  await adjust(95, 'Achamos uma caixa');
  expect(await balance()).toBe(95);
  await expect(adjust(95, 'Sem diferença aqui')).rejects.toThrow(/igual ao saldo/);
  await expect(adjust(90, ' ')).rejects.toThrow(/motivo/);
  await expect(adjust(-1, 'Valor negativo')).rejects.toThrow(/zero ou mais/);
  expect(await balance()).toBe(95);
});
