import { getRequestClient } from "@/lib/supabase/server";
import { selectOwnProfile } from "@/lib/own-profile";
import { loadClientHistory } from "@/lib/client-history";
import { ClientHistoryView } from "@/components/client-history-view";
import { RelatedConversations } from "@/components/related-conversations";

export async function ClientHistory({clientId,sites}:{clientId:string;sites:{id:string;name:string}[]}){
  const db=await getRequestClient();
  const profile=await selectOwnProfile<{company_id:string;status:string}>(db,"company_id,status");
  if(profile.error||!profile.data?.company_id||profile.data.status!=="ativo")return null;
  const companyId=profile.data.company_id;
  const client=await db.from("clients").select("id").eq("id",clientId).eq("company_id",companyId).maybeSingle();
  if(client.error||!client.data)return null;
  const [data,conversations]=await Promise.all([
    loadClientHistory(db,companyId,clientId,sites.map(s=>s.id)).catch(()=>({records:[],warnings:["Não foi possível consultar o histórico agora."],accessibleSources:0,limited:false})),
    RelatedConversations({db,companyId,clientId}).catch(()=>null),
  ]);
  return <><ClientHistoryView data={data} sites={sites}/>{conversations&&<div className="mt-4 flex flex-wrap gap-2">{conversations}</div>}</>;
}
