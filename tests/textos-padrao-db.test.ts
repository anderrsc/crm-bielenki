import { beforeAll, afterAll, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';
import { SYSTEM_TEXT_DEFAULTS, SYSTEM_TEXT_GROUPS, fillTemplate, isCompanyColumn } from '@/lib/system-texts';

const MIGRATION = '20261210090000_textos_padrao.sql';
const migration = readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8');
const manager = '00000000-0000-4000-8000-000000000de1';
const seller = '00000000-0000-4000-8000-000000000de2';
let db: PGlite, company: string, client: string, type: string, old: string, seq = 0;

async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const as = (id: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
const save = (values: Record<string, string>) => db.query('select save_system_texts($1::jsonb)', [JSON.stringify(values)]);
const payload = (extra: object = {}) => JSON.stringify({ client_id: client, discount: 0, freight: 0, notes: '', items: [{ product: 'Janela', thickness: '0.50 mm', cut: '200', color: 'Branco', measurements: '1200 x 1000', quantity: 1, meters: 2, unit_price: 100 }], ...extra });
const quote = async (fn: string, extra: object = {}) => (await row(`select ${fn}($1::jsonb) id`, [payload(extra)])).id as string;
const stored = (id: string) => row('select installation_deadline, payment_methods, notes from quotes where id=$1', [id]);
async function finishedOrder() {
  seq++;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,0) returning id", [company, `VEN-T${seq}`, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id", [company, `PED-T${seq}`, sale, client, type])).id;
  await db.query("update orders set installation_status='concluida' where id=$1", [order]);
  return { number: `PED-T${seq}`, body: (await row("select body from os_messages where order_id=$1 and kind='concluido'", [order])).body as string };
}

// Banco já em uso antes da migração: tem orçamento com o prazo antigo e outro sem prazo.
beforeAll(async () => {
  db = await createTestDatabase({ before: MIGRATION });
  await db.query("insert into auth.users(id,email) values($1,'textos@test.invalid'),($2,'textos-v@test.invalid')", [manager, seller]);
  company = (await row("select bootstrap_company('Textos',null,$1) id", [manager])).id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Vendedora')", [seller, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'vendedor')", [company, seller]);
  await as(manager);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Marcos Pereira','47999990555') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
  old = await quote('create_window_quote', { installation_deadline: 'Até 15 dias' });
  await quote('create_window_quote');
  await db.exec(migration);
  await db.exec(migration); // pode rodar de novo
});
afterAll(async () => { await db?.close(); });

test('a migração não mexe em orçamentos que já existiam', async () => {
  expect((await stored(old)).installation_deadline).toBe('Até 15 dias');
  expect((await row('select count(*)::int n from quotes where installation_deadline is null')).n).toBe(1);
});

test.each(['create_gutter_quote', 'create_window_quote'])('%s: orçamento novo sem prazo sai "A combinar"; o digitado vale', async (fn) => {
  expect((await stored(await quote(fn))).installation_deadline).toBe('A combinar');
  expect((await stored(await quote(fn, { installation_deadline: '20 dias' }))).installation_deadline).toBe('20 dias');
});

test('prazo e formas de pagamento editados valem para os próximos, não para os antigos', async () => {
  const before = await quote('create_window_quote');
  await save({ prazo_calhas: 'Em até 48 h', prazo_esquadrias: 'Em até 40 dias', formas_pagamento: 'pix,dinheiro' });
  const windowType = (await row("select id from sale_types where company_id=$1 and name ilike '%esquadr%' limit 1", [company])).id;
  const bare = (saleType: string, n: string) => row("insert into quotes(company_id,quote_number,client_id,sale_type_id) values($1,$2,$3,$4) returning installation_deadline d, payment_methods m", [company, n, client, saleType]);
  expect(await bare(type, 'ORC-T1')).toEqual({ d: 'Em até 48 h', m: ['pix', 'dinheiro'] });
  expect((await bare(windowType, 'ORC-T2')).d).toBe('Em até 40 dias');
  expect(await stored(before)).toMatchObject({ installation_deadline: 'A combinar', payment_methods: [] });
  await save({ prazo_calhas: '', prazo_esquadrias: '', formas_pagamento: '' });
  expect(await bare(type, 'ORC-T3')).toEqual({ d: 'A combinar', m: [] });
});

test('validade, rodapé e QR code gravam no cadastro da empresa', async () => {
  await db.query('update quotes set pdf_generated_at=now() where id=$1', [old]);
  await save({ validade_dias: '21', rodape_orcamento: 'Garantia de 6 meses.', qr_link: 'https://exemplo.test', qr_legenda: 'Veja as obras' });
  expect(await row('select default_validity_days d, quote_footer f, qr_code_url u, qr_code_label l from companies where id=$1', [company]))
    .toEqual({ d: 21, f: 'Garantia de 6 meses.', u: 'https://exemplo.test', l: 'Veja as obras' });
  expect((await row('select pdf_generated_at p from quotes where id=$1', [old])).p).toBeNull();
  const id = await quote('create_window_quote');
  expect((await row('select (valid_until = current_date+21) ok from quotes where id=$1', [id])).ok).toBe(true);
  await expect(save({ validade_dias: '0' })).rejects.toThrow(/1 a 365/);
  await expect(save({ qr_link: 'javascript:alert(1)' })).rejects.toThrow(/http/);
  await expect(save({ qualquer: 'x' })).rejects.toThrow(/desconhecido/);
});

test('todo texto da tela é aceito pelo banco', async () => {
  const keys = SYSTEM_TEXT_GROUPS.flatMap((g) => g.fields.map((f) => f.key)).filter((k) => !isCompanyColumn(k));
  await save(Object.fromEntries(keys.map((k) => [k, 'teste'])));
  expect((await row('select count(*)::int n from system_texts where company_id=$1', [company])).n).toBe(keys.length);
  await save(Object.fromEntries(keys.map((k) => [k, ''])));
});

test('só administrador ou gerente salva', async () => {
  await as(seller);
  await expect(save({ prazo_calhas: 'x' })).rejects.toThrow(/administrador ou gerente/);
  await as(manager);
});

test('mensagem de serviço concluído: a original é a mesma do código e a editada é usada', async () => {
  const first = await finishedOrder();
  const vars = { saudacao: 'Olá, Marcos!', nome: 'Marcos', empresa: 'Textos', servico: 'serviço do seu pedido', numero: first.number, motivo: '' };
  expect(first.body).toBe(fillTemplate(SYSTEM_TEXT_DEFAULTS.msg_concluido, vars));
  await save({ msg_concluido: '{saudacao} Terminamos o {numero}. Obrigado, {nome}!\r\nEquipe {empresa}' });
  const second = await finishedOrder();
  expect(second.body).toBe(`Olá, Marcos! Terminamos o ${second.number}. Obrigado, Marcos!\nEquipe Textos`);
});
