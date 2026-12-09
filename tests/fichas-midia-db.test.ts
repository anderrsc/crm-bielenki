import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// Fotos e vídeos da ficha de visita ficam no cadastro do cliente.
const FILE = "20261210100000_fichas_midia_cliente.sql";
const manager = "00000000-0000-4000-8000-0000000000f7";
const installer = "00000000-0000-4000-8000-0000000000f8";
let db: PGlite, company: string, client: string;
async function row(query: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(query, args)).rows[0]; }

async function asUser<T>(id: string, work: () => Promise<T>) {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec("set role authenticated");
  try { return await work(); } finally { await db.exec("reset role"); }
}
const add = (path: string) =>
  db.query("insert into os_media(client_id,file_path,original_name,content_type) values($1,$2,'obra.mp4','video/mp4')", [client, path]);

beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'fm@test.invalid'),($2,'fm-obra@test.invalid')", [manager, installer]);
  company = (await row("select bootstrap_company('Fichas',null,$1) id", [manager])).id;
  await db.query("insert into profiles(id,company_id,full_name) values($1,$2,'Instalador')", [installer, company]);
  await db.query("insert into user_roles(company_id,profile_id,role) values($1,$2,'instalador')", [company, installer]);
  // No Supabase o usuário logado já tem estes acessos; o banco de teste precisa recebê-los.
  await db.exec("grant usage on schema auth to authenticated; grant select on all tables in schema public to authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  client = (await row("insert into clients(company_id,name,phone) values($1,'Cliente Ficha','47999990555') returning id", [company])).id;
});
afterAll(async () => { await db?.close(); });

test("o escritorio anexa video no cliente, so na pasta do proprio cliente", async () => {
  await asUser(manager, () => add(`${company}/${client}/escritorio/a.mp4`));
  const saved = await asUser(manager, () => row("select count(*) n from os_media where client_id=$1", [client]));
  expect(Number(saved.n)).toBe(1);
  await expect(asUser(manager, () => add(`${company}/outra-pasta/b.mp4`))).rejects.toThrow(/row-level security/);
});

test("PDF tambem pode ser anexado; outros tipos continuam recusados", async () => {
  const insert = (path: string, name: string, type: string) =>
    db.query("insert into os_media(client_id,file_path,original_name,content_type) values($1,$2,$3,$4)", [client, path, name, type]);
  await asUser(manager, () => insert(`${company}/${client}/escritorio/p.pdf`, "projeto.pdf", "application/pdf"));
  await expect(asUser(manager, () => insert(`${company}/${client}/escritorio/p.exe`, "programa.exe", "application/x-msdownload"))).rejects.toThrow(/os_media_content_type_check/);
  expect((await row("select allowed_mime_types a from storage.buckets where id='os-media'")).a).toContain("application/pdf");
  await db.query("delete from os_media where original_name='projeto.pdf'");   // os testes seguintes contam os anexos do cliente
});

test("quem nao e do escritorio nao anexa, e cada arquivo tem um dono so", async () => {
  await expect(asUser(installer, () => add(`${company}/${client}/escritorio/c.mp4`))).rejects.toThrow(/row-level security/);
  await expect(db.query("insert into os_media(company_id,file_path,original_name,content_type) values($1,'x/y','a.jpg','image/jpeg')", [company])).rejects.toThrow(/os_media_um_dono/);
});

test("o QR abre sem login com o nome, sem valores, e deixa de abrir quando cancelado", async () => {
  const type = (await row("select id from sale_types where company_id=$1 and name ilike 'Esquadrias%' limit 1", [company])).id;
  const quote = (await row("insert into quotes(company_id,quote_number,client_id,sale_type_id,subtotal) values($1,'ORC-QR',$2,$3,987) returning id", [company, client, type])).id;
  await db.query("insert into quote_items(company_id,quote_id,product,description,unit,quantity,unit_price) values($1,$2,'Janela','Suprema | 1200 x 1000','un',1,987)", [company, quote]);
  const token = (await asUser(manager, () => row("select sheet_qr_link($1,null,$2) t", [client, quote]))).t as string;
  expect((await asUser(manager, () => row("select sheet_qr_link($1,null,$2) t", [client, quote]))).t).toBe(token);
  await expect(asUser(manager, () => row("select sheet_qr_open($1,'Carlos')", [token]))).rejects.toThrow(/permission denied/);
  const open = async (name: string) => (await row("select sheet_qr_open($1,$2) s", [token, name])).s;
  await expect(open(" ")).rejects.toThrow(/NOME_INVALIDO/);
  const sheet = await open("Carlos  Souza");
  expect(sheet.client.name).toBe("Cliente Ficha");
  expect(sheet.items).toEqual([expect.objectContaining({ product: "Janela" })]);
  expect(sheet.media).toHaveLength(1);
  expect(JSON.stringify(sheet)).not.toMatch(/price|total|subtotal|:987/i);
  expect((await row("select viewer from sheet_qr_views")).viewer).toBe("Carlos Souza");
  await asUser(manager, () => row("select sheet_qr_revoke($1)", [client]));
  await expect(open("Carlos")).rejects.toThrow(/LINK_INVALIDO/);
});

test("o QR da folha de medida tambem abre sem login e so mostra aquela medicao", async () => {
  const measure = (await row("insert into measurements(company_id,client_id,measurement_number,notes) values($1,$2,'MED-QR','Portao azul') returning id", [company, client])).id;
  const token = (await asUser(manager, () => row("select sheet_qr_measure_link($1) t", [measure]))).t as string;
  expect((await asUser(manager, () => row("select sheet_qr_measure_link($1) t", [measure]))).t).toBe(token);
  const sheet = (await row("select sheet_qr_open($1,'Carlos') s", [token])).s;
  expect(sheet.client.name).toBe("Cliente Ficha");
  expect(sheet.measure).toMatchObject({ number: "MED-QR", notes: "Portao azul" });
  expect(sheet.items).toEqual([]);
  expect(sheet.media).toEqual([]);
  expect(JSON.stringify(sheet)).not.toMatch(/price|total|subtotal/i);
  await asUser(manager, () => row("select sheet_qr_measure_revoke($1)", [measure]));
  await expect(row("select sheet_qr_open($1,'Carlos')", [token])).rejects.toThrow(/LINK_INVALIDO/);
});

test("as migrations podem rodar de novo", async () => {
  await db.exec(readFileSync(`supabase/migrations/${FILE}`, "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261210110000_folha_medicao_sem_login.sql", "utf8"));
});
