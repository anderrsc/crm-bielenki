// CRM-009/010/011: reserva da bobina na aprovação, baixa no corte (uma vez só), sobra devolvida e saldos por material.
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
const saldo = async (m: string) => first('select fisico::float, reservado::float, disponivel::float, comprar::float from v_estoque_saldos where id=$1', [m]);
const reservas = async (order: string) => rows('select * from stock_reservations where order_id=$1 order by line_key', [order]);
const movimentos = async (order: string) => rows("select movement_type, quantity::float, reverses_movement_id, material_id from stock_movements where order_id=$1 order by created_at, movement_type", [order]);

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

describe('reserva na aprovação (CRM-009)', () => {
  test('reserva a bobina da mesma largura, em kg pela tabela da empresa, sem mexer no físico', async () => {
    const b200 = await coil('BOB NAT 200X0,5 LIGA 1100-H14', 100);
    await coil('BOB NAT 1200X0,5 LIGA 1100-H14', 500);
    const { order } = await approved([beiral('200', 5)]);
    const [r] = await reservas(order);
    expect(r).toMatchObject({ material_id: b200, status: 'ativa', corte_mm: 200 });
    expect(num(r.metros)).toBe(10);
    expect(num(r.kg)).toBeCloseTo(2.71, 3); // 10 m × 0,271 kg/m
    expect(await saldo(b200)).toEqual({ fisico: 100, reservado: 2.71, disponivel: 97.29, comprar: 0 });
    expect(num((await first('select sum(balance) s from v_stock_balance where id=$1', [b200])).s)).toBe(100);
    expect(await movimentos(order)).toEqual([]);
  });

  test('corte sem bobina da mesma largura usa a menor mais larga e pesa só a tira; o kg bate com o custo do alumínio', async () => {
    await coil('BOB NAT 200X0,5', 100);
    const b1200 = await coil('BOB NAT 1200X0,5', 500);
    await db.query('insert into aluminum_cost_settings(company_id,price_per_kg) values($1,30)', [company]);
    const { order } = await approved([beiral('330', 5), beiral('200', 1)]);
    const rs = await reservas(order);
    const r330 = rs.find(r => r.corte_mm === 330)!;
    expect(r330.material_id).toBe(b1200);
    expect(num(r330.kg)).toBeCloseTo(4.48, 3); // 10 m × 0,448
    const custo = await first('select aluminum_kg from order_aluminum_costs where order_id=$1', [order]);
    expect(rs.reduce((s, r) => s + num(r.kg), 0)).toBeCloseTo(num(custo.aluminum_kg), 3);
  });

  test('sem bobina cadastrada a linha fica pendente e entra na lista de bobinas a comprar; a bobina cadastrada depois é usada no corte', async () => {
    const { order, op } = await approved([beiral('300', 5, '1.0mm')]);
    const [r] = await reservas(order);
    expect(r.status).toBe('sem_material');
    expect(r.material_id).toBeNull();
    expect(await first('select espessura_mm::float, corte_mm, pedidos::int from v_bobinas_sem_cadastro where company_id=$1', [company])).toEqual({ espessura_mm: 1, corte_mm: 300, pedidos: 1 });
    const b = await coil('BOB NAT 1200X1,0', 50);
    await cut(order, op);
    const [depois] = await reservas(order);
    expect(depois).toMatchObject({ status: 'consumida', material_id: b });
    expect(num((await saldo(b)).fisico)).toBeCloseTo(50 - num(depois.kg), 3);
  });

  test('cortado sem bobina no cadastro: a pendência é encerrada e a bobina cadastrada depois não paga o corte antigo', async () => {
    const { order, op } = await approved([beiral('300', 5, '1.0mm')]);
    await cut(order, op);
    const [r] = await reservas(order);
    expect(r).toMatchObject({ status: 'liberada', released_reason: 'Cortado sem bobina cadastrada' });
    expect(await rows('select 1 from v_bobinas_sem_cadastro where company_id=$1', [company])).toEqual([]);
    const b = await coil('BOB NAT 1200X1,0', 50);
    await db.query('select advance_production_step($1)', [op]);
    expect((await reservas(order))[0].status).toBe('liberada');
    expect(await saldo(b)).toMatchObject({ fisico: 50, reservado: 0 });
  });

  test('1 mm usa os pesos da empresa do custo do alumínio (bobina de 1.200 mm = 3,30 kg/m)', async () => {
    const b = await coil('BOB NAT 1200X1,0', 50);
    expect(num((await first('select kg_por_metro from materials where id=$1', [b])).kg_por_metro)).toBe(3.3);
    const { order } = await approved([beiral('300', 5, '1.0mm')]);
    expect(num((await reservas(order))[0].kg)).toBeCloseTo(8.25, 3); // 10 m × 0,825
  });

  test('Chapa Lisa reserva pela descrição; aço galvanizado não reserva', async () => {
    await coil('BOB NAT 1200X0,5', 500);
    const { order } = await approved([beiral('200', 5), { ...beiral('300', 5), color: 'Galvanizado Branco' }], async quote => {
      await db.query("insert into quote_items(company_id,quote_id,product,description,unit,quantity,unit_price,requires_production) values($1,$2,'Chapa Lisa','Itens Especiais | Espessura 0.5mm · C/ 300 mm · Comprimento 2,5 m · Cor: Aluminio Natural','peça',2,10,true)", [company, quote]);
    });
    const rs = await reservas(order);
    expect(rs.map(r => [r.produto, r.corte_mm, num(r.metros)]).sort()).toEqual([['Calha de Beiral', 200, 10], ['Chapa Lisa', 300, 5]]);
    expect(num(rs.find(r => r.produto === 'Chapa Lisa')!.kg)).toBeCloseTo(2.03, 3); // 5 m × 0,406
  });

  test('cancelar o pedido libera a reserva; reverter a aprovação apaga a reserva e continua permitido', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const a = await approved([beiral()]);
    await db.query("select order_cancel($1,'cliente desistiu')", [a.order]);
    expect((await reservas(a.order))[0]).toMatchObject({ status: 'liberada', released_reason: 'Pedido cancelado' });
    expect(num((await saldo(b)).reservado)).toBe(0);
    const c = await approved([beiral()]);
    await db.query('select revert_quote_approval($1)', [c.quote]);
    expect(await rows('select 1 from stock_reservations where order_id=$1', [c.order])).toEqual([]);
    expect(num((await saldo(b)).reservado)).toBe(0);
  });

  test('pedido de teste não reserva nem baixa; desmarcar o teste volta a reservar', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const { quote, order, op } = await approved([beiral()]);
    await db.query("select set_test_flag('quote',$1,true)", [quote]);
    expect((await reservas(order))[0].status).toBe('liberada');
    await cut(order, op);
    expect(await movimentos(order)).toEqual([]);
    await db.query("select set_test_flag('quote',$1,false)", [quote]);
    expect((await reservas(order))[0].status).toBe('consumida'); // já passou do corte: baixa na hora
    expect(num((await saldo(b)).fisico)).toBeCloseTo(97.29, 3);
  });
});

