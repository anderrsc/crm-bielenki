import { expect,test,vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { claimConfirmation,cancelConfirmation,issueConfirmation,finishConfirmation,validConfirmationId } from "@/lib/lia-interna/confirmations";
const id="00000000-0000-4000-8000-000000000001";
const scope={companyId:"company",userId:"user",sessionId:"session"};
const params={tool:"criar_tarefa",title:"Conferir medidas"};
type Row={id:string;company_id:string;user_id:string;session_id:string;params:Record<string,unknown>;state:string;expires_at:string};
function fixture(expired=false) {
  const row:Row={id,company_id:scope.companyId,user_id:scope.userId,session_id:scope.sessionId,params:{...params},state:"pending",expires_at:new Date(Date.now()+(expired?-60000:60000)).toISOString()};
  const calls:Record<string,unknown>[]=[];
  const from=vi.fn((table:string)=>{
    let filters:[string,string,unknown][]=[];let values:Record<string,unknown>={};let op="";
    const q:any={
      update:(v:Record<string,unknown>)=>{op="update";values=v;return q},
      insert:(v:Record<string,unknown>)=>{op="insert";values=v;return q},
      delete:()=>{op="delete";return q},
      eq:(k:string,v:unknown)=>{filters.push([k,"eq",v]);return q},
      gt:(k:string,v:unknown)=>{filters.push([k,"gt",v]);return q},
      lt:(k:string,v:unknown)=>{filters.push([k,"lt",v]);return q},
      select:()=>q,
      single:async()=>q.run(),
      maybeSingle:async()=>q.run(),
      then:(ok:any)=>Promise.resolve(q.run()).then(ok),
      run:()=>{
        calls.push({table,op,values,filters});
        if(op==="insert")return {data:{id},error:null};
        const r=row as unknown as Record<string,unknown>;
        const match=filters.every(([k,f,v])=>f==="eq"?r[k]===v:f==="gt"?String(r[k])>String(v):String(r[k])<String(v));
        if(match&&op==="update"){Object.assign(row,values);return {data:{...row},error:null}}
        return {data:null,error:null};
      }
    };return q;
  });
  return {db:{from} as unknown as SupabaseClient,row,calls,from};
}
test("proposta rejeita ferramenta desconhecida e ID inválido",async()=>{
  const f=fixture();
  expect(validConfirmationId("not-a-uuid")).toBe(false);
  expect(await issueConfirmation(f.db,scope,{tool:"arbitrary"})).toBeNull();
  expect(await claimConfirmation(f.db,scope,"not-a-uuid")).toEqual({kind:"invalid"});
  expect(f.from).not.toHaveBeenCalled();
});
test("emissão registra parâmetros e escopo no servidor",async()=>{
  const f=fixture();
  expect(await issueConfirmation(f.db,scope,params)).toBe(id);
  const insert=f.calls.find(c=>c.op==="insert");
  expect(insert?.values).toMatchObject({company_id:scope.companyId,user_id:scope.userId,session_id:scope.sessionId,params});
  expect(new Date(String((insert?.values as any).expires_at)).getTime()).toBeGreaterThan(Date.now());
});
test("apenas uma confirmação concorrente obtém os parâmetros originais",async()=>{
  const f=fixture();
  const results=await Promise.all([claimConfirmation(f.db,scope,id),claimConfirmation(f.db,scope,id)]);
  expect(results.filter(r=>r.kind==="claimed")).toEqual([{kind:"claimed",params}]);
  expect(results.filter(r=>r.kind==="invalid")).toHaveLength(1);
  await finishConfirmation(f.db,scope,id,"succeeded");
  expect(f.row).toMatchObject({state:"succeeded",params:{}});
  expect(await claimConfirmation(f.db,scope,id)).toEqual({kind:"invalid"});
});
test("outra empresa, usuário, sessão e proposta expirada não executam",async()=>{
  const f=fixture();
  for(const other of [{...scope,companyId:"x"},{...scope,userId:"x"},{...scope,sessionId:"x"}])expect(await claimConfirmation(f.db,other,id)).toEqual({kind:"invalid"});
  expect(f.row.state).toBe("pending");
  expect(await claimConfirmation(fixture(true).db,scope,id)).toEqual({kind:"invalid"});
});
test("cancelamento remove parâmetros e impede execução; execução impede cancelar",async()=>{
  const f=fixture();
  expect(await cancelConfirmation(f.db,scope,id)).toBe(true);
  expect(f.row).toMatchObject({state:"cancelled",params:{}});
  expect(await claimConfirmation(f.db,scope,id)).toEqual({kind:"invalid"});
  const g=fixture();await claimConfirmation(g.db,scope,id);
  expect(await cancelConfirmation(g.db,scope,id)).toBe(false);
});
