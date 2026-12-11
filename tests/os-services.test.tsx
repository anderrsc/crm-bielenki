// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OsQueue, type OsRow } from '@/components/os-queue';
import { ServiceOrderBatch } from '@/components/service-order-sheet';
import { OS_CSS, OsCard } from '@/components/os-card';
import { loadServiceCalls } from '@/lib/service-order';
import { setOsPrint, setOsRemoved } from '@/app/(crm)/service-order-actions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/app/(crm)/service-order-actions', () => ({ setOsPrint: vi.fn(), setOsRemoved: vi.fn(), setOrderInstaller: vi.fn() }));
afterEach(()=>{cleanup();vi.clearAllMocks();vi.restoreAllMocks();});

const base = { place: '', installer: null, closedAt: '2026-11-20', deadline: null, printedAt: null, unconfirmed: false, queued: false };
const order: OsRow = { ...base, orderId: 'o1', saleId: 'v1', number: 'PED-1', client: 'Maria', service: 'Calhas', queued: true };
const service: OsRow = { ...base, orderId: '', saleId: '', serviceId: 's1', number: 'SRV-1', client: 'Francisco', service: 'Manutenção — Calha retornando água' };

test('fila lista manutenções e imprime junto com os pedidos', () => {
  render(<OsQueue rows={[service, order]} filtro="fila" />);
  expect(screen.getByText('Manutenção / serviço')).toBeTruthy();
  // QA-005: a fila abre sem nada marcado.
  expect(screen.queryByRole('link', { name: /Imprimir selecionadas/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Apagar selecionadas/ })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar PED-1' }));
  expect(screen.getByRole('link', { name: /Imprimir selecionadas/ }).getAttribute('href')).toBe('/ordens-servico/imprimir?vendas=v1');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar SRV-1' }));
  expect(screen.getByRole('link', { name: /Imprimir selecionadas/ }).getAttribute('href')).toBe('/ordens-servico/imprimir?vendas=v1&servicos=s1');
});

const row = {
  id: 's1', company_id: 'c', service_number: 'SRV-1', kind: 'manutencao_calhas', priority: 'urgente', description: 'Calha retornando água',
  opened_at: '2026-11-20', scheduled_at: null, expected_date: null, team: null, phone: null, address: 'Rua da Obra, 9', neighborhood: null, city: null,
  billing: 'gratuito', expected_amount: null, final_amount: null, responsible: { full_name: 'Rosa' },
  client: { name: 'Francisco', phone: '47 9999', whatsapp: null, address: 'Rua de Casa, 1', neighborhood: 'Centro', city: 'Jaraguá', state: 'SC', postal_code: '89251000' },
};
const db = {
  from: (table: string) => {
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({ data: { name: 'Empresa' } }),
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: table === 'service_orders' ? [row] : null, error: null }).then(ok),
    };
    for (const name of ['select', 'in', 'eq']) query[name] = () => query;
    return query;
  },
} as never;

test('OS de manutenção usa o endereço da obra e sai na folha', async () => {
  const [sheet] = await loadServiceCalls(db, ['s1']);
  expect(sheet.client).toMatchObject({ address: 'Rua da Obra, 9', neighborhood: null, postal_code: null, phone: '47 9999' });
  expect(sheet).toMatchObject({ billing: 'Gratuito', priority: 'Urgente', responsible: 'Rosa' });
  render(<ServiceOrderBatch list={[]} services={[sheet]} />);
  expect(screen.getByText('Calha retornando água')).toBeTruthy();
  expect(screen.getByText(/1 ordem de serviço · 1 folha A4/)).toBeTruthy();
});

test('confirmar a impressão envia pedidos e manutenções separados', async () => {
  vi.mocked(setOsPrint).mockResolvedValue({ error: null, count: 2 });
  vi.spyOn(window,'confirm').mockReturnValue(true);
  render(<OsQueue rows={[{ ...service, unconfirmed: true }, { ...order, unconfirmed: true }]} filtro="fila" />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Saíram todas impressas/ })); });
  expect(setOsPrint).toHaveBeenCalledWith(['o1'], 'impressa', ['s1']);
});

