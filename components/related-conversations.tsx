import Link from "next/link";
import { MessageCircle } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { shortDate } from "@/lib/utils";

/** Somente conversas já vinculadas ao cliente. Não adivinhar telefone nem selecionar um canal por conta própria. */
export async function RelatedConversations({db,companyId,clientId}:{db:SupabaseClient;companyId:string;clientId:string}) {
  const access=await db.rpc("has_table_access",{resource:"conversations",action:"select"});
  if(access.error||access.data!==true)return null;
  const result=await db.from("conversations").select("id,channel_id,contact_name,phone,last_message_at")
    .eq("company_id",companyId).eq("client_id",clientId).eq("channel","whatsapp").is("archived_at",null)
    .order("last_message_at",{ascending:false,nullsFirst:false}).limit(6);
  if(result.error)return <p className="text-xs text-ink/60">Não foi possível consultar as conversas vinculadas.</p>;
  if(!result.data?.length)return null;
  const conversations=result.data;
  const channelIds=[...new Set(conversations.map(c=>c.channel_id).filter((id):id is string=>typeof id==="string"))];
  const channels=channelIds.length?await db.from("whatsapp_channels").select("id,name").eq("company_id",companyId).in("id",channelIds):{data:[]};
  const labels=new Map((channels.data??[]).map(c=>[c.id,c.name]));
  if(conversations.length===1)return <Link className="button-ghost" href={`/atendimento?c=${conversations[0].id}`}><MessageCircle size={16}/> Abrir WhatsApp vinculado</Link>;
  return <details className="w-full rounded-lg border border-sand p-3">
    <summary className="cursor-pointer text-sm font-semibold">Conversas WhatsApp vinculadas</summary>
    <ul className="mt-2 divide-y">{conversations.map(c=><li key={c.id}><Link className="flex min-h-11 flex-wrap items-center gap-2 py-2 text-sm" href={`/atendimento?c=${c.id}`}>
      <MessageCircle size={16} className="shrink-0"/><span className="min-w-0 flex-1">{labels.get(c.channel_id)??"Canal WhatsApp"} · {c.contact_name||"Contato"}{c.phone?` · final ${String(c.phone).slice(-4)}`:""}</span>
      <span className="text-xs text-ink/60">{shortDate(c.last_message_at)}</span></Link></li>)}</ul>
  </details>;
}
