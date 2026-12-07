// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const clientOrderOptions = vi.fn();
vi.mock('@/app/(crm)/client-options-actions', () => ({
  clientOrderOptions: (id: string) => clientOrderOptions(id),
  searchClientOptions: vi.fn(async () => ({ items: [] })),
}));
import { ServiceRelation } from '@/components/service-relation';

afterEach(() => { cleanup(); clientOrderOptions.mockReset(); });
const clients = [{ id: 'c1', name: 'Beber Administradora' }];
const orders = [{ id: 'o9', order_number: 'PED-2026-00009', client_name: 'Outro Cliente' }];

test('cliente escolhido: só os pedidos dele; busca sem resultado não diz que o cliente não tem pedidos', async () => {
  clientOrderOptions.mockResolvedValue({ items: [{ id: 'o54', order_number: 'PED-2026-00054' }] });
  render(<ServiceRelation clients={clients} orders={orders} orderId="" clientId="c1" />);
  await waitFor(() => expect(screen.getByText('1 pedido(s) deste cliente.')).toBeTruthy());
  const select = screen.getByLabelText('Pedido anterior') as HTMLSelectElement;
  expect([...select.options].map(o => o.text)).toEqual(['Nenhum', 'PED-2026-00054']);
  fireEvent.change(screen.getByLabelText('Buscar pedido'), { target: { value: '00254' } });
  expect(screen.getByText(/Nenhum pedido deste cliente combina com "00254" \(ele tem 1\)/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Buscar pedido'), { target: { value: '00054' } });
  expect([...select.options].map(o => o.text)).toEqual(['Nenhum', 'PED-2026-00054']);
});

test('cliente sem pedidos', async () => {
  clientOrderOptions.mockResolvedValue({ items: [] });
  render(<ServiceRelation clients={clients} orders={orders} orderId="" clientId="c1" />);
  await waitFor(() => expect(screen.getByText('Este cliente não tem pedidos.')).toBeTruthy());
});