describe('baixa no corte e sobra (CRM-010)', () => {
  test('cortar baixa uma vez só; avançar mais etapas não baixa de novo', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const { order, op } = await approved([beiral()]);
    await cut(order, op);
    await db.query('select advance_production_step($1)', [op]);
    const ms = await movimentos(order);
    expect(ms.map(m => [m.movement_type, m.quantity])).toEqual([['baixa_producao', 2.71]]);
    expect(await saldo(b)).toEqual({ fisico: 97.29, reservado: 0, disponivel: 97.29, comprar: 0 });
    const mv = await first("select production_order_id, reservation_id, created_by, notes from stock_movements where order_id=$1", [order]);
    expect(mv.production_order_id).toBe(op);
    expect(mv.created_by).toBe(admin);
    expect(mv.notes).toMatch(/^Corte PED-.*Calha de Beiral — 10 m \(C\/200 mm, 0,5 mm\)/);
  });

  test('voltar para antes do corte desfaz a baixa; cortar de novo baixa de novo, sem dobrar', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const { order, op } = await approved([beiral()]);
    await cut(order, op);
    await db.query("select production_step_back($1,'corte precisa ser refeito')", [op]);
    expect(await saldo(b)).toEqual({ fisico: 100, reservado: 2.71, disponivel: 97.29, comprar: 0 });
    expect((await reservas(order))[0].status).toBe('ativa');
    await cut(order, op);
    expect(await saldo(b)).toEqual({ fisico: 97.29, reservado: 0, disponivel: 97.29, comprar: 0 });
    const ms = await movimentos(order);
    expect(ms.map(m => m.movement_type).sort()).toEqual(['baixa_producao', 'baixa_producao', 'devolucao']);
    expect(ms.filter(m => m.reverses_movement_id).length).toBe(1);
  });

  test('sobra devolvida volta ao estoque com registro e nunca passa do que foi baixado; voltar etapa depois devolve só o resto', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const { order, op } = await approved([beiral()]);
    await db.exec('savepoint antes_do_corte');
    await expect(db.query("select stock_return_leftover($1,$2,1,'sobrou ponta')", [order, b])).rejects.toThrow(/passa do que foi baixado/);
    await db.exec('rollback to savepoint antes_do_corte');
    await cut(order, op);
    expect(num((await first("select stock_return_leftover($1,$2,1,'sobrou ponta') n", [order, b])).n)).toBe(1);
    expect(num((await saldo(b)).fisico)).toBeCloseTo(98.29, 3);
    const sobra = await first("select notes, reservation_id from stock_movements where order_id=$1 and movement_type='devolucao'", [order]);
    expect(sobra.notes).toBe('Sobra devolvida: sobrou ponta');
    expect(num((await first("select count(*) n from audit_logs where record_id=$1 and action='SOBRA_DEVOLVIDA'", [order])).n)).toBe(1);
    await db.exec('savepoint demais');
    await expect(db.query("select stock_return_leftover($1,$2,2,'sobrou mais')", [order, b])).rejects.toThrow(/passa do que foi baixado/);
    await db.exec('rollback to savepoint demais');
    await db.query("select production_step_back($1,'refazer corte')", [op]);
    expect(await saldo(b)).toEqual({ fisico: 100, reservado: 2.71, disponivel: 97.29, comprar: 0 });
  });

  test('QR da fábrica: a fase 1 baixa as calhas; a fase 2 (rufos) baixa quando é dobrada', async () => {
    const b200 = await coil('BOB NAT 200X0,5', 100);
    const b300 = await coil('BOB NAT 300X0,5', 100);
    const { order, op } = await approved([beiral('200', 5), { product: 'Rufo convencional', category: 'Rufos', thickness: '0.5mm', cut: '300 mm', quantity: 1, meters: 4 }]);
    await releaseCut(order);
    await db.query('update factory_sheets set split_phases=true where order_id=$1', [order]);
    await db.query('select crm_private.factory_sync_production($1,3)', [order]);
    expect(num((await first('select current_step from production_orders where id=$1', [op])).current_step)).toBe(3);
    const st = Object.fromEntries((await reservas(order)).map(r => [r.produto, r.status]));
    expect(st).toEqual({ 'Calha de Beiral': 'consumida', 'Rufo convencional': 'ativa' });
    await db.query("insert into factory_progress(order_id,phase,company_id,cut_at,checked_at,checked_by) values($1,2,$2,now(),now(),'Zé') on conflict (order_id,phase) do update set checked_at=now(), checked_by='Zé'", [order, company]);
    expect((await reservas(order)).every(r => r.status === 'consumida')).toBe(true);
    expect(num((await saldo(b300)).fisico)).toBeCloseTo(100 - 4 * 0.406, 3);
    expect(num((await saldo(b200)).fisico)).toBeCloseTo(97.29, 3);
  });

  test('pedido finalizado baixa o que ainda estava reservado (fase 2 nunca registrada no QR)', async () => {
    await coil('BOB NAT 200X0,5', 100);
    await coil('BOB NAT 300X0,5', 100);
    const { order, op } = await approved([beiral('200', 5), { product: 'Rufo convencional', category: 'Rufos', thickness: '0.5mm', cut: '300 mm', quantity: 1, meters: 4 }]);
    await releaseCut(order);
    await db.query('update factory_sheets set split_phases=true where order_id=$1', [order]);
    await cut(order, op);
    expect((await reservas(order)).map(r => r.status).sort()).toEqual(['ativa', 'consumida']);
    await db.query("update production_orders set status='finalizado' where id=$1", [op]);
    expect((await reservas(order)).every(r => r.status === 'consumida')).toBe(true);
  });

  test('pedido antigo (de antes da baixa automática) não ganha reserva nem baixa', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const { order, op } = await approved([beiral()]);
    await db.query('delete from stock_reservations where order_id=$1', [order]);
    await db.query('update orders set estoque_automatico=false where id=$1', [order]);
    await cut(order, op);
    expect(await movimentos(order)).toEqual([]);
    expect(num((await saldo(b)).fisico)).toBe(100);
  });
});

