import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Contrato e entrada: só quem acessa o Financeiro, trilha marcada pelo contrato e pelo recebido, parcelas na venda.
const manager = "00000000-0000-4000-8000-0000000000c1", worker = "00000000-0000-4000-8000-0000000000c2",
  finance = "00000000-0000-4000-8000-0000000000c3", outsider = "00000000-0000-4000-8000-0000000000c4";
let db: PGlite, company: string, order: string, sale: string, entryId: string;
async function rows(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows; }
async function row(query: string, args: unknown[] = []) { return (await rows(query, args))[0]; }
async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return await fn(); } finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]); }
}
const data = (extra: Record<string, unknown> = {}) => ({
  total: 1000, items: [], blocks: [], entry: [{ amount: 300, method: "dinheiro", due: null, note: "" }, { amount: 300, method: "pix", due: null, note: "" }],
  balance: [{ amount: 400, method: "pix", due: "2031-03-01", note: "" }], ...extra,
});
const save = async (value: unknown, user = manager) => (await as(user, () => row("select save_contract($1,$2::jsonb) id", [order, JSON.stringify(value)]))).id as string;
const sign = (id: string, path: string | null = null, user = manager) => as(user, () => row("select sign_contract($1,current_date,$2,$3)", [id, path, path ? "contrato.pdf" : null]));
const stage = async (key: string) => (await row("select status::text status, state_source from order_checklist_items where order_id=$1 and stage_key=$2", [order, key]));
const pay = (amount: number) => row("select register_payment($1,$2,current_date,'pix')", [entryId, amount]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'g@test.invalid'),($2,'p@test.invalid'),($3,'f@test.invalid'),($4,'o@test.invalid')", [manager, worker, finance, outsider]);
  company = (await row("select bootstrap_company('Contratos',null,$1) id", [manager])).id;
  await row("select bootstrap_company('Outra',null,$1) id", [outsider]);
  for (const [user, role] of [[worker, "producao"], [finance, "financeiro"]]) {
    await db.query("insert into profiles(id,company_id,full_name,status) values($1,$2,$3,'ativo') on conflict (id) do update set company_id=excluded.company_id, full_name=excluded.full_name, status='ativo'", [user, company, role]);
    await db.query("delete from user_roles where profile_id=$1", [user]);
    await db.query("insert into user_roles(profile_id,company_id,role) values($1,$2,$3)", [user, company, role]);
  }
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  await db.exec("grant usage on schema auth to authenticated; grant usage on schema storage to authenticated; grant select,insert,delete on storage.objects to authenticated");  const client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Contrato','47999990333') returning id", [company])).id;
  const type = (await row("select id from sale_types where company_id=$1 and name ilike 'Esquadrias%' limit 1", [company])).id;
  const quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,'ORC-K1',$2,$3,1000) returning id", [company, client, type])).id;
  await row("insert into quote_items(quote_id,company_id,product,unit,quantity,unit_price) values($1,$2,'Janela','un',1,1000)", [quote, company]);
  sale = (await as(manager, () => row("select approve_quote($1) id", [quote]))).id;
  order = (await row("select id from orders where sale_id=$1", [sale])).id;
  entryId = (await row("select id from financial_entries where sale_id=$1", [sale])).id;
});
afterAll(async () => { await db?.close(); });

test("modelo e contrato são só de quem acessa o Financeiro", async () => {
  const template = { title: "Contrato", contractor: "", signer: "", intro: "", blocks: [] };
  await expect(as(worker, () => row("select save_contract_template($1::jsonb)", [JSON.stringify(template)]))).rejects.toThrow(/Financeiro/);
  await expect(save(data(), worker)).rejects.toThrow(/Financeiro/);
  await as(finance, () => row("select save_contract_template($1::jsonb)", [JSON.stringify(template)]));
  expect(await as(worker, () => rows("select * from contract_templates"))).toHaveLength(0);
  expect(await as(outsider, () => rows("select * from contract_templates"))).toHaveLength(0);
  expect(await as(finance, () => rows("select * from contract_templates"))).toHaveLength(1);
  await expect(as(finance, () => row("update contract_templates set title='x'"))).rejects.toThrow(/permission denied/);
});

