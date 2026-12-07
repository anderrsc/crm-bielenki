import { beforeAll, afterAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

// /avisar da Lia mandava "null: Cliente sem WhatsApp válido no cadastro": a reserva da mensagem
// voltava sem nome e telefone (a função rodava uma vez por coluna).
let db: PGlite, company: string;
const admin = "00000000-0000-4000-8000-000000000401";
async function rows(sql: string, args: unknown[] = []) { return (await db.query<Record<string, any>>(sql, args)).rows; }
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'os@test.invalid')", [admin]);
  company = (await rows("select bootstrap_company('OS',null,$1) id", [admin]))[0].id;
  // Só neste banco de teste: a mensagem não precisa de um pedido/serviço de verdade.
  await db.exec("alter table os_messages drop constraint os_messages_check");
});
afterAll(async () => { await db?.close(); });

test("reservar a mensagem do pós-instalação devolve nome e telefone (uma reserva só)", async () => {
  const [m] = await rows("insert into os_messages(company_id,kind,client_name,phone,reference,body,source_key) values($1,'concluido','Guilherme Trizotto','(47) 9675-5563','OS-1','Olá!','teste-1') returning id", [company]);
  const [claimed] = await rows("select * from os_lia_claim_message($1,$2,$3)", [company, admin, m.id]);
  expect(claimed).toMatchObject({ id: m.id, client_name: "Guilherme Trizotto", phone: "(47) 9675-5563", status: "enviando" });
  const [again] = await rows("select * from os_lia_claim_message($1,$2,$3)", [company, admin, m.id]);
  expect(again.id).toBeNull();
});
