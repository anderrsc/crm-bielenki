import type { SupabaseClient } from "@supabase/supabase-js";
import { selectOwnProfile } from "@/lib/own-profile";
import { factoryAdmin } from "@/lib/factory-os-server";

const STATES = ["pending","sending","unknown","failed"] as const;
type State = typeof STATES[number];
export type AlertStatusRow = { id:string; orderId:string; orderNumber:string|null; phase:number; event:string; state:State; attempts:number; createdAt:string; availableAt:string|null };
export type AlertStatus = { counts:Record<State,number>; acceptedWeek:number; rows:AlertStatusRow[] };
export type AlertStatusResult = { kind:"hidden" } | {kind:"unavailable"} | {kind:"ok"; value:AlertStatus};

/** A fila permanece inacessível à sessão normal. Leitura limitada e só no servidor,
 * após autenticação, empresa e permissões verificadas pela sessão do funcionário. */
export async function loadProductionAlertStatus(db:SupabaseClient):Promise<AlertStatusResult> {
  const [profile,role,orders] = await Promise.all([
    selectOwnProfile<{company_id:string;status:string}>(db,"company_id,status"),
    db.rpc("has_role",{roles:["administrador","gerente"]}),
    db.rpc("has_table_access",{resource:"orders",action:"select"}),
  ]);
  if(profile.error||!profile.data?.company_id||profile.data.status!=="ativo"||role.error||role.data!==true||orders.error||orders.data!==true)return {kind:"hidden"};
  const companyId=profile.data.company_id;
  const admin=factoryAdmin();
  if(!admin)return {kind:"unavailable"};
  const scoped=()=>admin.from("production_whatsapp_outbox").select("id",{count:"exact",head:true}).eq("company_id",companyId);
  const week=new Date(Date.now()-7*86400000).toISOString();
  const [counts,accepted,recent]=await Promise.all([
    Promise.all(STATES.map(state=>scoped().eq("state",state))),
    scoped().eq("state","sent").gte("sent_at",week),
    admin.from("production_whatsapp_outbox").select("id,order_id,phase,event,state,attempts,created_at,available_at")
      .eq("company_id",companyId).in("state",["unknown","failed"]).order("created_at",{ascending:false}).limit(15),
  ]);
  if(counts.some(r=>r.error||r.count===null)||accepted.error||accepted.count===null||recent.error)return {kind:"unavailable"};
  const ids=[...new Set((recent.data??[]).map(r=>r.order_id))];
  const orderResult=ids.length?await db.from("orders").select("id,order_number").eq("company_id",companyId).in("id",ids):{data:[],error:null};
  if(orderResult.error)return {kind:"unavailable"};
  const labels=new Map((orderResult.data??[]).map(o=>[o.id,o.order_number]));
  return {kind:"ok",value:{
    counts:Object.fromEntries(STATES.map((s,i)=>[s,counts[i].count??0])) as Record<State,number>,
    acceptedWeek:accepted.count,
    rows:(recent.data??[]).filter(r=>labels.has(r.order_id)).map(r=>({id:r.id,orderId:r.order_id,orderNumber:labels.get(r.order_id)??null,phase:r.phase,event:r.event,state:r.state as State,attempts:r.attempts,createdAt:r.created_at,availableAt:r.available_at})),
  }};
}
