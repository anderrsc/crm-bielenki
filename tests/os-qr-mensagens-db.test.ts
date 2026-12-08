import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

let db: PGlite, company: string, client: string, type: string, seq = 0;
const manager = "00000000-0000-4000-8000-0000000000a9";
const seller = "00000000-0000-4000-8000-0000000000aa";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const rows = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, any>>(sql, args)).rows;
const as = (id: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);

async function newOrder(total = 1000, sheet: object | null = null) {
  seq++;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,$5) returning id", [company, `VEN-M${seq}`, client, type, total])).id;
  const entry = total ? (await row("insert into financial_entries(company_id,entry_type,origin,client_id,sale_id,description,total_amount,due_date) values($1,'receber','venda',$2,$3,'Saldo',$4,current_date+30) returning id", [company, client, sale, total])).id : null;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id", [company, `PED-M${seq}`, sale, client, type])).id as string;
  if (sheet) await row("select save_factory_sheet($1,$2::jsonb)", [order, JSON.stringify(sheet)]);
  return { order, sale, entry };
}
const install = (order: string) => db.query("update orders set installation_status='concluida' where id=$1", [order]);
const closing = (order: string) => row("select id,stage from os_closings where order_id=$1", [order]);
const messages = (order: string) => rows("select id,kind,status,body from os_messages where order_id=$1 order by created_at,kind", [order]);
const pay = (entry: string, value: number) => row("select register_payment($1,$2,current_date,'pix')", [entry, value]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'msg@test.invalid'),($2,'msg-v@test.invalid')", [manager, seller]);
  company = (await row("select bootstrap_company('Mensagens',null,$1) id", [manager])).id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Vendedora')", [seller, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'vendedor')", [company, seller]);
  await as(manager);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Marcos Pereira','47999990555') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("concluido: fica aguardando aprovacao; confirmou -> aguardando pagamento -> baixa conclui; estorno reabre", async () => {
  const { order, entry } = await newOrder();
  await install(order);
  expect((await closing(order)).stage).toBe("aguardando_confirmacao");
  const [m] = await messages(order);
  expect(m).toMatchObject({ kind: "concluido", status: "pendente" });
  expect(m.body).toContain("Olá, Marcos!");
  expect(m.body).toContain("vistoria");
  expect(m.body).not.toMatch(/R\$/);
  await pay(entry!, 400); // pagar antes da confirmação não conclui
  expect((await closing(order)).stage).toBe("aguardando_confirmacao");
  expect((await row("select os_confirm_satisfaction($1) s", [(await closing(order)).id])).s).toBe("aguardando_pagamento");
  expect((await messages(order))[0].status).toBe("dispensada");
  const payment = (await row("select register_payment($1,600,current_date,'pix') id", [entry])).id;
  expect((await closing(order)).stage).toBe("concluido");
  expect((await row("select operational_status,next_action from orders where id=$1", [order]))).toEqual({ operational_status: "finalizado", next_action: null });
  await row("select reverse_payment($1)", [payment]);
  expect((await closing(order)).stage).toBe("aguardando_pagamento");
});

test("ja pago: confirmar leva direto a concluido", async () => {
  const { order, entry } = await newOrder(200);
  await pay(entry!, 200);
  await install(order);
  expect((await row("select os_confirm_satisfaction($1,true) s", [(await closing(order)).id])).s).toBe("concluido");
  expect(await row("select without_reply from os_closings where order_id=$1", [order])).toEqual({ without_reply: true });
});

test("instalacao pelo sistema tambem abre o acompanhamento uma unica vez, com o vencimento de amanha", async () => {
  const { order, entry } = await newOrder();
  const i = (await row("insert into installations(company_id,order_id,status) values($1,$2,'agendada') returning id", [company, order])).id;
  await db.query("update installation_checklists set completed=true where installation_id=$1", [i]);
  expect((await messages(order)).length).toBe(1);
  expect((await row("select due_date - current_date d from financial_entries where id=$1", [entry])).d).toBe(1);
  expect((await row("select os_queue_installed($1) q", [order])).q).toBe(false);
});

