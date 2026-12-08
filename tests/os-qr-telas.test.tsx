// @vitest-environment jsdom
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ client: null as any }));
vi.mock('@/lib/supabase/server', () => ({ getRequestClient: async () => mocks.client, createClient: async () => mocks.client }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import Board from '@/app/(crm)/ordens-servico/fabrica/page';
import Office from '@/app/(crm)/ordens-servico/fabrica/[id]/page';
import Registry from '@/app/(crm)/configuracoes/equipe-fabrica/page';
import { ServiceOrderBatch } from '@/components/service-order-sheet';

const ID = '11111111-1111-4111-8111-111111111111';
const phase = { phase: 1, needs_paint: true, cut_at: null, cut_by: null, checked_at: null, checked_by: null, paint_sent_at: null, paint_sent_by: null, paint_due: null, paint_back_at: null, paint_back_by: null, finished_at: null, finished_by: null };
const state = {
  order: { id: ID, number: 'PED-9', sale_id: 'v', op_stage: null, closed_at: '2026-12-01', deadline: null, measurer: null },
  client: { name: 'Cliente Tela', phone: null, address: '' }, items: [], has_beiral: true, has_platibanda: true,
  sheet: { saved: false, split_phases: false, pickup: false, needs_paint: null, support_type: null, screws: null, paint_color_id: null, paint_color: null, paint_notes: null, headcaps: null, chimney: null, special_notes: null, conductors: [], updated_at: null },
  missing: ['tipo de suporte'], phases: [phase], issues: [], workers: [],
};
/** Banco falso: cada tabela devolve a lista informada; rpc devolve pelo nome. */
function fakeDb(tables: Record<string, unknown[]>, rpcs: Record<string, unknown>) {
  const from = (name: string) => {
    const q: any = { data: tables[name] ?? [], error: null };
    for (const m of ['select', 'eq', 'is', 'order', 'limit', 'in']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: (tables[name] ?? [])[0] ?? null, error: null });
    return q;
  };
  return { from, rpc: async (name: string) => ({ data: rpcs[name] ?? null, error: null }), storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) } };
}
beforeEach(() => { process.env.NEXT_PUBLIC_SITE_URL = 'https://crm.exemplo.test'; });
afterEach(cleanup);

test('painel agrupa por etapa e destaca pintura atrasada', async () => {
  mocks.client = fakeDb({}, { factory_board: [{ order_id: ID, order_number: 'PED-9', client_name: 'Cliente Tela', phase: 1, split: false, stage: 'na_pintura', since: '2026-12-01T10:00:00Z', paint_due: '2026-11-30', paint_late: true, open_issues: 1, deadline: null }] });
  render(await Board());
  expect(screen.getByText(/Pintura atrasada: PED-9/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: /Na pintura/ })).toBeTruthy();
});