test("rascunho põe o contrato em andamento; assinado conclui a etapa e a entrada passa a valer o combinado", async () => {
  expect((await stage("contrato")).status).toBe("pendente");
  const id = await save(data(), finance);
  expect(await save(data(), finance)).toBe(id);
  expect(await row("select version,status,total,entry_amount from contracts where id=$1", [id])).toMatchObject({ version: 1, status: "rascunho", total: "1000.00", entry_amount: "600.00" });
  expect((await stage("contrato")).status).toBe("em_andamento");
  expect(await as(worker, () => rows("select * from contracts"))).toHaveLength(0);

  await pay(500);
  // Sem contrato assinado vale a metade da venda.
  expect((await stage("entrada")).status).toBe("concluido");
  await expect(sign(id, "outra-empresa/pedido/x.pdf")).rejects.toThrow(/Arquivo inválido/);
  await sign(id, `${company}/${order}/contrato.pdf`);
  expect((await stage("contrato")).status).toBe("concluido");
  expect((await stage("entrada")).status).toBe("em_andamento");
});

test("lança entrada e saldo como parcelas, distribuindo o que já foi pago", async () => {
  const id = (await row("select id from contracts where order_id=$1 and status='assinado'", [order])).id;
  await expect(as(worker, () => row("select launch_contract_installments($1)", [id]))).rejects.toThrow(/Financeiro/);
  expect((await as(finance, () => row("select launch_contract_installments($1) n", [id]))).n).toBe(3);
  const parts = await rows("select installment_number n, amount, paid_amount, status, due_date::text due from financial_installments where financial_entry_id=$1 order by 1", [entryId]);
  expect(parts.map((p) => [Number(p.amount), Number(p.paid_amount), p.status])).toEqual([[300, 300, "paga"], [300, 200, "parcial"], [400, 0, "aberta"]]);
  expect(parts[2].due).toBe("2031-03-01");
  expect(await row("select installment_count, paid_amount from financial_entries where id=$1", [entryId])).toMatchObject({ installment_count: 3, paid_amount: "500.00" });
  expect(Number((await row("select count(*) n from payments where financial_entry_id=$1", [entryId])).n)).toBe(1);
  await pay(100);
  expect((await stage("entrada")).status).toBe("concluido");
});

test("mudar um contrato assinado cria versão nova; parcelas que não fecham com a venda são recusadas", async () => {
  const first = (await row("select id from contracts where order_id=$1", [order])).id;
  const second = await save(data({ total: 1200, balance: [{ amount: 600, method: "pix", due: null, note: "" }] }));
  expect(second).not.toBe(first);
  expect((await row("select status from contracts where id=$1", [first])).status).toBe("assinado");
  await expect(as(manager, () => row("select launch_contract_installments($1)", [second]))).rejects.toThrow(/assinado/);
  await expect(as(manager, () => row("select unsign_contract($1)", [first]))).rejects.toThrow(/rascunho/);
  await sign(second);
  expect((await row("select status from contracts where id=$1", [first])).status).toBe("substituido");
  await expect(as(manager, () => row("select launch_contract_installments($1)", [second]))).rejects.toThrow(/somam 1200/);
  await as(manager, () => row("select unsign_contract($1)", [second]));
  expect((await row("select status from contracts where id=$1", [first])).status).toBe("assinado");
  expect((await row("select status from contracts where id=$1", [second])).status).toBe("rascunho");
  await as(manager, () => row("select delete_contract_draft($1)", [second]));
  await expect(as(manager, () => row("select delete_contract_draft($1)", [first]))).rejects.toThrow(/rascunho/);
});

test("o arquivo assinado fica na pasta da empresa e só o Financeiro alcança", async () => {
  // Gravar no storage avalia as políticas de todos os anexos; no Supabase estas leituras já existem (o RLS continua valendo).
  await db.exec("grant select on all tables in schema public to authenticated");
  const add = (user: string, name: string) => as(user, () => row("insert into storage.objects(bucket_id,name) values('contracts',$1) returning id", [name]));
  await add(finance, `${company}/${order}/contrato.pdf`);
  await expect(add(worker, `${company}/${order}/outro.pdf`)).rejects.toThrow(/row-level security/);
  expect(await as(worker, () => rows("select * from storage.objects where bucket_id='contracts'"))).toHaveLength(0);
});

test("o que uma pessoa marcou na trilha continua valendo", async () => {
  await as(manager, () => row("select set_work_stages($1,$2::jsonb)", [order, JSON.stringify([{ stage: "contrato", action: "pular" }])]));
  await save(data());
  expect((await row("select skipped from order_checklist_items where order_id=$1 and stage_key='contrato'", [order])).skipped).toBe(true);
});
