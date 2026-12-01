import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

let db: PGlite, company: string, client: string, type: string, seq = 0;
const manager = "00000000-0000-4000-8000-0000000000f1";
const installer = "00000000-0000-4000-8000-0000000000f2"; // cargo instalador: não é escritório nem vê horários
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const as = (id: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
let keys = 0;
const key = () => `22222222-2222-4222-8222-${String(++keys).padStart(12, "0")}`;
const ORDER_CHECKS = ["pecas", "dobradas", "conferencia", "materiais", "ferramentas"];

async function newOrder(items: [string, string][] = [["Calha Coletora", "Calhas | 0.5mm | 200 mm | Aluminio Natural"]], sheet: object | null = { screws: "Inox" }) {
  seq++;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,1000) returning id", [company, `VEN-IN${seq}`, client, type])).id;
  await db.query("insert into financial_entries(company_id,entry_type,origin,client_id,sale_id,description,total_amount,due_date) values($1,'receber','venda',$2,$3,'Saldo',1000,current_date+30)", [company, client, sale]);
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id", [company, `PED-IN${seq}`, sale, client, type])).id as string;
  for (const [product, description] of items) await db.query("insert into order_items(company_id,order_id,product,description,unit,quantity) values($1,$2,$3,$4,'metro',10)", [company, order, product, description]);
  if (sheet) await row("select save_factory_sheet($1,$2::jsonb)", [order, JSON.stringify(sheet)]);
  return { order, sale };
}
/** Corte autorizado e fábrica finalizada (pelo QR da fábrica). */
async function factoryDone(order: string, phase = 1) {
  if (phase === 1) { await row("select order_measure_decision($1,false)", [order]); await row("select order_release_cut($1)", [order]); }
  else await row("select factory_release_phase($1,2)", [order]);
  const t = (await row("select os_qr_link($1) t", [order])).t;
  const checks = ["pecas", "espessura", "cor", "cabeceira", "entrega", "especiais", "suporte", "condutores", "parafusos"];
  await row("select factory_qr_step($1,'dobrado',$2,'ana',$3)", [t, phase, checks]);
  await row("select factory_qr_step($1,'finalizar',$2,'ana',$3)", [t, phase, checks]);
}
const link = async (order: string) => (await row("select os_install_link($1) t", [order])).t as string;
const serviceLink = async (id: string) => (await row("select os_install_link(null,$1) t", [id])).t as string;
type Extra = { checks?: string[]; at?: string | null; reason?: string | null; note?: string | null; media?: string[]; phase?: number; key?: string };
const step = async (t: string, name: string, x: Extra = {}) => (await row("select install_qr_step($1,$2,$3,'carlos  souza',$4,$5,$6,$7,$8,$9) r",
  [t, name, x.phase ?? 1, x.key ?? key(), x.checks ?? [], x.at ?? null, x.reason ?? null, x.note ?? null, x.media ?? []])).r;
const state = async (t: string) => (await row("select install_qr_state($1) s", [t])).s;
const photo = (job: string) => [`${company}/${job}/campo/foto.jpg`];
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'in@test.invalid'),($2,'in-obra@test.invalid')", [manager, installer]);
  company = (await row("select bootstrap_company('Instalacao',null,$1) id", [manager])).id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Instalador')", [installer, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'instalador')", [company, installer]);
  await as(manager);
  client = (await row("insert into clients(company_id,name,phone,address,city) values($1,'Cliente Obra','47999990444','Rua B, 20','Jaraguá') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("agenda e instalacao so liberam depois da fabrica", async () => {
  const { order } = await newOrder();
  const insert = () => db.query("insert into operational_events(company_id,event_type,title,client_id,order_id,starts_at) values($1,'instalacao','Inst',$2,$3,now()+interval '1 day')", [company, client, order]);
  await expect(insert()).rejects.toThrow(/depois que a fábrica finalizar/);
  const t = await link(order);
  expect((await state(t)).phases[0].ready).toBe(false);
  await expect(step(t, "agendar", { at: tomorrow() })).rejects.toThrow(/fábrica ainda não finalizou/);
  await factoryDone(order);
  await insert();
});

