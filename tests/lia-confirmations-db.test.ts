import { beforeAll,afterAll,expect,test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";
let db:PGlite, company:string;
const user="00000000-0000-4000-8000-000000000123";
const session="00000000-0000-4000-8000-000000000124";
beforeAll(async()=>{
  db=await createTestDatabase();
  await db.query("insert into auth.users(id,email) values($1,'lia-confirm@test.invalid')",[user]);
  company=(await db.query<{id:string}>("select bootstrap_company('Lia Teste',null,$1) id",[user])).rows[0].id;
});
afterAll(async()=>{await db?.close()});
test("registro privado: usuários e anônimos não leem, escrevem nem apagam; serviço tem acesso",async()=>{
  for(const role of ["anon","authenticated"]){
    for(const privilege of ["SELECT","INSERT","UPDATE","DELETE","TRUNCATE"]){
      const r=await db.query<{allowed:boolean}>("select has_table_privilege($1,'public.lia_action_confirmations',$2) allowed",[role,privilege]);
      expect(r.rows[0].allowed).toBe(false);
    }
  }
  const r=await db.query<{allowed:boolean}>("select has_table_privilege('service_role','public.lia_action_confirmations','SELECT,INSERT,UPDATE,DELETE') allowed");
  expect(r.rows[0].allowed).toBe(true);
});
test("banco aplica escopo, prazo e estado na transição de consumo",async()=>{
  const inserted=await db.query<{id:string}>("insert into public.lia_action_confirmations(company_id,user_id,session_id,params,expires_at) values($1,$2,$3,'{\"tool\":\"criar_tarefa\"}',now()+interval '10 minutes') returning id",[company,user,session]);
  const id=inserted.rows[0].id;
  const sql="update public.lia_action_confirmations set state='executing',claimed_at=now() where id=$1 and company_id=$2 and user_id=$3 and session_id=$4 and state='pending' and expires_at>now() returning params";
  expect((await db.query(sql,[id,company,user,"00000000-0000-4000-8000-000000000125"])).rows).toHaveLength(0);
  expect((await db.query(sql,[id,company,user,session])).rows).toHaveLength(1);
  expect((await db.query(sql,[id,company,user,session])).rows).toHaveLength(0);
});
