import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

let db: PGlite;
const owner = "00000000-0000-4000-8000-0000000000e1";
const other = "00000000-0000-4000-8000-0000000000e2";
const draft = "00000000-0000-4000-8000-0000000000e3";
async function row(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows[0]; }
const as = (id: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
let company: string, client: string, quote: string;
const save = async (at: string, notes: string, extra: object = {}) =>
  (await row("select save_quote_draft($1::jsonb) r", [JSON.stringify({ id: draft, kind: "calhas", quote_id: null, title: "Cliente", total: 10, data: { notes }, base_version: null, saved_at: at, ...extra })])).r;
const stored = () => row("select data->>'notes' notes, saved_quote_id from quote_drafts where user_id=$1 and id=$2", [owner, draft]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'r1@test.invalid'),($2,'r2@test.invalid')", [owner, other]);
  company = (await row("select bootstrap_company('Rascunhos',null,$1) id", [owner])).id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Outro')", [other, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'vendedor')", [company, other]);
  await as(owner);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente','47999990000') returning id", [company])).id;
  quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id) select $1,'ORC-RASC-1',$2,id from sale_types where company_id=$1 limit 1 returning id", [company, client])).id;
});
afterAll(async () => { await db?.close(); });

test("grava a cada alteracao e uma gravacao atrasada nao passa por cima", async () => {
  expect((await save("2026-12-03T10:00:00Z", "um")).status).toBe("ok");
  expect((await save("2026-12-03T10:00:05Z", "dois")).status).toBe("ok");
  expect((await save("2026-12-03T10:00:02Z", "atrasada")).status).toBe("old");
  expect((await stored()).notes).toBe("dois");
});

test("orcamento salvo de verdade: rascunho novo nao volta a existir", async () => {
  await row("select finish_quote_draft($1,'calhas',$2,'2026-12-03T10:00:05Z')", [draft, quote]);
  expect(await save("2026-12-03T11:00:00Z", "depois")).toEqual({ status: "saved", quote_id: quote });
  expect((await stored()).saved_quote_id).toBe(quote);
});

test("edicao de orcamento salvo: alteracao nova reabre o rascunho, a antiga nao", async () => {
  await row("select finish_quote_draft($1,'calhas',$1,'2026-12-03T12:00:00Z')", [quote]);
  const edit = (at: string) => save(at, "edicao", { id: quote, quote_id: quote });
  expect((await edit("2026-12-03T12:00:00Z")).status).toBe("saved");
  expect((await edit("2026-12-03T12:05:00Z")).status).toBe("ok");
});

test("cada usuario so enxerga os proprios rascunhos", async () => {
  // Como no Supabase: o papel logado usa o schema auth; quem filtra as linhas é o RLS.
  await db.exec("grant usage on schema auth to authenticated; set role authenticated");
  try {
    await as(other);
    expect((await row("select count(*)::int n from quote_drafts")).n).toBe(0);
    expect((await save("2026-12-03T13:00:00Z", "do outro")).status).toBe("ok");
    expect((await row("select count(*)::int n from quote_drafts")).n).toBe(1);
    await as(owner);
    expect((await row("select count(*)::int n from quote_drafts")).n).toBe(2);
  } finally { await db.query("reset role"); await as(owner); }
});
