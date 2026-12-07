import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

let db: PGlite, company: string, client: string, type: string, seq = 0;
const manager = "00000000-0000-4000-8000-0000000000d1";
const worker = "00000000-0000-4000-8000-0000000000d2"; // cargo produção: mexe no pedido, não autoriza corte
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const as = (id: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
type Item = [string, string];
async function newOrder(items: Item[], legacy = false) {
  seq++;
  const sale = (await row("insert into sales(company_id,sale_number,client_id,sale_type_id,total) values($1,$2,$3,$4,987.65) returning id", [company, `VEN-QR${seq}`, client, type])).id;
  const order = (await row("insert into orders(company_id,order_number,sale_id,client_id,sale_type_id) values($1,$2,$3,$4,$5) returning id", [company, `PED-QR${seq}`, sale, client, type])).id as string;
  if (legacy) await db.query("update orders set op_stage=null where id=$1", [order]);
  for (const [product, description] of items) await db.query("insert into order_items(company_id,order_id,product,description,unit,quantity) values($1,$2,$3,$4,'metro',10)", [company, order, product, description]);
  return order;
}
const save = (order: string, data: object) => row("select save_factory_sheet($1,$2::jsonb)", [order, JSON.stringify(data)]);
const token = async (order: string) => (await row("select os_qr_link($1) t", [order])).t as string;
const step = (t: string, name: string, checks: string[] = [], phase = 1, due: string | null = null, who = "joão  da SILVA") =>
  row("select factory_qr_step($1,$2,$3,$4,$5,$6)", [t, name, phase, who, checks, due]);
const state = async (t: string) => (await row("select factory_qr_state($1) s", [t])).s;
const production = async (order: string) => (await row("select current_step from production_orders where order_id=$1", [order])).current_step;
const ALL = ["pecas", "espessura", "cor", "cabeceira", "entrega", "especiais", "suporte", "condutores", "parafusos"];
const release = async (order: string) => { await row("select order_measure_decision($1,false)", [order]); await row("select order_release_cut($1)", [order]); };

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'qr@test.invalid'),($2,'qr-prod@test.invalid')", [manager, worker]);
  company = (await row("select bootstrap_company('Fabrica',null,$1) id", [manager])).id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Operador')", [worker, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'producao')", [company, worker]);
  await as(manager);
  client = (await row("insert into clients(company_id,name,phone,address) values($1,'Cliente QR','47999990333','Rua A, 10') returning id", [company])).id;
  type = (await row("select id from sale_types where company_id=$1 and name ilike 'Calhas%' limit 1", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("funcionario: grafia padronizada e sem duplicado", async () => {
  expect((await row("insert into field_workers(company_id,name) values($1,'  joão   DA silva ') returning name", [company])).name).toBe("João da Silva");
  await expect(row("insert into field_workers(company_id,name) values($1,'JOAO DA SILVA')", [company])).rejects.toThrow(/duplicate|unique/i);
});

test("empresa nova recebe as cores caqui, preto e branco", async () => {
  expect((await db.query<{ ral: string }>("select ral from paint_colors where company_id=$1 order by ral", [company])).rows.map(r => r.ral)).toEqual(["8012", "9003", "9005"]);
});

test("corte exige OS preenchida e permissao do escritorio", async () => {
  const order = await newOrder([["Calha de Beiral", "Calhas | 0.5mm | 200 mm | Pintura Preto"]]);
  await row("select order_measure_decision($1,false)", [order]);
  await expect(row("select order_release_cut($1)", [order])).rejects.toThrow(/tipo de suporte, cor \(RAL\) da pintura\)?$/);
  await save(order, { support_type: "Torcido", screws: "Inox", paint_notes: "RAL 9005" });
  await as(worker);
  try { await expect(row("select order_release_cut($1)", [order])).rejects.toThrow(/permissão do escritório/); }
  finally { await as(manager); }
  await row("select order_release_cut($1)", [order]);
  expect((await row("select cut_at is not null ok from factory_progress where order_id=$1", [order])).ok).toBe(true);
});

test("horario do corte e o momento real, mesmo quando o botao manda so a data", async () => {
  const order = await newOrder([["Calha Coletora", "Calhas | 0.5mm | 200 mm | Aluminio Natural"]]);
  await save(order, { screws: "Inox" });
  await row("select order_measure_decision($1,false)", [order]);
  await row("select order_release_cut($1,null,null,current_date)", [order]);
  const cut = await row("select extract(epoch from (now() - cut_at))::int s, (cut_at at time zone 'America/Sao_Paulo')::time <> time '00:00' t from factory_progress where order_id=$1", [order]);
  expect(cut.t).toBe(true);
  expect(cut.s).toBeLessThan(60);
});

test("fluxo com pintura: autorizar, conferir, pintura, finalizar e acompanhar a producao", async () => {
  const order = await newOrder([["Calha de Beiral", "Calhas | 0.5mm | 200 mm | Pintura Marrom"], ["Mão de Obra para Instalação de Calhas", "Serviços"]]);
  await save(order, { support_type: "Grande", screws: "Inox", paint_notes: "caqui" });
  const t = await token(order);
  expect(await token(order)).toBe(t);
  await expect(step(t, "dobrado", ALL)).rejects.toThrow(/ainda não autorizou/);
  await release(order);
  await expect(step(t, "dobrado", ALL.filter(k => k !== "suporte"))).rejects.toThrow(/Marque todos/);
  await expect(step(t, "pintura_enviada", [], 1, "2099-01-10")).rejects.toThrow(/Confira as peças/);
  await step(t, "dobrado", ALL);
  expect(await production(order)).toBe(3);
  await expect(step(t, "finalizar", ALL)).rejects.toThrow(/não voltaram da pintura/);
  await expect(step(t, "pintura_enviada")).rejects.toThrow(/data prevista/);
  await step(t, "pintura_enviada", [], 1, "2099-01-10");
  expect(await production(order)).toBe(4);
  await step(t, "pintura_voltou");
  await step(t, "finalizar", ["cabeceira", "cor", "espessura", "suporte"]);
  await step(t, "finalizar", []); // toque repetido não duplica
  expect(await production(order)).toBe(5);
  const s = await state(t);
  expect(s.phases[0]).toMatchObject({ checked_by: "João da Silva", finished_by: "João da Silva", needs_paint: true });
  expect(s.items).toHaveLength(1); // mão de obra não aparece
  expect(JSON.stringify(s)).not.toMatch(/987\.65|unit_price|total/);
  expect((await row("select count(*)::int n from factory_events where order_id=$1 and step='finalizar'", [order])).n).toBe(1);
});

test("aluminio natural e galvanizado nao passam pela pintura", async () => {
  const order = await newOrder([["Rufo de Acabamento", "Rufos | 0.5mm | 200 mm | Aluminio Natural"], ["Rufo Chapéu", "Rufos | 0.5mm | 200 mm | Galvanizado Preto"], ["Cano", "Condutores · Cor: Galvanizado Branco"]]);
  await save(order, { screws: "Zincado/Galvanizado" });
  const t = await token(order);
  await release(order);
  expect((await state(t)).phases[0].needs_paint).toBe(false);
  await step(t, "dobrado", ALL.filter(k => k !== "suporte"));
  await expect(step(t, "pintura_enviada", [], 1, "2099-01-10")).rejects.toThrow(/não vai para pintura/);
  await step(t, "finalizar", ["cabeceira", "cor", "espessura"]);
});

test("platibanda: calha primeiro, rufos depois, no mesmo QR", async () => {
  const order = await newOrder([["Calha Platibanda", "Calhas | 0.5mm | 400 mm | Aluminio Natural"], ["Rufo com Pingadeira", "Rufos | 0.5mm | 200 mm | Pintura Branco"]]);
  await save(order, { split_phases: true, screws: "Inox", paint_notes: "branco" });
  const t = await token(order);
  await expect(row("select factory_release_phase($1,2)", [order])).rejects.toThrow(/fase 1/);
  await release(order);
  const s = await state(t);
  expect(s.phases.map((p: any) => [p.phase, p.needs_paint, p.cut_at !== null])).toEqual([[1, false, true], [2, true, false]]);
  const checks = ALL.filter(k => k !== "suporte");
  await step(t, "dobrado", checks); await step(t, "finalizar", checks);
  await expect(step(t, "dobrado", checks, 2)).rejects.toThrow(/ainda não autorizou/);
  await row("select factory_release_phase($1,2)", [order]);
  await step(t, "dobrado", checks, 2);
  await expect(save(order, { split_phases: false })).rejects.toThrow(/fase 2 já começou/);
  expect((await db.query("select phase,stage from factory_board() where order_id=$1 order by phase", [order])).rows)
    .toEqual([{ phase: 1, stage: "finalizado" }, { phase: 2, stage: "aguardando_pintura" }]);
});

test("pedido antigo autoriza direto e painel acusa pintura atrasada", async () => {
  const order = await newOrder([["Pingadeira", "Pingadeiras | 0.5mm | 200 mm | Pintura Cinza"]], true);
  await save(order, { screws: "Inox", paint_notes: "cinza" });
  await row("select factory_release_phase($1,1)", [order]);
  const t = await token(order);
  const checks = ALL.filter(k => k !== "suporte");
  await step(t, "dobrado", checks);
  await step(t, "pintura_enviada", [], 1, "2099-01-10");
  await db.query("update factory_progress set paint_due=current_date-1 where order_id=$1", [order]);
  expect(await row("select stage,paint_late from factory_board() where order_id=$1", [order])).toEqual({ stage: "na_pintura", paint_late: true });
});

test("problema: avisa a equipe, reenvio nao duplica, foto de outro pedido e recusada", async () => {
  const order = await newOrder([["Calha Coletora", "Calhas | 0.5mm | 200 mm | Aluminio Natural"]]);
  const t = await token(order);
  const key = "11111111-1111-4111-8111-111111111111";
  const report = (photos: string[] = []) => row("select factory_qr_issue($1,1,'maria',$2,'',$3,$4) id", [t, "peca_amassada", photos, key]);
  await expect(report(["outra/pasta/x.jpg"])).rejects.toThrow(/Foto inválida/);
  const first = (await report([`${company}/${order}/a.jpg`])).id;
  expect(first).toBeTruthy();
  expect((await report()).id).toBeNull();
  expect((await row("select count(*)::int n from factory_issues where order_id=$1", [order])).n).toBe(1);
  expect((await row("select open_issues::int n from factory_board() where order_id=$1", [order])).n).toBe(1);
  await row("select factory_resolve_issue($1)", [first]);
  expect((await row("select open_issues::int n from factory_board() where order_id=$1", [order])).n).toBe(0);
});

test("link: novo link cancela o antigo, expira depois da conclusao e anon nao executa", async () => {
  const order = await newOrder([]);
  const old = await token(order);
  const fresh = (await row("select os_qr_link($1,true) t", [order])).t;
  expect(fresh).not.toBe(old);
  await expect(state(old)).rejects.toThrow(/LINK_INVALIDO/);
  await expect(state("x".repeat(64))).rejects.toThrow(/LINK_INVALIDO/);
  await db.query("update orders set operational_status='finalizado' where id=$1", [order]);
  expect((await state(fresh)).order.id).toBe(order); // ainda dentro dos 7 dias
  await db.query("insert into installations(company_id,order_id,status,completed_at) values($1,$2,'concluida',now()-interval '8 days')", [company, order]);
  await expect(state(fresh)).rejects.toThrow(/LINK_EXPIRADO/);
  for (const fn of ["factory_qr_state(text)", "factory_qr_step(text,text,int,text,text[],date)", "factory_qr_issue(text,int,text,text,text,text[],uuid)"]) {
    expect((await row("select has_function_privilege('anon',$1,'execute') a, has_function_privilege('authenticated',$1,'execute') b", [`public.${fn}`]))).toEqual({ a: false, b: false });
  }
});

test("ordem de producao de pedido de esquadrias nasce como esquadrias", async () => {
  const esq = (await row("select id from sale_types where company_id=$1 and name ilike 'Esquadrias%' limit 1", [company])).id;
  const calhas = type; type = esq;
  const order = await newOrder([["Porta de Giro", "Esquadrias"]]);
  type = calhas;
  await db.query("delete from production_orders where order_id=$1", [order]);
  await db.query("insert into production_orders(company_id,production_number,order_id,status) values($1,$2,$3,'aguardando_material')", [company, `OP-ESQ-${seq}`, order]);
  expect((await row("select flow_type from production_orders where order_id=$1", [order])).flow_type).toBe("esquadrias");
});

test("producao pula a pintura quando o pedido nao tem nada para pintar", async () => {
  const semCor = await newOrder([["Rufo convencional", "Rufos | 0.6mm | 200 mm | Aluminio Natural"]]);
  await release(semCor);
  await db.query("update production_orders set current_step=3 where order_id=$1", [semCor]);
  const po = (await row("select id from production_orders where order_id=$1", [semCor])).id;
  expect((await row("select advance_production_step($1) n", [po])).n).toBe(5);
  expect((await row("select count(*)::int n from production_step_logs where production_order_id=$1 and step_number=4", [po])).n).toBe(1);
  const comCor = await newOrder([["Calha de Beiral", "Calhas | 0.5mm | 200 mm | Pintura Marrom"]]);
  await save(comCor, { support_type: "Grande", paint_notes: "caqui" });
  await release(comCor);
  await db.query("update production_orders set current_step=3 where order_id=$1", [comCor]);
  const po2 = (await row("select id from production_orders where order_id=$1", [comCor])).id;
  expect((await row("select advance_production_step($1) n", [po2])).n).toBe(4);
});

test("painel da fabrica tira o pedido que a producao ja passou para o agendamento", async () => {
  const board = async (order: string) => (await db.query<{ phase: number }>("select phase from factory_board() where order_id=$1 order by phase", [order])).rows.map(r => r.phase);
  const order = await newOrder([["Calha Platibanda", "Calhas | 0.5mm | 400 mm | Aluminio Natural"], ["Rufo com Pingadeira", "Rufos | 0.5mm | 200 mm | Aluminio Natural"]]);
  await save(order, { screws: "Inox" });
  await release(order);
  await db.query("update production_orders set current_step=3 where order_id=$1", [order]);
  expect(await board(order)).toEqual([1]);
  await db.query("update production_orders set current_step=5 where order_id=$1", [order]);
  expect(await board(order)).toEqual([]);
  // Etapa finalizada pela fabrica continua em "Pronto na fabrica".
  await db.query("update factory_progress set finished_at=now() where order_id=$1", [order]);
  expect(await board(order)).toEqual([1]);
  // A fase 2 de pedido dividido continua no painel.
  await db.query("update factory_progress set finished_at=null where order_id=$1", [order]);
  await save(order, { split_phases: true, screws: "Inox" });
  expect(await board(order)).toEqual([2]);
});

test("esquadrias nao exigem OS da fabrica para liberar o corte e nao entram no painel", async () => {
  const esq = (await row("select id from sale_types where company_id=$1 and name ilike 'Esquadrias%' limit 1", [company])).id;
  const calhas = type; type = esq;
  const order = await newOrder([["Janela de Correr", "Esquadrias | 2 folhas"]]);
  type = calhas;
  expect((await row("select crm_private.os_missing($1) m", [order])).m).toEqual([]);
  await row("select order_measure_decision($1,false)", [order]);
  await row("select order_release_cut($1)", [order]);
  expect((await row("select count(*)::int n from factory_board() where order_id=$1", [order])).n).toBe(0);
});
test("avisos de produção são persistidos uma vez por destinatário e fase, inclusive QR", async () => {
  const phone = "5547999990081", disabled = "5547999990082";
  await db.query("insert into os_alert_phones(company_id,label,phone,active) values($1,'Avisos UX',$2,true),($1,'Inativo UX',$3,false)", [company,phone,disabled]);
  const order = await newOrder([["Calha Coletora", "Calhas | 0.5mm | 200 mm | Aluminio Natural"]]);
  await save(order,{screws:"Inox"});
  await release(order);
  const t = await token(order);
  const checks = ALL.filter(k=>k!=="suporte");
  await step(t,"dobrado",checks);
  // Dobra já concluída via QR: não deve notificar que ainda precisa dobrar.
  expect((await row("select count(*)::int n from production_whatsapp_outbox where order_id=$1 and phone=$2", [order,phone])).n).toBe(0);
  await step(t,"finalizar",checks);
  await step(t,"finalizar",checks);
  expect((await db.query("select phase,event,phone,state from production_whatsapp_outbox where order_id=$1 and phone in ($2,$3)", [order,phone,disabled])).rows)
    .toEqual([{phase:1,event:"ready_delivery",phone,state:"pending"}]);
  const manual = await newOrder([["Calha Coletora", "Calhas | 0.5mm | 200 mm | Aluminio Natural"]]);
  await save(manual,{screws:"Inox"}); await release(manual);
  await db.query("update production_orders set current_step=3 where order_id=$1", [manual]);
  await db.query("update production_orders set current_step=5 where order_id=$1", [manual]);
  expect((await db.query("select event from production_whatsapp_outbox where order_id=$1 and phone=$2 order by event", [manual,phone])).rows)
    .toEqual([{event:"ready_delivery"},{event:"ready_fold"}]);
  expect(await row("select has_table_privilege('anon','public.production_whatsapp_outbox','select') a,has_table_privilege('authenticated','public.production_whatsapp_outbox','select') b")).toEqual({a:false,b:false});
});