test("pedido antigo sem OS preenchida continua agendando normalmente", async () => {
  const { order } = await newOrder(undefined, null);
  await db.query("insert into operational_events(company_id,event_type,title,client_id,order_id,starts_at) values($1,'instalacao','Antigo',$2,$3,now()+interval '1 day')", [company, client, order]);
});

test("conferir, agendar, sair e concluir: integra instalacao, agenda, producao e financeiro", async () => {
  const { order, sale } = await newOrder();
  await factoryDone(order);
  const t = await link(order);
  await expect(step(t, "saindo")).rejects.toThrow(/conferência antes de sair/);
  await expect(step(t, "conferido", { checks: ["pecas"] })).rejects.toThrow(/Marque todos/);
  await step(t, "conferido", { checks: ORDER_CHECKS });
  const at = tomorrow();
  await step(t, "agendar", { at });
  await step(t, "agendar", { at });
  expect(await row("select count(*)::int n from operational_events where order_id=$1", [order])).toEqual({ n: 1 });
  await step(t, "saindo");
  expect((await row("select status, starts_at = $2::timestamptz mesmo from operational_events where order_id=$1", [order, at]))).toEqual({ status: "em_andamento", mesmo: true });
  await expect(step(t, "concluido")).rejects.toThrow(/foto/);
  await expect(step(t, "concluido", { media: ["outra/pasta/a.jpg"] })).rejects.toThrow(/Arquivo inválido/);
  await as("00000000-0000-0000-0000-000000000000"); // celular sem login
  const done = key();
  try {
    expect(await step(t, "concluido", { media: photo(order), key: done })).toMatchObject({ final: true });
    expect(await step(t, "concluido", { media: photo(order), key: done })).toMatchObject({ repeated: true });
  } finally { await as(manager); }
  expect(await row("select installation_status from orders where id=$1", [order])).toEqual({ installation_status: "concluida" });
  expect(await row("select status, count(*) over()::int n from installations where order_id=$1", [order])).toEqual({ status: "concluida", n: 1 });
  expect(await row("select status from operational_events where order_id=$1", [order])).toEqual({ status: "concluido" });
  expect((await row("select current_step from production_orders where order_id=$1", [order])).current_step).toBe(7);
  expect((await row("select due_date = current_date+1 ok from financial_entries where sale_id=$1", [sale])).ok).toBe(true);
  expect((await state(t)).phases[0]).toMatchObject({ done: true, done_by: "Carlos Souza" });
});

const conclude = (order: string) => row("insert into installations(company_id,order_id,status) values($1,$2,'agendada') returning id", [company, order])
  .then(async i => { await db.query("update installation_checklists set completed=true where installation_id=$1", [i.id]); });

test("vencimento: so o ultimo lancamento em aberto vai para amanha; entrada e contas a pagar ficam", async () => {
  const { order, sale } = await newOrder(undefined, null);
  await db.query("update financial_entries set description='Saldo' where sale_id=$1", [sale]);
  await db.query("insert into financial_entries(company_id,entry_type,origin,client_id,sale_id,description,total_amount,due_date) values($1,'receber','venda',$2,$3,'Entrada',200,current_date-2)", [company, client, sale]);
  await db.query("insert into financial_entries(company_id,entry_type,origin,sale_id,description,total_amount,due_date) values($1,'pagar','manual',$2,'Comissao',50,current_date+60)", [company, sale]);
  await conclude(order);
  expect((await db.query("select description, due_date - current_date d from financial_entries where sale_id=$1 order by description", [sale])).rows)
    .toEqual([{ description: "Comissao", d: 60 }, { description: "Entrada", d: -2 }, { description: "Saldo", d: 1 }]);
});

test("vencimento parcelado: muda so a ultima parcela; as anteriores seguem combinadas", async () => {
  const { order, sale } = await newOrder(undefined, null);
  const entry = (await row("select id from financial_entries where sale_id=$1", [sale])).id;
  for (const [n, days] of [[1, 5], [2, 35], [3, 65]]) await db.query("insert into financial_installments(company_id,financial_entry_id,installment_number,amount,due_date) values($1,$2,$3,333,current_date+$4::int)", [company, entry, n, days]);
  await conclude(order);
  expect((await db.query<{ d: number }>("select due_date - current_date d from financial_installments where financial_entry_id=$1 order by installment_number", [entry])).rows.map(r => r.d)).toEqual([5, 35, 1]);
  expect((await row("select due_date - current_date d from financial_entries where id=$1", [entry])).d).toBe(30);
});

