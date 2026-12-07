// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { PriorityQueue } from '@/components/priority-queue';
import { ProductionFlowPage } from '@/components/production-flow-page';
import OsPage from '@/app/(crm)/ordens-servico/page';

type Row = Record<string, any>;
const tables: Record<string, Row[]> = {};
const calls:string[]=[];
const failures=new Set<string>();

// Banco falso que aplica de verdade os filtros usados, para comparar painel e telas com os mesmos dados.
function query(table: string) {
  calls.push(table);
  const filters: Array<(r: Row) => boolean> = [];
  let head = false, single = false;
  const get = (r: Row, path: string) => path.split('.').reduce<any>((v, k) => v?.[k], r);
  const isNull = (r: Row, c: string) => get(r, c) == null;
  const q: Record<string, any> = {
    select: (_: string, options?: { head?: boolean }) => { head = !!options?.head; return q; },
    eq: (c: string, v: unknown) => { filters.push(r => get(r, c) === v); return q; },
    neq: (c: string, v: unknown) => { filters.push(r => get(r, c) !== v); return q; },
    is: (c: string, v: null) => { expect(v).toBeNull(); filters.push(r => isNull(r, c)); return q; },
    not: (c: string, op: string, v: string | null) => {
      if (op === 'is') filters.push(r => !isNull(r, c));
      else if (op === 'in') filters.push(r => !String(v).slice(1, -1).split(',').includes(get(r, c)));
      else if (op === 'ilike') { const prefix = String(v).match(/^([^%]+)%$/)?.[1].toLowerCase(); if (!prefix) throw new Error(`ilike não previsto: ${v}`); filters.push(r => get(r, c) != null && !String(get(r, c)).toLowerCase().startsWith(prefix)); }
      else throw new Error(`filtro não previsto: not ${op}`);
      return q;
    },
    or: (expression: string) => {
      const columns = expression.split(',').map(part => { const m = part.match(/^(\w+)\.not\.is\.null$/); if (!m) throw new Error(`or não previsto: ${part}`); return m[1]; });
      filters.push(r => columns.some(c => !isNull(r, c)));
      return q;
    },
    filter: (c:string, op:string,v:string) => { if(op!=='imatch')throw new Error('Filtro inesperado'); const re=new RegExp(v,'i');filters.push(r=>re.test(String(get(r,c)??'')));return q; },
    in: (c:string, values:unknown[]) => {filters.push(r=>values.includes(get(r,c)));return q;},
    single: () => { single = true; return q; },
    then: (ok: (r: unknown) => unknown) => {
      if(failures.has(table))return Promise.resolve({data:null,count:null,error:{message:"timeout"}}).then(ok);
      const found = (tables[table] ?? []).filter(r => filters.every(f => f(r)));
      return Promise.resolve({ data: head ? null : single ? found[0] ?? null : found, count: found.length, error: null }).then(ok);
    },
  };
  for (const name of ['order', 'limit', 'gte', 'lte', 'ilike']) q[name] = () => q;
  return q;
}
const db = { from: query, rpc: async () => ({ data: true, error: null }) };
vi.mock('@/lib/supabase/server', () => ({ getRequestClient: async () => db, createClient: async () => db }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/app/(crm)/service-order-actions', () => ({ setOsPrint: vi.fn(), setOsRemoved: vi.fn() }));
vi.mock('@/app/(crm)/actions', () => ({ advanceProductionStep: vi.fn() }));
vi.mock('@/app/(crm)/undo-actions', () => ({ productionStepBack: vi.fn() }));
vi.mock('@/components/production-step-photos', () => ({ ProductionStepPhotos: () => null }));
vi.mock('@/lib/production-photos', () => ({ loadProductionStepPhotos: async () => [] }));

beforeEach(() => { calls.length=0;failures.clear();vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://banco.test'); for (const k of Object.keys(tables)) delete tables[k]; });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

const order = (id: string, extra: Row = {}): Row => ({
  id, order_number: id, sale_id: `v-${id}`, created_at: '2026-11-20T12:00:00Z', os_queued_at: null, os_printed_at: null, os_print_sent_at: null, os_removed_at: null,
  client: { name: `Cliente ${id}` }, sale: { operational_status: 'pedido_aberto' }, sale_type: { name: 'Calhas instaladas' }, ...extra,
});
const at = '2026-11-27T12:00:00Z';
const esquadria = { sale_type: { name: 'Esquadrias sob medida' } };

test('painel e aba "Na fila" mostram as mesmas ordens de serviço', async () => {
  tables.orders = [
    order('NOVO', { os_queued_at: at }),
    order('ANTIGO-SEM-CONFIRMAR', { os_print_sent_at: at }),
    order('ANTIGO'),
    order('VENDA-CANCELADA', { os_queued_at: at, sale: { operational_status: 'cancelado' } }),
    order('CANCELADA-SEM-CONFIRMAR', { os_print_sent_at: at, sale: { operational_status: 'cancelado' } }),
    order('APAGADA', { os_queued_at: at, os_removed_at: at }),
    order('IMPRESSA', { os_queued_at: at, os_printed_at: at }),
    // Esquadrias ainda não usam esta OS: nem a lista mostra, nem o painel conta (visto em 03/12: 3 x 2).
    order('ESQUADRIA', { os_queued_at: at, ...esquadria }),
    order('ESQUADRIA-SEM-CONFIRMAR', { os_print_sent_at: at, ...esquadria }),
  ];
  render(await OsPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getAllByRole('checkbox').map(c => c.getAttribute('aria-label')).sort()).toEqual(['Selecionar ANTIGO-SEM-CONFIRMAR', 'Selecionar NOVO']);
  expect(screen.getByText(/1 ordem\(ns\) mandada\(s\) para impressão sem confirmação/)).toBeTruthy();
  cleanup();

  render(await PriorityQueue());
  expect(screen.getByText('1 ordem(ns) de serviço sem confirmar a impressão')).toBeTruthy();
  expect(screen.getByText('1 ordem(ns) de serviço para imprimir')).toBeTruthy();
});

const production = (id: string, status: string, step: number, opStage: string | null): Row => ({
  id, production_number: id, flow_type: 'calhas', current_step: step, status, planned_end: null,
  order: { order_number: `PED-${id}`, sale_id: `v-${id}`, op_stage: opStage, client: { name: `Cliente ${id}` } },
});

test('aviso de produção conta o mesmo que a coluna "Aguardando medidas ou corte"', async () => {
  tables.production_orders = [
    production('MEDIDAS', 'aguardando_material', 1, 'aguardando_decisao'),
    production('A-INICIAR', 'aguardando_material', 1, null),
    production('EM-CORTE', 'em_producao', 2, 'liberado_corte'),
    production('ENCERRADA', 'finalizado', 1, 'aguardando_decisao'),
    production('CANCELADA', 'cancelado', 1, 'aguardando_decisao'),
  ];
  render(await PriorityQueue());
  expect(screen.getByRole('link', { name: /1 ordem\(ns\) de produção aguardando medidas ou corte/ }).textContent).toContain('Confirme as medidas e libere para corte');
  expect(screen.queryByText(/aguardando material|libera o corte/)).toBeNull();
  cleanup();

  render(await ProductionFlowPage({}));
  const column = screen.getByRole('region', { name: 'Medidas e liberação para corte' });
  expect(within(column).getAllByRole('article')).toHaveLength(1);
  expect(screen.getByText('Em aberto').nextElementSibling?.textContent).toBe('3');
});

test('sem ordem esperando medidas ou corte o painel não mostra o aviso', async () => {
  tables.production_orders = [production('A-INICIAR', 'aguardando_material', 1, null)];
  render(await PriorityQueue());
  expect(screen.queryByText(/ordem\(ns\) de produção/)).toBeNull();
});

test('ordem encerrada com o pedido aparece como encerrada, sem avançar nem voltar etapa', async () => {
  tables.production_orders = [production('ENCERRADA', 'finalizado', 3, 'liberado_corte')];
  render(await ProductionFlowPage({ id: 'ENCERRADA' }));
  expect(screen.getByText('Encerrada com o pedido')).toBeTruthy();
  expect(screen.getByText('✓ Produção encerrada junto com o pedido')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Concluir etapa/ })).toBeNull();
  expect(screen.queryByText(/Voltar para a etapa/)).toBeNull();
  expect(screen.queryByText('Em andamento')).toBeNull();
});

test('busca de cliente única filtra pedidos e serviços na mesma lista',async()=>{
  tables.clients=[{id:"c1",name:"Maria"},{id:"c2",name:"João"}];
  tables.orders=[order("MARIA",{client_id:"c1",os_queued_at:at}),order("JOAO",{client_id:"c2",os_queued_at:at})];
  tables.service_orders=[{id:"s1",client_id:"c1",service_number:"SER-MARIA",kind:"reparo",opened_at:"2026-11-27",status:"aberto"},{id:"s2",client_id:"c2",service_number:"SER-JOAO",kind:"reparo",opened_at:"2026-11-27",status:"aberto"}];
  render(await OsPage({searchParams:Promise.resolve({q:"Maria"})}));
  expect(calls.filter(t=>t==="clients")).toHaveLength(1);
  expect(screen.getAllByRole("checkbox").map(c=>c.getAttribute("aria-label")).sort()).toEqual(["Selecionar MARIA","Selecionar SER-MARIA"]);
});
test('falha na pesquisa não mostra registros sem filtro nem estado de lista vazia',async()=>{
  failures.add("clients");
  tables.orders=[order("MARIA",{client_id:"c1",os_queued_at:at})];
  render(await OsPage({searchParams:Promise.resolve({q:"Maria"})}));
  expect(screen.getByRole("alert").textContent).toContain("Não foi possível pesquisar os clientes");
  expect(screen.queryByRole("checkbox")).toBeNull();
});
test('falha nos prazos não oculta os pedidos e informa a indisponibilidade',async()=>{
  tables.orders=[order("NOVO",{os_queued_at:at})];failures.add("quotes");
  render(await OsPage({searchParams:Promise.resolve({})}));
  expect(screen.getByText(/Não foi possível consultar os prazos/)).toBeTruthy();
  expect(screen.getByRole("checkbox",{name:"Selecionar NOVO"})).toBeTruthy();
});
