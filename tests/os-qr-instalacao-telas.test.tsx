// @vitest-environment jsdom
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getRequestClient: async () => null, createClient: async () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { InstallOffice } from '@/components/install-office';
import { OsCard, ServiceCallCard } from '@/components/os-card';
import { contactLinks, installChecklist, type InstallState } from '@/lib/install-os';

const phase = { phase: 1, ready: true, checked: true, checked_by: 'Ana', scheduled_for: null, scheduled_by: null, started: false, started_by: null, eta: null, done: false, done_by: null, failed: false, failed_by: null, fail_reason: null, fail_note: null };
const sheet = { saved: true, split_phases: false, pickup: false, needs_paint: null, support_type: 'Torcido', screws: 'Inox', paint_color_id: null, paint_color: null, paint_notes: null, headcaps: '2 direitas', chimney: null, special_notes: 'Levar escada grande', conductors: [{ item: 'Cano de PVC', qty: '2' }], updated_at: null };
const state: InstallState & { company_id: string } = {
  type: 'pedido', order_id: 'o', service_id: null, number: 'PED-1', priority: 'urgente', kind: null, description: null, company_id: 'c',
  client: { name: 'Cliente', phone: '(47) 99999-0000', address: 'Rua A, 1, Jaraguá', location_url: null },
  factory: { order: { id: 'o', number: 'PED-1', sale_id: 's', op_stage: null, closed_at: '2026-12-01', deadline: null, measurer: 'João' }, needs_paint: false, has_beiral: true, has_platibanda: false, sheet,
    items: [{ product: 'Calha de Beiral', description: 'Calhas | 0.5mm | 300 mm | Aluminio Natural', unit: 'metro', quantity: 10, phase: 1, painted: false }] },
  phases: [phase], media: [], issues: [], workers: [],
};
const data = { state, link: null, events: [], issuePhotos: {}, balance: 350, office: true, canUpdate: true };
afterEach(cleanup);

test('botoes de endereco e contato com o numero com DDI', () => {
  expect(contactLinks(state.client)).toMatchObject({ whatsapp: 'https://wa.me/5547999990000', call: 'tel:+5547999990000', sms: 'sms:+5547999990000' });
  expect(contactLinks(state.client).maps).toContain('google.com/maps');
  expect(contactLinks(state.client).waze).toContain('waze.com');
  expect(contactLinks({ ...state.client, phone: null, address: '' })).toMatchObject({ maps: null, waze: null, whatsapp: null });
});

test('conferencia da equipe mostra cabeceira, suporte, condutores e extras', () => {
  const text = installChecklist(state, 1).map(l => l.value).join(' | ');
  for (const part of ['2 direitas', 'Torcido', '0.5mm', '2 × Cano de PVC', 'Parafusos: Inox', 'Levar escada grande']) expect(text).toContain(part);
});

test('retirada com saldo: avisa e deixa liberar', () => {
  render(<InstallOffice back="/x" data={{ ...data, state: { ...state, factory: { ...state.factory!, sheet: { ...sheet, pickup: true } } } }} />);
  expect(screen.getByText(/Saldo em aberto: R\$\s?350,00\. Pode liberar/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /liberar retirada/ })).toBeTruthy();
});

test('quem nao e do escritorio nao anexa arquivos; sem horarios nao mostra registros', () => {
  render(<InstallOffice back="/x" data={{ ...data, office: false, canUpdate: false }} />);
  expect(screen.getByText('Somente o escritório adiciona arquivos.')).toBeTruthy();
  expect(screen.queryByText('Horários e registros da equipe')).toBeNull();
  expect(screen.queryByRole('button', { name: /Salvar prioridade/ })).toBeNull();
});

test('impressao: QR na instalacao e na manutencao; retirada vira checklist', () => {
  const order = { saleId: 's', orderId: 'o', number: 'PED-1', saleNumber: 'V', companyName: 'M', serviceType: 'Calhas', client: { name: 'C', phone: null, address: null, neighborhood: null, city: null, state: null, postal_code: null }, items: [], measurer: null, installerId: null, installerName: null, installer: null, closedAt: '2026-12-01', deadlineText: null, deadlineDate: null, notes: null, people: [], canEdit: false, installerColumn: true, queuedAt: null, printedAt: null, printSentAt: null,
    factory: { qr: null, pickup: false, paint: '', support: null, screws: null, headcaps: null, extras: '', missing: [], items: [], installQr: 'data:image/png;base64,AAAA' } };
  render(<OsCard data={order} />);
  expect(screen.getByAltText('QR code da instalação')).toBeTruthy();
  cleanup();
  render(<OsCard data={{ ...order, factory: { ...order.factory, pickup: true, installQr: null } }} />);
  expect(screen.getByText('Checklist de retirada')).toBeTruthy();
  expect(screen.queryByAltText('QR code da instalação')).toBeNull();
  cleanup();
  render(<ServiceCallCard data={{ serviceId: 'x', number: 'SRV-1', companyName: 'M', client: order.client, serviceType: 'Manutenção', description: 'd', responsible: null, openedAt: '2026-12-01', scheduledAt: null, expectedDate: null, priority: 'Normal', billing: 'Gratuito', printedAt: null, printSentAt: null, qr: 'data:image/png;base64,AAAA' }} />);
  expect(screen.getByAltText('QR code do serviço')).toBeTruthy();
});
