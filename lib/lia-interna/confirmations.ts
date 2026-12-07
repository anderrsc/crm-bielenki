import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";

type Scope={companyId:string;userId:string;sessionId:string};
export const validConfirmationId=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const ACTIONS=new Set(["registrar_compra","dar_baixa","enviar_recibo","enviar_whatsapp","criar_tarefa","desfazer_ultima_acao","corrigir_corpo_mensagem"]);
export function confirmationAdmin(){
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url&&key?createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}):null;
}
export async function issueConfirmation(db:SupabaseClient,scope:Scope,params:Record<string,unknown>) {
  if(typeof params.tool!=="string"||!ACTIONS.has(params.tool))return null;
  if(JSON.stringify(params).length>32000)return null;
  // Expiradas nunca são executáveis; a limpeza é limitada ao usuário/sessão.
  const now=new Date().toISOString();
  await db.from("lia_action_confirmations").delete().eq("company_id",scope.companyId).eq("user_id",scope.userId).eq("session_id",scope.sessionId).eq("state","pending").lt("expires_at",now);
  const {data,error}=await db.from("lia_action_confirmations").insert({company_id:scope.companyId,user_id:scope.userId,session_id:scope.sessionId,params,expires_at:new Date(Date.now()+10*60000).toISOString()}).select("id").single();
  return error||!validConfirmationId(data?.id)?null:data.id;
}
export async function claimConfirmation(db:SupabaseClient,scope:Scope,id:string) {
  if(!validConfirmationId(id))return {kind:"invalid"} as const;
  // UPDATE condicional atômico: dois cliques ou duas instâncias não executam duas vezes.
  const {data,error}=await db.from("lia_action_confirmations").update({state:"executing",claimed_at:new Date().toISOString()})
    .eq("id",id).eq("company_id",scope.companyId).eq("user_id",scope.userId).eq("session_id",scope.sessionId).eq("state","pending").gt("expires_at",new Date().toISOString()).select("params").maybeSingle();
  if(error)return {kind:"unavailable"} as const;
  if(!data)return {kind:"invalid"} as const;
  if(!data.params||typeof data.params.tool!=="string"||!ACTIONS.has(data.params.tool))return {kind:"invalid"} as const;
  return {kind:"claimed",params:data.params as Record<string,unknown>} as const;
}
export async function finishConfirmation(db:SupabaseClient,scope:Scope,id:string,state:"succeeded"|"failed"|"unknown") {
  const {error}=await db.from("lia_action_confirmations").update({state,params:{},finished_at:new Date().toISOString()})
    .eq("id",id).eq("company_id",scope.companyId).eq("user_id",scope.userId).eq("session_id",scope.sessionId).eq("state","executing");
  if(error)console.error("[lia-confirmation] não foi possível registrar resultado",error.code);
}

export async function cancelConfirmation(db:SupabaseClient,scope:Scope,id:string) {
  if(!validConfirmationId(id))return false;
  const {data,error}=await db.from("lia_action_confirmations").update({state:"cancelled",params:{},finished_at:new Date().toISOString()})
    .eq("id",id).eq("company_id",scope.companyId).eq("user_id",scope.userId).eq("session_id",scope.sessionId).eq("state","pending").select("id").maybeSingle();
  return !error&&!!data;
}
