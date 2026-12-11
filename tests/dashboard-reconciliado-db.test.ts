import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from './helpers/database';

// QA-007: o funil é por coorte (nunca passa de 100%) e as contagens por etapa fecham com os pedidos ativos.
let db: PGlite, company: string, type: string;
const user = '00000000-0000-4000-8000-0000000007e1';
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const exec = async () => { const r = (await row('select dashboard_executivo() r')).r; return (typeof r === 'string' ? JSON.parse(r) : r) as Record<string, any>; };
async function client(name: string) { return (await row("insert into clients(company_id,name) values($1,$2) returning id", [company, name])).id as string; }
async function lead(clientId: string) { await db.query("insert into leads(company_id,client_id,name) values($1,$2,'Lead')", [company, clientId]); }
async function sale(clientId: string, n: string) {
  const s = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,100) returning id", [company, n, clientId, type])).id;
  await db.query("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5)", [company, 'P-' + n, s, clientId, type]);
}

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'dash@test.invalid')", [user]);
  company = (await row("select bootstrap_company('Dash',null,$1) id", [user])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  type = (await row('select id from sale_types where company_id=$1 limit 1', [company])).id;
});
afterAll(async () => { await db?.close(); });

test('muitas vendas e orçamentos de clientes antigos não levam o funil acima de 100%', async () => {
  const novo = await client('Lead novo');
  await lead(novo);
  for (let i = 0; i < 5; i++) await sale(await client('Antigo ' + i), 'V' + i); // vendas do mês de clientes que não são leads do mês
  const d = await exec();
  expect(d.funil_leads).toBe(1);
  expect(d.funil_vendas).toBeLessThanOrEqual(d.funil_leads);
  expect(d.funil_orcamentos).toBeLessThanOrEqual(d.funil_leads);
  expect(Number(d.taxa_conversao)).toBeGreaterThanOrEqual(0);
  expect(Number(d.taxa_conversao)).toBeLessThanOrEqual(100);
});

test('lead que virou venda entra na coorte e a taxa é vendas/leads do mês', async () => {
  const c = await client('Lead que comprou');
  await lead(c);
  await sale(c, 'VC');
  const d = await exec();
  expect(d.funil_leads).toBe(2);
  expect(d.funil_vendas).toBe(1);
  expect(Number(d.taxa_conversao)).toBe(50);
});

test('contagem por etapa soma exatamente os pedidos ativos e "Em produção" usa a mesma etapa da lista', async () => {
  const counts = (await db.query<{ etapa: string; quantidade: number }>('select * from order_etapa_counts()')).rows;
  const active = (await row("select count(*)::int n from v_order_overview where operational_status not in ('finalizado','cancelado')")).n;
  expect(counts.reduce((s, r) => s + Number(r.quantidade), 0)).toBe(active);
  expect(active).toBeGreaterThan(0);
  const d = await exec();
  const emProducao = counts.filter(r => r.etapa.startsWith('Produção: ')).reduce((s, r) => s + Number(r.quantidade), 0);
  expect(Number(d.em_producao)).toBe(emProducao);
});
