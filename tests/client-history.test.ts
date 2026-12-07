import { expect,test,vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadClientHistory } from "@/lib/client-history";
const base={created_at:"2026-12-01T12:00:00Z",status:"pendente"};
function fixture(deny:string[]=[],fail:string[]=[]){
  const tables:Record<string,unknown[]>={
    quotes:[{...base,id:"q1",quote_number:"ORC-1",client_site_id:"a"}],
    orders:[{...base,id:"o1",order_number:"PED-1",operational_status:"em_andamento",client_site_id:"b",created_at:"2026-12-02T12:00:00Z"}],
    sales:[{...base,id:"s1",sale_number:"VEN-1",operational_status:"em_andamento"}],
    measurements:[{...base,id:"m1",measurement_number:"MED-1",order_id:"o1"},{...base,id:"m2",measurement_number:"MED-2",quote_id:"q1",order_id:"o1"}],
    service_orders:[{...base,id:"sv1",service_number:"SER-1",quote_id:"q1"}],
    installations:[{...base,id:"i1",order_id:"o1"}],
  };
  const calls:{table:string;method:string;args:unknown[]}[]=[];
  const from=vi.fn((table:string)=>{
    const q:any={then:(ok:any)=>Promise.resolve({data:fail.includes(table)?null:tables[table],error:fail.includes(table)?{message:"timeout"}:null}).then(ok)};
    for(const method of ["select","eq","in","order","limit"])q[method]=(...args:unknown[])=>{calls.push({table,method,args});return q};
    return q;
  });
  const rpc=vi.fn(async(_:string,p:{resource:string})=>({data:!deny.includes(p.resource),error:null}));
  return {db:{from,rpc} as unknown as SupabaseClient,from,calls};
}
test("registros cronológicos com vínculos reais e conflitos de obra não inferidos",async()=>{
  const f=fixture(),result=await loadClientHistory(f.db,"company","client",["a","b"]);
  expect(result.records[0].number).toBe("PED-1");
  expect(result.records.find(r=>r.id==="m1")?.siteId).toBe("b");
  expect(result.records.find(r=>r.id==="m2")?.siteId).toBeNull();
  expect(result.records.find(r=>r.id==="sv1")?.siteId).toBe("a");
  expect(result.records.find(r=>r.id==="s1")?.siteId).toBeNull();
  expect(result.records.find(r=>r.id==="i1")?.siteId).toBe("b");
  for(const table of ["quotes","orders","sales","measurements","service_orders"]){
    expect(f.calls).toContainEqual({table,method:"eq",args:["company_id","company"]});
    expect(f.calls).toContainEqual({table,method:"eq",args:["client_id","client"]});
  }
  expect(f.calls).toContainEqual({table:"installations",method:"in",args:["order_id",["o1"]]});
});
test("fontes sem permissão não são consultadas",async()=>{
  const f=fixture(["orders","sales"]);
  const result=await loadClientHistory(f.db,"company","client",["a","b"]);
  for(const table of ["orders","sales","installations"])expect(f.from).not.toHaveBeenCalledWith(table);
  expect(result.records.find(r=>r.id==="m1")?.siteId).toBeNull();
});
test("falha parcial é sinalizada, sem apagar fontes válidas",async()=>{
  const f=fixture([],["quotes"]);
  const result=await loadClientHistory(f.db,"company","client",["a","b"]);
  expect(result.warnings.join(" ")).toContain("orçamento");
  expect(result.records.some(r=>r.id==="o1")).toBe(true);
});
test("obra fora dos cadastros conhecidos não recebe atribuição",async()=>{
  const f=fixture();const result=await loadClientHistory(f.db,"company","client",["a"]);
  expect(result.records.find(r=>r.id==="o1")?.siteId).toBeNull();
});
