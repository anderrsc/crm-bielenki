import { expect, test, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

let stage: string | null = 'novo', canUpdate = true, rpcError: unknown = null;
vi.mock('@/lib/supabase/server', () => ({ getRequestClient: async () => ({
  rpc: async (fn: string) => fn === 'order_stage' ? { data: stage, error: rpcError } : { data: canUpdate, error: null },
}) }));
vi.mock('@/app/(crm)/order-operation-actions', () => ({ cancelOrder: async () => {} }));
import { OrderStageCard } from '@/components/order-stage-card';

const render = async () => { const el = await OrderStageCard({ orderId: 'o1', back: '/vendas/s1' }); return el ? renderToStaticMarkup(el as React.ReactElement) : ''; };
beforeEach(() => { stage = 'novo'; canUpdate = true; rpcError = null; });

test('mostra a linha do pedido, marca o estágio atual e oferece cancelar com motivo obrigatório', async () => {
  stage = 'em_producao';
  const html = await render();
  expect(html).toContain('Estágio do pedido: Em produção');
  expect(html).toContain('aria-current="step"');
  for (const label of ['Novo', 'Aguardando material', 'Liberado para produção', 'Pronto', 'Em instalação', 'Finalizado']) expect(html).toContain(label);
  expect(html).toContain('Motivo do cancelamento');
  expect(html).toContain('required');
  expect(html).toContain('só o gerente ou o administrador');
});

test('antes da produção o aviso não fala em gerente', async () => {
  stage = 'aguardando_material';
  const html = await render();
  expect(html).toContain('Cancelar pedido');
  expect(html).not.toContain('só o gerente ou o administrador');
});

test('pedido cancelado ou finalizado não oferece cancelar', async () => {
  stage = 'cancelado';
  let html = await render();
  expect(html).toContain('Pedido cancelado');
  expect(html).not.toContain('Motivo do cancelamento');
  stage = 'finalizado';
  html = await render();
  expect(html).toContain('Estágio do pedido: Finalizado');
  expect(html).not.toContain('Motivo do cancelamento');
});

test('sem permissão de editar pedidos não aparece o formulário de cancelar', async () => {
  canUpdate = false;
  const html = await render();
  expect(html).toContain('Estágio do pedido: Novo');
  expect(html).not.toContain('Motivo do cancelamento');
});

test('banco sem a função (migration não aplicada) não quebra a tela', async () => {
  stage = null; rpcError = { message: 'function order_stage does not exist' };
  expect(await render()).toBe('');
});
