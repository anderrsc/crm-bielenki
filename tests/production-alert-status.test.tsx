// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
const state=vi.hoisted(()=>({profile:{data:{company_id:"company-a",status:"ativo"},error:null} as any,admin:vi.fn(),scopes:[] as unknown[][],counts:{pending:3,sending:1,unknown:2,failed:1,sent:7} as Record<string,number>,fail:false}));
vi.mock("@/lib/own-profile",()=>({selectOwnProfile:async()=>state.profile}));
vi.mock("@/lib/factory-os-server",()=>({factoryAdmin:state.admin}));
import { loadProductionAlertStatus } from "@/lib/production-alert-status";
import { ProductionAlertStatus } from "@/components/production-alert-status";
const manager=(allow=true,orderAccess=true)=>({
  rpc:async(name:string)=>({data:name==="has_role"?allow:orderAccess,error:null}),
  from:()=>{const q:any={data:[{id:"order-a",order_number:"PED-001"}],error:null};for(const k of ["select","eq","in"])q[k]=()=>q;return q;},
}) as any;
beforeEach(()=>{
  state.profile={data:{company_id:"company-a",status:"ativo"},error:null};state.scopes=[];state.fail=false;
  state.admin.mockImplementation(()=>({from:(table:string)=>{
    let kind="",count=false;const q:any={
      then:(ok:any)=>Promise.resolve(state.fail?{data:null,count:null,error:{message:"indisponível"}}:count?{count:state.counts[kind],error:null}:{data:[{id:"job-a",order_id:"order-a",phase:1,event:"ready_fold",state:"unknown",attempts:1,created_at:"2026-12-01T12:00:00Z",available_at:null},{id:"job-other",order_id:"order-other",phase:1,event:"ready_delivery",state:"failed",attempts:4,created_at:"2026-12-01T12:00:00Z",available_at:null}],error:null}).then(ok),
      select:(_cols:string,opts?:any)=>{count=!!opts?.head;return q},
      eq:(col:string,val:string)=>{state.scopes.push([table,col,val]);if(col==="state")kind=val;return q},
    };for(const k of ["gte","in","order","limit"])q[k]=()=>q;return q;
  }}));
});
afterEach(()=>{cleanup();vi.clearAllMocks()});
test("usuário sem cargo ou acesso a pedidos não consulta fila privilegiada",async()=>{
  expect(await loadProductionAlertStatus(manager(false))).toEqual({kind:"hidden"});
  expect(await loadProductionAlertStatus(manager(true,false))).toEqual({kind:"hidden"});
  expect(state.admin).not.toHaveBeenCalled();
});
test("perfil inativo não acessa a fila",async()=>{
  state.profile.data.status="inativo";
  expect(await loadProductionAlertStatus(manager())).toEqual({kind:"hidden"});
  expect(state.admin).not.toHaveBeenCalled();
});
test("consultas são limitadas à empresa e ocorrências sem pedido acessível não são exibidas",async()=>{
  const result=await loadProductionAlertStatus(manager());
  expect(result.kind).toBe("ok");
  expect(state.scopes.filter(s=>s[1]==="company_id")).toHaveLength(6);
  expect(state.scopes.filter(s=>s[1]==="company_id").every(s=>s[2]==="company-a")).toBe(true);
  if(result.kind!=="ok")throw new Error("missing");
  expect(result.value.rows.map(r=>r.orderId)).toEqual(["order-a"]);
  render(<ProductionAlertStatus result={result}/>);
  expect(screen.getByText("PED-001")).toBeTruthy();
  expect(screen.getByRole("link",{name:/PED-001/}).getAttribute("href")).toBe("/pedidos/order-a");
  expect(screen.getByText(/não significa entregue ou lido/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:/reenviar/i})).toBeNull();
});
test("falha de banco não é mostrada como contagem zero",async()=>{
  state.fail=true;
  const result=await loadProductionAlertStatus(manager());
  expect(result.kind).toBe("unavailable");
  render(<ProductionAlertStatus result={result}/>);
  expect(screen.getByRole("status").textContent).toContain("Não foi possível");
  expect(screen.queryByText("Nenhum aviso requer conferência neste momento.")).toBeNull();
});