test("horarios so para gerencia; estado publico nao tem valores", async () => {
  const { order } = await newOrder();
  await factoryDone(order);
  const t = await link(order);
  await step(t, "conferido", { checks: ORDER_CHECKS });
  const publicState = await state(t);
  expect(publicState.phases[0]).not.toHaveProperty("checked_at");
  expect(publicState.factory).not.toHaveProperty("phases");
  expect(JSON.stringify(publicState)).not.toMatch(/total_amount|unit_price|open_amount|"1000/);
  expect((await row("select install_office_state($1) s", [order])).s.phases[0]).toHaveProperty("checked_at");
  await as(installer);
  try { expect((await row("select install_office_state($1) s", [order])).s.phases[0]).not.toHaveProperty("checked_at"); }
  finally { await as(manager); }
});

test("nao concluido: exige motivo, reagenda e nao mexe no financeiro", async () => {
  const { order, sale } = await newOrder();
  await factoryDone(order);
  const t = await link(order);
  await step(t, "conferido", { checks: ORDER_CHECKS });
  await step(t, "agendar", { at: tomorrow() });
  const before = await row("select due_date::text d, open_amount from financial_entries where sale_id=$1", [sale]);
  await expect(step(t, "nao_concluido")).rejects.toThrow(/motivo/);
  await expect(step(t, "nao_concluido", { reason: "Outro" })).rejects.toThrow(/Escreva o motivo/);
  await step(t, "nao_concluido", { reason: "Chuva" });
  expect(await row("select due_date::text d, open_amount from financial_entries where sale_id=$1", [sale])).toEqual(before);
  expect(await row("select installation_status, next_action from orders where id=$1", [order])).toEqual({ installation_status: "nao_agendada", next_action: "Reagendar instalação: Chuva" });
  expect(await row("select status from operational_events where order_id=$1", [order])).toEqual({ status: "reagendado" });
  expect(await row("select count(*)::int n from installations where order_id=$1", [order])).toEqual({ n: 0 });
  expect((await state(t)).phases[0]).toMatchObject({ failed: true, fail_reason: "Chuva", checked: false });
  await step(t, "conferido", { checks: ORDER_CHECKS });
  await step(t, "agendar", { at: tomorrow() });
  expect(await row("select count(*)::int n from operational_events where order_id=$1", [order])).toEqual({ n: 2 });
});

test("platibanda: concluir a fase 1 nao fecha o pedido nem cobra; a fase 2 fecha", async () => {
  const { order, sale } = await newOrder([["Calha Platibanda", "Calhas | 0.5mm | 400 mm | Aluminio Natural"], ["Rufo Chapéu", "Rufos | 0.5mm | 200 mm | Aluminio Natural"]], { screws: "Inox", split_phases: true });
  await factoryDone(order);
  const t = await link(order);
  await step(t, "conferido", { checks: ORDER_CHECKS });
  expect(await step(t, "concluido", { media: photo(order) })).toMatchObject({ final: false });
  expect(await row("select installation_status from orders where id=$1", [order])).toEqual({ installation_status: "nao_agendada" });
  expect((await row("select due_date = current_date+30 ok from financial_entries where sale_id=$1", [sale])).ok).toBe(true);
  await expect(step(t, "conferido", { checks: ORDER_CHECKS, phase: 2 })).rejects.toThrow(/fábrica ainda não finalizou/);
  await factoryDone(order, 2);
  await step(t, "conferido", { checks: ORDER_CHECKS, phase: 2 });
  expect(await step(t, "concluido", { media: photo(order), phase: 2 })).toMatchObject({ final: true });
  expect(await row("select installation_status from orders where id=$1", [order])).toEqual({ installation_status: "concluida" });
});

test("retirada: sempre libera com saldo, registra quem levou; QR de instalacao nao vale", async () => {
  const { order } = await newOrder(undefined, { screws: "Inox", pickup: true });
  await expect(row("select os_pickup_handover($1,'joao cliente')", [order])).rejects.toThrow(/ainda não marcou/);
  await factoryDone(order);
  await expect(step(await link(order), "conferido", { checks: ORDER_CHECKS })).rejects.toThrow(/retirada/);
  await as(installer);
  try { await expect(row("select os_pickup_handover($1,'joao')", [order])).rejects.toThrow(/escritório|permiss/i); }
  finally { await as(manager); }
  await row("select os_pickup_handover($1,'joao  da silva')", [order]);
  expect((await row("select details->>'retirado_por' quem, (details->>'saldo_em_aberto')::numeric::int saldo from install_events where order_id=$1 and step='retirado'", [order]))).toEqual({ quem: "Joao da Silva", saldo: 1000 });
  expect(await row("select installation_status, next_action from orders where id=$1", [order])).toEqual({ installation_status: "concluida", next_action: "Retirado: receber o saldo" });
});

test("manutencao: com valor gera uma conta vencendo amanha; sem valor fica para o escritorio", async () => {
  const create = async (amount: number | null, billing = "cobrado") => (await row("insert into service_orders(company_id,service_number,client_id,kind,description,billing,expected_amount) values($1,'x',$2,'manutencao_calhas','Vazamento',$3,$4) returning id", [company, client, billing, amount])).id as string;
  const paid = await create(250);
  const t = await serviceLink(paid);
  expect(await state(t)).toMatchObject({ type: "servico", description: "Vazamento" });
  await step(t, "conferido", { checks: ["materiais", "ferramentas"] });
  await step(t, "agendar", { at: tomorrow() });
  expect(await row("select status from service_orders where id=$1", [paid])).toEqual({ status: "visita_agendada" });
  await step(t, "saindo");
  await step(t, "concluido", { media: photo(paid) });
  expect(await row("select s.status, f.total_amount::int v, f.due_date = current_date+1 amanha from service_orders s join financial_entries f on f.id=s.financial_entry_id where s.id=$1", [paid])).toEqual({ status: "concluido", v: 250, amanha: true });
  const open = await create(null);
  const t2 = await serviceLink(open);
  await step(t2, "conferido", { checks: ["materiais", "ferramentas"] });
  expect(await step(t2, "concluido", { media: photo(open) })).toMatchObject({ waiting_office: true });
  expect(await row("select status, financial_entry_id from service_orders where id=$1", [open])).toEqual({ status: "em_atendimento", financial_entry_id: null });
  const back = await create(0, "gratuito");
  const t3 = await serviceLink(back);
  await step(t3, "nao_concluido", { reason: "Cliente ausente" });
  expect(await row("select status from service_orders where id=$1", [back])).toEqual({ status: "necessita_retorno" });
  const issue = (await row("select install_qr_issue($1,'ana','falta_material','',$2,$3) id", [t3, [], key()])).id;
  await row("select factory_resolve_issue($1)", [issue]);
});

test("links: funcoes publicas so pelo servidor; link da fabrica nao serve para instalar", async () => {
  const { order } = await newOrder();
  const factory = (await row("select os_qr_link($1) t", [order])).t;
  await expect(state(factory)).rejects.toThrow(/LINK_INVALIDO/);
  const old = await link(order);
  const fresh = (await row("select os_install_link($1,null,true) t", [order])).t;
  await expect(state(old)).rejects.toThrow(/LINK_INVALIDO/);
  expect((await state(fresh)).order_id).toBe(order);
  await row("select os_qr_revoke($1)", [order]); // cancelar o da fábrica mantém o da instalação
  expect((await state(fresh)).order_id).toBe(order);
  await row("select os_install_revoke($1)", [order]);
  await expect(state(fresh)).rejects.toThrow(/LINK_INVALIDO/);
  for (const fn of ["install_qr_state(text)", "install_qr_step(text,text,int,text,uuid,text[],timestamptz,text,text,text[])", "install_qr_issue(text,text,text,text,text[],uuid)"])
    expect(await row("select has_function_privilege('anon',$1,'execute') a, has_function_privilege('authenticated',$1,'execute') b", [`public.${fn}`])).toEqual({ a: false, b: false });
});