test("nao concluido: mensagem sem a anotacao interna e nada no financeiro; conclusao dispensa a antiga", async () => {
  const { order, sale } = await newOrder();
  const event = (reason: string) => db.query("insert into install_events(company_id,order_id,step,worker_name,details) values($1,$2,'nao_concluido','Ana',$3)", [company, order, JSON.stringify({ motivo: reason, observacao: "SEGREDO interno" })]);
  await event("Chuva");
  await event("Outro");
  const list = await messages(order);
  expect(list.map(x => x.status).sort()).toEqual(["dispensada", "pendente"]);
  expect(list.find(x => x.status === "dispensada")!.body).toContain("condições do tempo");
  expect(JSON.stringify(list)).not.toContain("SEGREDO");
  expect(await closing(order)).toBeUndefined();
  expect((await row("select due_date - current_date d from financial_entries where sale_id=$1", [sale])).d).toBe(30);
  await install(order);
  expect((await messages(order)).filter(x => x.status === "pendente").map(x => x.kind)).toEqual(["concluido"]);
});

test("retirada: sem pesquisa; com saldo aguarda pagamento e conclui na baixa", async () => {
  const { order, entry } = await newOrder(300, { pickup: true });
  await install(order);
  expect((await closing(order)).stage).toBe("aguardando_pagamento");
  expect(await messages(order)).toEqual([]);
  await pay(entry!, 300);
  expect((await closing(order)).stage).toBe("concluido");
});

test("envio: so gerencia, uma vez, com texto editado; falha permite tentar de novo", async () => {
  const { order } = await newOrder();
  await install(order);
  const id = (await messages(order))[0].id;
  await as(seller);
  try {
    await expect(row("select os_claim_message($1)", [id])).rejects.toThrow(/gerência/);
    await expect(row("select * from os_closing_board()")).rejects.toThrow(/gerência/);
  } finally { await as(manager); }
  expect((await row("select (os_claim_message($1,'Texto novo')).body b", [id])).b).toBe("Texto novo");
  expect((await row("select (os_claim_message($1)).id i", [id])).i).toBeNull();
  await row("select os_message_result($1,'sem conexão')", [id]);
  expect((await row("select (os_claim_message($1)).id i", [id])).i).toBe(id);
  await row("select os_message_result($1)", [id]);
  expect(await row("select status, sent_at is not null s from os_messages where id=$1", [id])).toEqual({ status: "enviada", s: true });
  await row("select os_dismiss_message($1)", [id]);
  expect((await messages(order))[0].status).toBe("enviada");
});

test("lembrete de 2 dias sem resposta sai uma vez; painel mostra o saldo", async () => {
  await db.query("update os_closings set reminded_at=now()");
  const { order } = await newOrder(750);
  await install(order);
  expect(await rows("select * from os_collect_reminders()")).toEqual([]);
  await db.query("update os_closings set installed_at=now()-interval '3 days' where order_id=$1", [order]);
  expect(await rows("select client_name,message_sent from os_collect_reminders()")).toEqual([{ client_name: "Marcos Pereira", message_sent: false }]);
  expect(await rows("select * from os_collect_reminders()")).toEqual([]);
  expect((await row("select balance::int b, stage from os_closing_board() where order_id=$1", [order]))).toEqual({ b: 750, stage: "aguardando_confirmacao" });
  const id = (await closing(order)).id;
  await expect(row("select os_add_payment_message($1,'x')", [id])).rejects.toThrow(/não está aguardando pagamento/);
  await row("select os_lia_confirm($1,$2,$3)", [company, manager, id]);
  await row("select os_add_payment_message($1,'Dados do Pix')", [id]);
  expect((await messages(order)).find(m => m.kind === "pagamento")).toMatchObject({ status: "pendente", body: "Dados do Pix" });
});

test("manutencao concluida abre acompanhamento; funcoes do servidor nao ficam abertas", async () => {
  const s = (await row("insert into service_orders(company_id,service_number,client_id,kind,description,billing,expected_amount) values($1,'x',$2,'manutencao_calhas','d','cobrado',120) returning id", [company, client])).id;
  await row("select service_complete($1,'feito',120)", [s]);
  expect(await row("select stage from os_closings where service_id=$1", [s])).toEqual({ stage: "aguardando_confirmacao" });
  const entry = (await row("select financial_entry_id e from service_orders where id=$1", [s])).e;
  await row("select os_confirm_satisfaction((select id from os_closings where service_id=$1))", [s]);
  await pay(entry, 120);
  expect(await row("select stage from os_closings where service_id=$1", [s])).toEqual({ stage: "concluido" });
  for (const fn of ["os_lia_claim_message(uuid,uuid,uuid,text)", "os_lia_confirm(uuid,uuid,uuid)", "os_message_result(uuid,text)", "os_queue_installed(uuid)", "os_collect_reminders()"])
    expect(await row("select has_function_privilege('anon',$1,'execute') a, has_function_privilege('authenticated',$1,'execute') b", [`public.${fn}`])).toEqual({ a: false, b: false });
});