test('imprimir manutenção marca como enviada e pede confirmação', async () => {
  vi.mocked(setOsPrint).mockResolvedValue({ error: null, count: 1 });
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  const [sheet] = await loadServiceCalls(db, ['s1']);
  render(<ServiceOrderBatch list={[]} services={[sheet]} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Imprimir \/ salvar PDF/ })); });
  expect(setOsPrint).toHaveBeenCalledWith([], 'enviada', ['s1']);
  expect(print).toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: /A impressão saiu/ })).toBeTruthy();
});
const sale = (count: number) => ({
  saleId: 'v1', orderId: 'o1', number: 'PED-1', saleNumber: 'V-1', companyName: 'Empresa', serviceType: 'Calhas',
  client: { name: 'Maria', phone: null, address: null, neighborhood: null, city: null, state: null, postal_code: null },
  items: Array.from({ length: count }, (_, i) => ({ product: `Peça ${i + 1}`, description: null, quantity: 1, unit: 'un' })),
  measurer: null, installerId: null, installerName: null, installer: null, closedAt: '2026-11-20', deadlineText: null, deadlineDate: null,
  notes: null, people: [], canEdit: false, installerColumn: true, queuedAt: null, printedAt: null, printSentAt: null,
});
/** O jsdom não calcula layout: quadro de 100 px, itens de 20 px e aviso de 15 px. */
function fakeLayout() {
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.tagName === 'LI') return { top: 0, bottom: 20 * ([...this.parentElement!.children].indexOf(this) + 1), height: 20 } as DOMRect;
    return { top: 0, bottom: 0, height: this.classList.contains('os-fit') ? 100 : 15 } as DOMRect;
  });
}
const printed = (name: string) => !screen.getByText(name).closest('li')!.classList.contains('os-off');

test.each([[1, 1, 0], [5, 5, 0], [6, 4, 2], [7, 4, 3], [12, 4, 8], [60, 4, 56]])('pedido com %i itens mostra %i e avisa quantos ficaram de fora (%i)', (count, shown, extra) => {
  const layout = fakeLayout();
  const { container } = render(<OsCard data={sale(count)} />);
  expect(Array.from({ length: count }, (_, i) => printed(`Peça ${i + 1}`)).filter(Boolean)).toHaveLength(shown);
  const note = container.querySelector<HTMLElement>('.os-fit > p')!;
  expect(note.classList.contains('os-off')).toBe(!extra);
  if (extra) expect(note.textContent).toBe(`+ ${extra} itens — ver pedido`);
  expect(note.closest('ul')).toBeNull();
  layout.mockRestore();
});

test('folhas de OS ficam visíveis na impressão, mesmo com o globals.css escondendo o body', () => {
  const print = OS_CSS.slice(OS_CSS.indexOf('@media print'), OS_CSS.indexOf('@media screen'));
  expect(print).toContain('.os-page,.os-page *{visibility:visible}');
  // O que não coube continua oculto, inclusive os filhos, com seletor mais forte que a linha acima.
  expect(OS_CSS).toContain('.os-card .os-off,.os-card .os-off *{visibility:hidden}');
});

test('apagar pede confirmação com o nome e só então apaga', async () => {
  vi.mocked(setOsRemoved).mockResolvedValue({ error: null, count: 1 });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<OsQueue rows={[service, order]} filtro="fila" />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apagar SRV-1' })); });
  expect(confirm.mock.calls[0][0]).toContain('Francisco (SRV-1)');
  expect(setOsRemoved).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apagar SRV-1' })); });
  expect(setOsRemoved).toHaveBeenCalledWith([], ['s1'], true);
});

