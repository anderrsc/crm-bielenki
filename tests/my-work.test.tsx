// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
const state = vi.hoisted(()=>({user:{id:"actor"} as {id:string}|null,eq:vi.fn(),from:vi.fn(),results:{} as Record<string,any>}));
vi.mock("@/lib/supabase/server",()=>({
  getAuthUser:async()=>state.user,
  getRequestClient:async()=>({from:state.from}),
}));
import { MyWork } from "@/components/my-work";
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.clearAllMocks();});
function setup(){
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://test.supabase.co");
  state.user={id:"actor"};
  state.results={tasks:{data:[{id:"task1",title:"Ligar para cliente",due_at:null}],error:null},order_checklist_items:{data:[{id:"check1",title:"Conferir medidas",order_id:"order1",due_date:"2026-12-01"}],error:null}};
  state.from.mockImplementation((table:string)=>{
    const q:any={then:(ok:any)=>Promise.resolve(state.results[table]??{data:[],error:null}).then(ok)};
    for(const method of ["select","in","is","not","order","limit"])q[method]=()=>q;
    q.eq=(col:string,val:string)=>{state.eq(table,col,val);return q};
    return q;
  });
}
test("consulta só atribuições do usuário autenticado e abre o pedido vinculado",async()=>{
  setup();render(await MyWork());
  expect(state.eq).toHaveBeenCalledWith("tasks","assigned_to","actor");
  for(const table of ["order_checklist_items","measurements","installations"])expect(state.eq).toHaveBeenCalledWith(table,"responsible_id","actor");
  expect(screen.getByRole("link",{name:/Conferir medidas/}).getAttribute("href")).toBe("/pedidos/order1");
  expect(screen.getByText("Ligar para cliente")).toBeTruthy();
});
test("falha parcial não apresenta estado vazio enganoso",async()=>{
  setup();state.results={tasks:{data:null,error:{message:"timeout"}}};
  render(await MyWork());
  expect(screen.getByRole("status").textContent).toContain("não estão disponíveis");
  expect(screen.queryByText("Nenhuma atribuição aberta encontrada.")).toBeNull();
});
test("sem usuário não consulta atribuições",async()=>{
  setup();state.user=null;
  expect(await MyWork()).toBeNull();expect(state.from).not.toHaveBeenCalled();
});
