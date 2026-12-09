import { beforeEach, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({ requiresInstallation: true as boolean | null, calls: [] as unknown[], result: { data: true as unknown, error: null as { message: string } | null }, sent: 0 }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { sale_type: { requires_installation: state.requiresInstallation } }, error: null }) }) }) }), rpc: async (name: string, args: unknown) => { state.calls.push([name, args]); return state.result; } }) }));
vi.mock('@/lib/whatsapp/send', () => ({ sendWhatsAppText: async () => { state.sent++; return 'x'; } }));

import { notifyInstalled } from '@/lib/whatsapp/notify-installed';

const ID = '11111111-1111-4111-8111-111111111111';
beforeEach(() => {
  Object.assign(state, { requiresInstallation: true, calls: [], result: { data: true, error: null }, sent: 0 });
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
});

test('conclusao pelas telas so enfileira para aprovacao: nada e enviado ao cliente', async () => {
  expect(await notifyInstalled(ID)).toBe('queued');
  expect(state.calls).toEqual([['os_queue_installed', { p_order_id: ID }]]);
  expect(state.sent).toBe(0);
});

test('repetido, sem a atualizacao do banco ou id invalido: nao faz nada', async () => {
  state.result = { data: false, error: null };
  expect(await notifyInstalled(ID)).toBe('skipped');
  state.result = { data: null, error: { message: 'function does not exist' } };
  expect(await notifyInstalled(ID)).toBe('skipped');
  expect(await notifyInstalled('abc')).toBe('skipped');
  expect(state.sent).toBe(0);
});

test('retirada na empresa nao tem instalacao: nao enfileira mensagem de pos-instalacao', async () => {
  state.requiresInstallation = false;
  expect(await notifyInstalled(ID)).toBe('skipped');
  expect(state.calls).toEqual([]);
});
