import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Aviso de chegada: a produção vê o que vem (sem valores) e confirma; o escritório vê a compra andar.
const manager = "00000000-0000-4000-8000-0000000000f1", worker = "00000000-0000-4000-8000-0000000000f2",
  seller = "00000000-0000-4000-8000-0000000000f3", outsider = "00000000-0000-4000-8000-0000000000f4";
let db: PGlite, company: string, supplier: string, order: string;
async function rows(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows; }
async function row(query: string, args: unknown[] = []) { return (await rows(query, args))[0]; }
async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return await fn(); } finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]); }
}
const purchase = async (items: Record<string, unknown>[], extra: Record<string, unknown> = {}) => (await as(manager, () => row("select create_manual_purchase($1::jsonb) id", [JSON.stringify({
  supplier_id: supplier, paid_amount: 0, allow_duplicate: true, notes: "Pago R$ 999 no pix", expected_at: "2030-01-15", order_id: order, items, ...extra,
})]))).id as string;
const arriving = async (user: string, po: string | null = null) => (await as(user, () => row("select arriving_materials($1) data", [po]))).data as Record<string, any>[];
const confirm = (user: string, po: string, items: { id: string; quantity: number }[], note: string | null = null) =>
  as(user, () => row("select confirm_material_arrival($1,$2::jsonb,$3) data", [po, JSON.stringify(items), note]));

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'g@test.invalid'),($2,'p@test.invalid'),($3,'v@test.invalid'),($4,'o@test.invalid')", [manager, worker, seller, outsider]);
  company = (await row("select bootstrap_company('Obras',null,$1) id", [manager])).id;
  await row("select bootstrap_company('Outra',null,$1) id", [outsider]);
  for (const [user, role] of [[worker, "producao"], [seller, "vendedor"]]) {
    await db.query("insert into profiles(id,company_id,full_name,status) values($1,$2,$3,'ativo') on conflict (id) do update set company_id=excluded.company_id, full_name=excluded.full_name, status='ativo'", [user, company, role === "producao" ? "Operador" : "Vendas"]);
    await db.query("delete from user_roles where profile_id=$1", [user]);
    await db.query("insert into user_roles(profile_id,company_id,role) values($1,$2,$3)", [user, company, role]);
  }
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  await db.exec("grant usage on schema auth to authenticated");
  supplier = (await row("insert into suppliers(company_id,name,city) values($1,'Perfis Sul','Blumenau') returning id", [company])).id;
  const client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Obra','47999990222') returning id", [company])).id;
  const type = (await row("select id from sale_types where company_id=$1 and name ilike 'Esquadrias%' limit 1", [company])).id;
  const quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal,wvetro_number) values($1,'ORC-C1',$2,$3,1000,'2171') returning id", [company, client, type])).id;
  await row("insert into quote_items(quote_id,company_id,product,unit,quantity,unit_price,requires_purchase,requires_production) values($1,$2,'Janela','un',1,1000,true,true)", [quote, company]);
  const sale = (await as(manager, () => row("select approve_quote($1) id", [quote]))).id;
  order = (await row("select id from orders where sale_id=$1", [sale])).id;
});
afterAll(async () => { await db?.close(); });

test("a produção vê o que vai chegar, de onde, quando e de qual obra, sem nenhum valor", async () => {
  const po = await purchase([{ category: "Perfis", description: "Marco 25 preto", unit: "barra", quantity: 6, unit_price: 123.45, notes: "R$ 123,45" }]);
  const [found] = await arriving(worker, po);
  expect(found).toMatchObject({ supplier: "Perfis Sul", supplier_city: "Blumenau", expected_at: "2030-01-15", pending: true, last_arrival: null });
  expect(found.works).toEqual([expect.objectContaining({ client: "Cliente Obra", wvetro: "2171" })]);
  expect(found.items).toEqual([expect.objectContaining({ description: "Marco 25 preto", unit: "barra", quantity: 6, received: 0, pending: 6 })]);
  // Os ids são sorteados e às vezes trazem "123" ou "999": ficam fora da procura por valores.
  expect(JSON.stringify(found).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "")).not.toMatch(/123|999|price|total|paid|amount|cost/i);
  // A produção continua sem permissão sobre a compra em si.
  expect((await as(worker, () => row("select has_table_access('purchase_orders','select') ok"))).ok).toBe(false);
});

