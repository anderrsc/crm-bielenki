import { beforeEach,expect,test,vi } from "vitest";
import { NextRequest } from "next/server";
const session="00000000-0000-4000-8000-000000000001";
const confirmation="00000000-0000-4000-8000-000000000002";
const mocks=vi.hoisted(()=>({
  create:vi.fn(),execute:vi.fn(),admin:vi.fn(),claim:vi.fn(),finish:vi.fn(),cancel:vi.fn(),
}));
vi.mock("@/lib/supabase/server",()=>({createClient:mocks.create}));
vi.mock("@/lib/lia-interna/tools",()=>({executeConfirmedAction:mocks.execute}));
vi.mock("@/lib/lia-interna/confirmations",async(importOriginal)=>{
  const original=await importOriginal<typeof import("@/lib/lia-interna/confirmations")>();
  return {...original,confirmationAdmin:mocks.admin,claimConfirmation:mocks.claim,finishConfirmation:mocks.finish,cancelConfirmation:mocks.cancel};
});
import { POST } from "@/app/api/lia-interna/confirm/route";
function request(body:unknown){return new NextRequest("http://localhost/api/lia-interna/confirm",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})}
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.admin.mockReturnValue({});
  mocks.claim.mockResolvedValue({kind:"claimed",params:{tool:"criar_tarefa",title:"Original"}});
  mocks.execute.mockResolvedValue({ok:true,message:"Criado"});
  mocks.finish.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(true);
  mocks.create.mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:"user"}},error:null})},from:(name:string)=>{
    const q:any={single:async()=>({data:{company_id:"company",status:"ativo"},error:null}),maybeSingle:async()=>({data:{id:session},error:null}),insert:async()=>({error:null})};
    for(const k of ["select","eq"])q[k]=()=>q;
    return q;
  }});
});
test("endpoint rejeita formato legado com parâmetros enviados pelo navegador",async()=>{
  const result=await POST(request({session_id:session,params:{tool:"dar_baixa",amount:9000}}));
  expect(result.status).toBe(400);expect(mocks.execute).not.toHaveBeenCalled();
});
test("endpoint ignora parâmetros adulterados e executa somente a proposta registrada",async()=>{
  const result=await POST(request({session_id:session,confirmation_id:confirmation,params:{tool:"dar_baixa",amount:9000}}));
  expect(result.status).toBe(200);
  expect(mocks.execute).toHaveBeenCalledWith({tool:"criar_tarefa",title:"Original"},{companyId:"company",userId:"user",sessionId:session});
  expect(mocks.finish).toHaveBeenCalledWith({},expect.anything(),confirmation,"succeeded");
});
test("confirmação inválida ou consumida nunca chega ao executor",async()=>{
  mocks.claim.mockResolvedValue({kind:"invalid"});
  expect((await POST(request({session_id:session,confirmation_id:confirmation}))).status).toBe(409);
  expect(mocks.execute).not.toHaveBeenCalled();
});
test("cancelamento não executa ação",async()=>{
  expect((await POST(request({session_id:session,confirmation_id:confirmation,decision:"cancel"}))).status).toBe(200);
  expect(mocks.cancel).toHaveBeenCalledWith({},expect.anything(),confirmation);
  expect(mocks.execute).not.toHaveBeenCalled();
});
test("falha ambígua é registrada e não sugere repetição automática",async()=>{
  mocks.execute.mockRejectedValue(new Error("timeout"));
  const result=await POST(request({session_id:session,confirmation_id:confirmation}));
  expect(result.status).toBe(502);
  expect(mocks.finish).toHaveBeenCalledWith({},expect.anything(),confirmation,"unknown");
});
