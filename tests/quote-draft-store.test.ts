// @vitest-environment jsdom
import { beforeEach,expect,test } from "vitest";
import { acknowledgeLocal,readLocal,writeLocal,draftHeaders,canonicalDraftData,type LocalDraft } from "@/lib/quote-draft-store";
const sent:LocalDraft={v:1,id:"draft",kind:"calhas",quote_id:null,title:"Cliente",total:0,data:{notes:"primeiro"},base_version:null,saved_at:"2026-12-07T10:00:00.000Z",synced:false};
beforeEach(()=>localStorage.clear());
test("resposta atrasada não substitui nem apaga uma revisão mais nova",()=>{
  const newer={...sent,data:{notes:"mais novo"},saved_at:"2026-12-07T10:01:00.000Z"};
  writeLocal("user",newer);
  for(const status of ["ok","old","saved"] as const)expect(acknowledgeLocal("user",sent,status)).toBe(false);
  expect(readLocal("user","draft")).toEqual(newer);
});
test("old preserva a cópia em conflito em vez de afirmar sincronização",()=>{
  writeLocal("user",sent);
  expect(acknowledgeLocal("user",sent,"old")).toBe(true);
  expect(readLocal("user","draft")).toMatchObject({conflict:true,synced:false,data:sent.data});
});
test("a cópia confirmada só é marcada na conta de origem",()=>{
  writeLocal("user",sent);writeLocal("other",sent);
  expect(acknowledgeLocal("user",sent,"ok")).toBe(true);
  expect(readLocal("user","draft")?.synced).toBe(true);
  expect(readLocal("other","draft")?.synced).toBe(false);
  expect(draftHeaders("user")["X-CRM-Draft-Owner"]).toBe("user");
});

test("JSONB com chaves reordenadas representa o mesmo rascunho",()=>{
  const a={items:[{meters:7,quantity:1}],notes:"x"};
  const b={notes:"x",items:[{quantity:1,meters:7}]};
  expect(canonicalDraftData(a)).toBe(canonicalDraftData(b));
  expect(canonicalDraftData(a)).not.toBe(canonicalDraftData({...b,notes:"y"}));
  writeLocal("user",{...sent,data:a});
  expect(acknowledgeLocal("user",{...sent,data:b},"ok")).toBe(true);
});