test('tela do escritorio mostra o que falta, o suporte e so libera corte com permissao', async () => {
  mocks.client = fakeDb({ os_qr_links: [{ token: 'a'.repeat(64) }] }, { factory_order_state: state, has_table_access: true });
  render(await Office({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }));
  expect(screen.getByText('tipo de suporte')).toBeTruthy();
  expect(screen.getByLabelText('Suporte da calha de beiral')).toBeTruthy();
  expect(screen.getByText('Dividir em fases')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Autorizar corte' })).toBeTruthy();
  expect(screen.getByText(`https://crm.exemplo.test/q/${'a'.repeat(64)}`)).toBeTruthy();
});

test('cadastros listam funcionarios, cores e numeros', async () => {
  mocks.client = fakeDb({ field_workers: [{ id: ID, name: 'Maria Souza', active: true }], paint_colors: [{ id: ID, name: 'Marrom (Caqui)', ral: '8012', active: true }], os_alert_phones: [] }, {});
  render(await Registry({ searchParams: Promise.resolve({}) }));
  expect(screen.getByDisplayValue('Maria Souza')).toBeTruthy();
  expect(screen.getByText('Marrom (Caqui) · RAL 8012')).toBeTruthy();
  expect(screen.getByText(/Nenhum número cadastrado/)).toBeTruthy();
});

test('impressao: cada pedido sai com a OS da fabrica (com QR) e a de instalacao, sem valores', () => {
  const order = (n: number) => ({
    saleId: `s${n}`, orderId: `o${n}`, number: `PED-${n}`, saleNumber: `VEN-${n}`, companyName: 'Marquinhos', serviceType: 'Calhas',
    client: { name: `Cliente ${n}`, phone: null, address: null, neighborhood: null, city: null, state: null, postal_code: null },
    items: [], measurer: null, installerId: null, installerName: null, installer: null, closedAt: '2026-12-01', deadlineText: null, deadlineDate: null, notes: null,
    people: [], canEdit: false, installerColumn: true, queuedAt: null, printedAt: null, printSentAt: null,
    factory: { qr: 'data:image/png;base64,AAAA', pickup: n === 2, paint: 'Sem pintura', support: null, screws: 'Inox', headcaps: null, extras: '', missing: [], items: [] },
  });
  const { container } = render(<ServiceOrderBatch list={[order(1), order(2), order(3)]} />);
  expect(container.querySelectorAll('.os-card')).toHaveLength(6);
  expect(container.querySelectorAll('.os-a4')).toHaveLength(2);
  expect(screen.getAllByAltText('QR code desta ordem de serviço')).toHaveLength(3);
  expect(screen.getByText('OS · RETIRADA')).toBeTruthy();
  // Valores só na OS de retirada (o escritório confere o pagamento na entrega).
  const cards = Array.from(container.querySelectorAll('.os-card'));
  expect(cards.filter(c => /R\$/.test(c.textContent ?? ''))).toHaveLength(0);
});

test('OS de retirada mostra valor, pagamento, fechamento e data de retirada', () => {
  const base = {
    saleId: 's1', orderId: 'o1', number: 'PED-1', saleNumber: 'VEN-1', companyName: 'Marquinhos', serviceType: 'Calhas',
    client: { name: 'Cliente', phone: null, address: null, neighborhood: null, city: null, state: null, postal_code: null },
    items: [], measurer: null, installerId: null, installerName: null, installer: null, closedAt: '2026-12-08', deadlineText: 'Sem instalação (retirada)', deadlineDate: null, notes: null,
    people: [], canEdit: true, installerColumn: true, queuedAt: null, printedAt: null, printSentAt: null,
    factory: { qr: null, pickup: true, paint: 'Sem pintura', support: null, screws: 'Inox', headcaps: null, extras: '', missing: [], items: [] },
    total: 1234.5, paid: 0, pickupDate: '2026-12-15', pickupColumn: true,
  };
  const { container, unmount } = render(<ServiceOrderBatch list={[base]} />);
  const card = Array.from(container.querySelectorAll('.os-card')).find(c => (c.textContent ?? '').startsWith('OS · RETIRADA'))!;
  expect(card.textContent).toMatch(/R\$\s1\.234,50/);
  expect(card.textContent).toContain('NÃO PAGO');
  expect(card.textContent).toContain('08/12/2026');
  expect(card.textContent).toContain('Vem buscar em15/12/2026');
  expect(card.textContent).not.toContain('Prazo máx');
  unmount();
  const paid = render(<ServiceOrderBatch list={[{ ...base, paid: 1234.5, pickupDate: null }]} />);
  expect(paid.container.textContent).toContain('PAGO');
  expect(paid.container.textContent).not.toContain('NÃO PAGO');
  expect(paid.container.textContent).toContain('___/___/______');
  paid.unmount();
  const part = render(<ServiceOrderBatch list={[{ ...base, paid: 234.5 }]} />);
  expect(part.container.textContent).toMatch(/PARCIAL · falta R\$\s1\.000,00/);
});

test('cabeceira aparece uma por calha e nao para rufos e pingadeiras', async () => {
  const items = [
    { product: 'Calha Beiral', description: 'Calha de 3,96 | 0,70', unit: 'm', quantity: 4, phase: 1, painted: false },
    { product: 'Rufo', description: 'Rufo capa', unit: 'm', quantity: 2, phase: 1, painted: false },
    { product: 'Pingadeira', description: null, unit: 'm', quantity: 2, phase: 1, painted: false },
  ];
  mocks.client = fakeDb({}, { factory_order_state: { ...state, items, sheet: { ...state.sheet, headcaps: 'Calha Beiral — Calha de 3,96: 2 direitas; obs geral' } }, has_table_access: true });
  render(await Office({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }));
  expect((screen.getByLabelText('Calha Beiral — Calha de 3,96') as HTMLInputElement).value).toBe('2 direitas');
  expect((screen.getByLabelText('Outra observação de cabeceira') as HTMLInputElement).value).toBe('obs geral');
  expect(screen.queryByLabelText('Rufo')).toBeNull();
  expect(screen.queryByLabelText('Pingadeira')).toBeNull();
});

test('curva e joelho de aluminio sao uma peca so (duas linhas)', async () => {
  mocks.client = fakeDb({}, { factory_order_state: { ...state, sheet: { ...state.sheet, conductors: [{ item: 'Joelho de alumínio (frente)', qty: '2', note: '' }] } }, has_table_access: true });
  render(await Office({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }));
  expect(screen.getByText('Curva de alumínio (frente)')).toBeTruthy();
  expect(screen.getByText('Curva de alumínio (lateral)')).toBeTruthy();
  expect(screen.queryByText(/Joelho de alumínio/)).toBeNull();
  expect((screen.getAllByLabelText('Quantidade')[3] as HTMLInputElement).value).toBe('2');
});