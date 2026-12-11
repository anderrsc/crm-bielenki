// CRM-008: a OP completa vem de um lugar só (production_order_sheet), sem preço, e só para a empresa da OP.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

let db: PGlite;
let company: string, client: string, location: string, coilCategory: string;
const admin = '00000000-0000-4000-8000-000000000011';
async function rows(sql: string, params: unknown[] = []) { return (await db.query<Record<string, any>>(sql, params)).rows; }
async function first(sql: string, params: unknown[] = []) { return (await rows(sql, params))[0]; }
async function actAs(id: string) { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); }
const num = (v: unknown) => Number(v ?? 0);

type Item = { product: string; thickness: string; cut: string; quantity: number; meters: number; color?: string; category?: string };
const beiral = (cut = '200', meters = 5, thickness = '0.50 mm'): Item => ({ product: 'Calha de Beiral', category: 'Calhas', thickness, cut, quantity: 2, meters });

async function coil(name: string, kg: number) {
  const m = (await first("insert into materials(company_id,category_id,name,unit) values($1,$2,$3,'kg') returning id", [company, coilCategory, name])).id as string;
  if (kg) await db.query("insert into stock_movements(company_id,material_id,location_id,movement_type,quantity) values($1,$2,$3,'entrada',$4)", [company, m, location, kg]);
  return m;
}
async function approved(items: Item[], extra?: (quote: string) => Promise<void>) {
  const quote = (await first('select create_gutter_quote($1::jsonb) id', [JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: items.map(i => ({ color: 'Aluminio Natural', unit_price: 10, ...i })) })])).id as string;
  if (extra) await extra(quote);
  const sale = (await first('select approve_quote($1) id', [quote])).id as string;
  await db.exec('set constraints all immediate'); // a reserva é um gatilho do fim da transação
  const order = (await first('select id from orders where sale_id=$1', [sale])).id as string;
  const op = (await first('select id from production_orders where order_id=$1', [order])).id as string;
  return { quote, sale, order, op };
}
async function releaseCut(order: string) {
  await db.query("insert into factory_sheets(order_id,company_id,support_type,screws,paint_notes) values($1,$2,'Grande','Inox','conforme pedido') on conflict (order_id) do nothing", [order, company]);
  await db.query("update orders set op_stage='liberado_corte' where id=$1", [order]);
}
async function cut(order: string, op: string) {
  await releaseCut(order);
  while (num((await first('select current_step from production_orders where id=$1', [op])).current_step) < 3) await db.query('select advance_production_step($1)', [op]);
}




beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant usage,select on all sequences in schema public to authenticated;`);
  await db.query("insert into auth.users(id,email) values($1,'estoque@test.invalid')", [admin]);
  await actAs(admin);
  company = (await first("select bootstrap_company('Estoque',null,$1) id", [admin])).id;
  client = (await first("insert into clients(company_id,name) values($1,'Cliente Estoque') returning id", [company])).id;
  location = (await first('select id from stock_locations where company_id=$1 limit 1', [company])).id;
  coilCategory = (await first("insert into material_categories(company_id,name) values($1,'Alumínio bobina') returning id", [company])).id;
});
beforeEach(async () => { await db.exec('begin'); await actAs(admin); });
afterEach(async () => { await db.exec('rollback'); });
afterAll(async () => { if (db) await db.close(); });


describe('OP completa (CRM-008)', () => {
  test('junta cliente, pedido, prazo, itens, plano de corte com a bobina reservada e etapas, sem preço', async () => {
    const b200 = await coil('BOB NAT 200X0,5 LIGA 1100-H14', 100);
    const { order, op } = await approved([beiral('200', 5)], async (quote) => {
      await db.query("update quotes set production_deadline='2026-12-20' where id=$1", [quote]);
    });
    await cut(order, op);
    const s = (await first('select production_order_sheet($1) s', [op])).s;
    expect(s.op.number).toMatch(/^OP-/);
    expect(s.order.id).toBe(order);
    expect(s.client.name).toBe('Cliente Estoque');
    expect(s.quote.production_deadline).toBe('2026-12-20');
    expect(s.items.length).toBeGreaterThan(0);
    expect(s.cuts).toHaveLength(1);
    expect(s.cuts[0]).toMatchObject({ product: 'Calha de Beiral', cut: '200', pieces: 2, coil: 'BOB NAT 200X0,5 LIGA 1100-H14', status: 'consumida' });
    expect(num(s.cuts[0].meters)).toBe(10);
    expect(num(s.cuts[0].length_m)).toBe(5);
    expect(s.steps.map((x: any) => x.step)).toEqual([1, 2]);
    expect(JSON.stringify(s)).not.toMatch(/price|cost|unit_price|total/i);
    expect(b200).toBeTruthy();
  });

  test('outra empresa não lê a OP, e anon não executa a função', async () => {
    const { op } = await approved([beiral('200', 1)]);
    const other = '00000000-0000-4000-8000-000000000099';
    await db.query("insert into auth.users(id,email) values($1,'outra@test.invalid')", [other]);
    await actAs(other);
    await first("select bootstrap_company('Outra',null,$1) id", [other]);
    expect((await first('select production_order_sheet($1) s', [op])).s).toBeNull();
    expect((await first("select has_function_privilege('anon','public.production_order_sheet(uuid)','execute') ok")).ok).toBe(false);
  });

  test('quem não vê o estoque recebe a OP sem a bobina reservada', async () => {
    await coil('BOB NAT 200X0,5', 100);
    const { op } = await approved([beiral('200', 5)]);
    expect((await first('select production_order_sheet($1) s', [op])).s.cuts[0].coil).toBe('BOB NAT 200X0,5');
    await db.query("delete from user_roles where profile_id=$1", [admin]);
    await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'producao')", [company, admin]);
    await db.query("insert into company_permissions(company_id,role,resource,can_view,can_create,can_update,can_delete) values($1,'producao','stock_movements',false,false,false,false) on conflict (company_id,role,resource) do update set can_view=false", [company]);
    const s = (await first('select production_order_sheet($1) s', [op])).s;
    expect(s).not.toBeNull();
    expect(s.cuts[0]).toMatchObject({ product: 'Calha de Beiral', pieces: 2, coil: null, kg: null, status: null });
    expect(s.other_reserved).toEqual([]);
  });

  test('OP inexistente devolve null', async () => {
    expect((await first("select production_order_sheet('00000000-0000-4000-8000-0000000000ff') s")).s).toBeNull();
  });
});