test('aba Apagadas recupera sem perguntar e não oferece impressão', async () => {
  vi.mocked(setOsRemoved).mockReset().mockResolvedValue({ error: null, count: 1 });
  render(<OsQueue rows={[order]} filtro="apagadas" />);
  expect(screen.queryByRole('link', { name: /Imprimir/ })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Recuperar PED-1' })); });
  expect(setOsRemoved).toHaveBeenCalledWith(['o1'], [], false);
});
test('confirma somente as ordens selecionadas que aguardam confirmação',async()=>{
  vi.mocked(setOsPrint).mockResolvedValue({error:null,count:1});
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  render(<OsQueue rows={[{...service,unconfirmed:true},{...order,unconfirmed:true}]} filtro="fila"/>);
  fireEvent.click(screen.getByRole('checkbox',{name:'Selecionar PED-1'}));
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/Confirmar selecionadas/}));});
  expect(confirm.mock.calls[0][0]).toContain("Maria (PED-1)");
  expect(setOsPrint).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/Confirmar selecionadas/}));});
  expect(setOsPrint).toHaveBeenCalledWith(['o1'],'impressa',[]);
});
test('resultado parcial não aparece como sucesso',async()=>{
  vi.mocked(setOsPrint).mockResolvedValue({error:"Falha no pedido",count:1});
  vi.spyOn(window,'confirm').mockReturnValue(true);
  render(<OsQueue rows={[{...service,unconfirmed:true},{...order,unconfirmed:true}]} filtro="fila"/>);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/Saíram todas impressas/}));});
  expect(screen.getByText(/Resultado parcial: 1 de 2/)).toBeTruthy();
  expect(screen.getByText(/Resultado parcial: 1 de 2/).getAttribute('role')).toBe('alert');
});
test('selecionar todas usa apenas a lista exibida e limpar restaura zero',()=>{
  render(<OsQueue rows={[service,order]} filtro="fila"/>);
  fireEvent.click(screen.getByRole('button',{name:/Selecionar todas desta lista/}));
  expect(screen.getByRole('link',{name:/Imprimir selecionadas/}).getAttribute('href')).toBe('/ordens-servico/imprimir?vendas=v1&servicos=s1');
  fireEvent.click(screen.getByRole('button',{name:'Limpar'}));
  expect(screen.queryByRole('link',{name:/Imprimir selecionadas/})).toBeNull();
});

test('lote acima do limite de impressão avisa em vez de truncar a seleção',()=>{
  const rows=Array.from({length:41},(_,i)=>({...order,orderId:`o${i}`,saleId:`v${i}`,number:`PED-${i}`}));
  render(<OsQueue rows={rows} filtro="fila"/>);
  fireEvent.click(screen.getByRole('button',{name:/Selecionar todas desta lista/}));
  expect(screen.queryByRole('link',{name:/Imprimir selecionadas/})).toBeNull();
  expect(screen.getByText(/Para imprimir sem perder ordens/)).toBeTruthy();
});

test('apagar exige marcar à mão, pergunta com quantidade e nomes e não pergunta duas vezes no clique duplo', async () => {
  vi.mocked(setOsRemoved).mockResolvedValue({ error: null, count: 2 });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<OsQueue rows={[service, order]} filtro="fila" />);
  expect(screen.queryByRole('button', { name: /Apagar selecionadas/ })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar PED-1' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar SRV-1' }));
  const apagar = screen.getByRole('button', { name: /Apagar selecionadas/ });
  await act(async () => { fireEvent.click(apagar); fireEvent.click(apagar); });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0][0]).toContain('2 ordens de serviço');
  expect(confirm.mock.calls[0][0]).toContain('Maria (PED-1)');
  expect(confirm.mock.calls[0][0]).toContain('Francisco (SRV-1)');
  expect(setOsRemoved).not.toHaveBeenCalled(); // recusou: nada é apagado
});
