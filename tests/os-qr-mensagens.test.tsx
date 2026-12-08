// @vitest-environment jsdom
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ client: null as any, sent: [] as string[][], fail: false }));
vi.mock('@/lib/supabase/server', () => ({ getRequestClient: async () => mocks.client, createClient: async () => mocks.client }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/whatsapp/send', () => ({ sendWhatsAppText: async (_c: unknown, to: string, body: string) => { if (mocks.fail) throw new Error('Evolution API HTTP 500'); mocks.sent.push([to, body]); return 'id'; }, sendOutcomeUnknown: () => false }));
vi.mock('@/lib/whatsapp/channels', () => ({ defaultChannel: async () => null, channelCredentials: () => ({}) }));
vi.mock('@/lib/whatsapp/inbox-store', () => ({ getOrCreateConversation: async () => ({ id: 'conv' }), recordOutbound: async () => undefined }));

import Page from '@/app/(crm)/ordens-servico/pos-instalacao/page';
import { deliverOsMessage, paymentMessage } from '@/lib/os-messages';
import { namesFrom, prepareNotice, sendAfterYes } from '@/lib/lia-comandos/pos-instalacao';
import { detectOp, parseCommand } from '@/lib/lia-comandos/parse';

/** Banco falso: tabelas devolvem a lista; rpc responde pela função informada. */
function fakeDb(tables: Record<string, unknown[]>, rpc: (name: string, args: any) => unknown) {
  return {
    from: (name: string) => { const q: any = { data: tables[name] ?? [], error: null }; for (const m of ['select', 'eq', 'in', 'order', 'limit']) q[m] = () => q; q.maybeSingle = async () => ({ data: (tables[name] ?? [])[0] ?? null, error: null }); return q; },
    rpc: async (name: string, args?: unknown) => ({ data: rpc(name, args) ?? null, error: null }),
  } as any;
}
const message = (id: string, name: string) => ({ id, company_id: 'c', kind: 'concluido', status: 'pendente', client_name: name, phone: '(47) 99999-0000', reference: 'pedido PED-1', body: `Olá ${name}`, error: null, created_at: '2026-12-01T10:00:00Z' });
beforeEach(() => { mocks.sent = []; mocks.fail = false; });
afterEach(cleanup);

test('tela: mensagens para aprovar com texto editavel, confirmacao e pagamento', async () => {
  const base = { order_id: 'o', service_id: null, sale_id: 's', reference: 'pedido PED-1', installed_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), confirmed_by: null, without_reply: false, finished_at: null, balance: 350 };
  mocks.client = fakeDb({ os_messages: [message('1', 'Ana Souza'), message('2', 'João Lima')], receiving_accounts: [{ id: 'a', name: 'Conta Pix', pix_key: 'k' }] },
    name => name === 'os_closing_board' ? [{ ...base, id: '1', client_name: 'Carla', stage: 'aguardando_confirmacao' }, { ...base, id: '2', client_name: 'Davi', stage: 'aguardando_pagamento' }] : null);
  render(await Page({ searchParams: Promise.resolve({}) }));
  expect(screen.getByLabelText('Texto para Ana Souza')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enviar as marcadas' })).toBeTruthy();
  expect(screen.getByText(/3 dias sem confirmação/)).toBeTruthy();
  expect(screen.getByText(/Saldo: R\$\s?350,00/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Preparar mensagem' })).toBeTruthy();
});

test('mensagem de pagamento leva valor e Pix', () => {
  const text = paymentMessage({ client: 'Marcos Pereira', reference: 'pedido PED-9', amount: 1250.5, account: { name: 'x', pix_key: '47999', holder_name: 'Marquinhos' } });
  for (const part of ['Olá, Marcos!', 'PED-9', '1.250,50', 'Chave Pix: 47999', 'Titular: Marquinhos']) expect(text).toContain(part);
});

test('envio grava sucesso, falha e cliente sem telefone', async () => {
  const results: any[] = [];
  const db = fakeDb({}, (name, args) => { if (name === 'os_message_result') results.push(args.p_error); return null; });
  expect(await deliverOsMessage(db, message('1', 'Ana'))).toBeNull();
  expect(mocks.sent).toEqual([['5547999990000', 'Olá Ana']]);
  mocks.fail = true;
  expect(await deliverOsMessage(db, message('1', 'Ana'))).toContain('HTTP 500');
  expect(await deliverOsMessage(db, { ...message('1', 'Ana'), phone: null })).toContain('sem WhatsApp');
  expect(results).toHaveLength(3);
});

test('Lia entende os pedidos e os nomes', () => {
  expect(parseCommand('/avisar Ana')).toEqual({ op: 'avisar', rest: 'Ana' });
  expect(detectOp('manda mensagem pro cliente Marcos que pagou')).toBe('avisar');
  expect(detectOp('o cliente Marcos confirmou')).toBe('confirmou');
  expect(detectOp('manda o recibo do Marcos')).toBe('recibo');
  expect(namesFrom('envia mensagem para os clientes Ana, João Lima e Maria')).toEqual(['ana', 'joao lima', 'maria']);
  expect(namesFrom('o cliente Marcos confirmou')).toEqual(['marcos']);
  expect(namesFrom('confirmou o cliente Marcos')).toEqual(['marcos']);
  expect(namesFrom('avisar todos')).toEqual([]);
  expect(namesFrom('Ana, Otávio')).toEqual(['ana', 'otavio']);
});

test('Lia nao manda para o cliente errado: nome ambiguo ou parcial nao prepara nada', async () => {
  const db = fakeDb({ os_messages: [message('1', 'Ana Souza'), message('2', 'Ana Lima'), message('3', 'Mariana Dias')] }, () => null);
  expect((await prepareNotice(db, 'c', 'Ana')).fields).toBeNull();
  expect((await prepareNotice(db, 'c', 'Ana Souza, Pedro')).fields).toBeNull();
  expect((await prepareNotice(db, 'c', '')).fields).toBeNull();
  expect((await prepareNotice(db, 'c', 'Ana Souza e Mariana')).fields).toEqual({ message_ids: ['1', '3'] });
  expect((await prepareNotice(db, 'c', 'todos')).fields).toEqual({ message_ids: ['1', '2', '3'] });
});

test('depois do sim a Lia envia so o que conseguiu travar', async () => {
  const db = fakeDb({}, (name, args) => name === 'os_lia_claim_message' ? (args.p_id === '1' ? message('1', 'Ana') : { id: null }) : null);
  expect(await sendAfterYes(db, 'c', 'p', ['1', '2'])).toBe('✅ Enviado para: Ana.');
  expect(mocks.sent).toHaveLength(1);
});

test('Lia acha o cliente pelo nome curto ou aproximado e troca o nome da saudação', async () => {
  const { splitGreetingName, renameGreeting } = await import('@/lib/lia-comandos/pos-instalacao');
  const db = fakeDb({ os_messages: [message('1', 'Gb Incorporadora e Construtora Ltda'), message('2', 'Beber Administradora de Bens Ltda'), message('3', 'Guilherme Trizotto')] }, () => null);
  expect((await prepareNotice(db, 'c', 'GB Incorporadora de bens')).fields).toEqual({ message_ids: ['1'] });
  expect((await prepareNotice(db, 'c', 'GB')).fields).toEqual({ message_ids: ['1'] });
  expect((await prepareNotice(db, 'c', 'guil')).fields).toEqual({ message_ids: ['3'] });
  expect(splitGreetingName('GB Incorporadora de bens com nome de jeferson')).toEqual({ rest: 'GB Incorporadora de bens', greetingName: 'Jeferson' });
  expect(renameGreeting('Olá, Gb! Aqui é da Marquinhos.', 'Jeferson')).toBe('Olá, Jeferson! Aqui é da Marquinhos.');
  const plan = await prepareNotice(db, 'c', 'GB com nome de Jeferson');
  expect(plan.fields).toMatchObject({ message_ids: ['1'] });
  expect(String((plan.fields as { body: string }).body)).toMatch(/^Olá, Jeferson!/);
});