test("confirma em partes, com estoque, situação da compra, trilha da obra e registro de quem confirmou", async () => {
  const po = await purchase([
    { category: "Acessórios", description: "Roldana dupla", unit: "un", quantity: 10, unit_price: 8 },
    { category: "Acessórios", description: "Fecho concha", unit: "un", quantity: 2, unit_price: 30 },
  ]);
  const items = (await arriving(worker, po))[0].items as { id: string; description: string }[];
  const wheel = items.find((i) => i.description === "Roldana dupla")!.id, latch = items.find((i) => i.description === "Fecho concha")!.id;
  expect((await confirm(worker, po, [{ id: wheel, quantity: 4 }], "veio só uma caixa")).data).toEqual({ received: 1, complete: false });
  expect((await row("select status,received_at from purchase_orders where id=$1", [po])).status).toBe("recebido_parcial");
  expect(Number((await row("select sum(quantity) q from stock_movements where purchase_order_item_id=$1", [wheel])).q)).toBe(4);
  expect((await row("select status::text status from order_checklist_items where order_id=$1 and stage_key='conferencia_material'", [order])).status).toBe("em_andamento");
  const [partial] = await arriving(worker, po);
  expect(partial.last_arrival).toMatchObject({ by: "Operador" });
  expect(partial.last_arrival.note).toContain("veio só uma caixa");

  expect((await confirm(worker, po, [{ id: wheel, quantity: 6 }, { id: latch, quantity: 2 }])).data).toEqual({ received: 2, complete: true });
  expect((await row("select status,received_at from purchase_orders where id=$1", [po])).received_at).not.toBeNull();
  expect((await arriving(worker)).find((p) => p.id === po)).toMatchObject({ pending: false });
  expect(await rows("select id from audit_logs where record_id=$1 and action='ARRIVAL' and profile_id=$2", [po, worker])).toHaveLength(2);
});

test("recusa dobrar, passar do que falta, item de outra compra, compra cancelada, outro cargo e outra empresa; nada fica pela metade", async () => {
  const po = await purchase([{ category: "Perfis", description: "Trilho embutido", unit: "barra", quantity: 3, unit_price: 50 }, { category: "Perfis", description: "Baguete", unit: "barra", quantity: 2, unit_price: 9 }]);
  const other = await purchase([{ category: "Perfis", description: "Arremate 4cm", unit: "barra", quantity: 1, unit_price: 20 }]);
  const [first, second] = (await arriving(worker, po))[0].items as { id: string }[];
  const foreign = (await arriving(worker, other))[0].items[0].id;
  await expect(confirm(worker, po, [{ id: first.id, quantity: 1 }, { id: second.id, quantity: 99 }])).rejects.toThrow(/falta chegar só/);
  await expect(confirm(worker, po, [{ id: foreign, quantity: 1 }])).rejects.toThrow(/não pertence/);
  await expect(confirm(worker, po, [])).rejects.toThrow(/Marque o que chegou/);
  await expect(confirm(seller, po, [{ id: first.id, quantity: 1 }])).rejects.toThrow();
  await expect(arriving(seller)).rejects.toThrow();
  await expect(confirm(outsider, po, [{ id: first.id, quantity: 1 }])).rejects.toThrow(/não encontrada/);
  expect(await arriving(outsider)).toEqual([]);
  expect(await rows("select id from stock_movements m where purchase_order_item_id = any($1::uuid[])", [[first.id, second.id]])).toHaveLength(0);
  await as(manager, () => rows("select cancel_purchase_order($1,'lançada errada')", [other]));
  await expect(confirm(worker, other, [{ id: foreign, quantity: 1 }])).rejects.toThrow(/cancelada/);
  expect((await arriving(worker)).some((p) => p.id === other)).toBe(false);
});

test("item sem material de estoque também é confirmado; o recebimento pela tela de compras continua exigindo permissão", async () => {
  const po = await purchase([{ category: "Outro", description: "Silicone preto", unit: "un", quantity: 5, unit_price: 15 }]);
  const item = (await arriving(worker, po))[0].items[0].id;
  await db.query("update purchase_order_items set material_id=null where id=$1", [item]);
  const location = (await row("select id from stock_locations where company_id=$1 limit 1", [company])).id;
  await expect(as(worker, () => rows("select receive_purchase_item($1,1,$2)", [item, location]))).rejects.toThrow();
  await expect(as(worker, () => rows("select crm_private.receive_item($1,1,$2,null,null)", [item, location]))).rejects.toThrow();
  expect((await confirm(worker, po, [{ id: item, quantity: 5 }])).data).toEqual({ received: 1, complete: true });
  expect((await row("select material_id from purchase_order_items where id=$1", [item])).material_id).not.toBeNull();
});