describe('cancelado e teste', () => {
  test('pedido cortado, cancelado, marcado como teste por engano e desmarcado: a baixa volta', async () => {
    const b = await coil('BOB NAT 200X0,5', 100);
    const { order, op } = await approved([beiral()]);
    await cut(order, op);
    await db.query("update orders set operational_status='cancelado' where id=$1", [order]);
    expect((await reservas(order))[0].status).toBe('consumida');
    await db.query('update orders set is_test=true where id=$1', [order]);
    expect(num((await saldo(b)).fisico)).toBe(100);
    await db.query('update orders set is_test=false where id=$1', [order]);
    expect((await reservas(order))[0].status).toBe('consumida');
    expect(num((await saldo(b)).fisico)).toBeCloseTo(97.29, 3);
  });
});

describe('saldos e alerta (CRM-009/011)', () => {
  test('disponível abaixo do mínimo sugere a compra, descontando o que já está para chegar', async () => {
    const b = await coil('BOB NAT 200X0,5', 10);
    await db.query('update materials set minimum_stock=20 where id=$1', [b]);
    await approved([beiral('200', 5)]); // 2,71 kg reservados
    expect(await saldo(b)).toEqual({ fisico: 10, reservado: 2.71, disponivel: 7.29, comprar: 12.71 });
  });

  test('bobina nova já entra com o peso por metro da tabela da empresa', async () => {
    const b = await coil('BOB NAT 250X0,5', 0);
    expect(num((await first('select kg_por_metro from materials where id=$1', [b])).kg_por_metro)).toBe(0.339);
    const semMedida = await coil('Alumínio bobina', 0);
    expect((await first('select kg_por_metro from materials where id=$1', [semMedida])).kg_por_metro).toBeNull();
  });
});
