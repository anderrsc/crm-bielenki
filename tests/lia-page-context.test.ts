import { expect,test,vi } from "vitest";
import { parseLiaPage,contextualSuggestions } from "@/lib/lia-interna/page-context";
import { resolveLiaPage } from "@/lib/lia-interna/page-context-server";
import type { SupabaseClient } from "@supabase/supabase-js";
const id="00000000-0000-4000-8000-000000000001";
test("somente rotas e IDs explicitamente permitidos",()=>{
  expect(parseLiaPage("/pedidos/"+id)).toMatchObject({resource:"orders",id});
  expect(parseLiaPage("/atendimento?c="+id)).toMatchObject({resource:"conversations",id});
  expect(contextualSuggestions("pedidos")).toContain("Qual é a próxima ação deste pedido?");
  for(const p of ["/pedidos","/pedidos/"+id+"/editar","/financeiro/"+id,"/api/"+id,"/atendimento/"+id,"/clientes/not-a-uuid","https://externo.test/pedidos/"+id,{},null])expect(parseLiaPage(p)).toBeNull();
});
test("nega consulta de contexto sem permissão explícita",async()=>{
  const from=vi.fn();const rpc=vi.fn().mockResolvedValue({data:false,error:null});
  expect(await resolveLiaPage({rpc,from} as unknown as SupabaseClient,"empresa","/pedidos/"+id)).toBeNull();
  expect(from).not.toHaveBeenCalled();
});
test("contexto usa empresa e ID, rejeita registro invisível",async()=>{
  const q={select:vi.fn(),eq:vi.fn(),maybeSingle:vi.fn().mockResolvedValue({data:null,error:null})};
  q.select.mockReturnValue(q);q.eq.mockReturnValue(q);
  const rpc=vi.fn().mockResolvedValue({data:true,error:null});const from=vi.fn().mockReturnValue(q);
  const db={rpc,from} as unknown as SupabaseClient;
  expect(await resolveLiaPage(db,"empresa","/pedidos/"+id)).toBeNull();
  expect(q.eq).toHaveBeenCalledWith("company_id","empresa");expect(q.eq).toHaveBeenCalledWith("id",id);
  q.maybeSingle.mockResolvedValue({data:{id,order_number:"PED-001"},error:null});
  expect(await resolveLiaPage(db,"empresa","/pedidos/"+id)).toEqual({type:"Pedido",record:{id,order_number:"PED-001"}});
});
