"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight,History } from "lucide-react";
import type { ClientHistoryData } from "@/lib/client-history";
import { shortDate } from "@/lib/utils";
import { statusLabel } from "@/lib/status-label";

type Site={id:string;name:string};
export function ClientHistoryView({data,sites}:{data:ClientHistoryData;sites:Site[]}){
  const [kind,setKind]=useState("all"),[siteId,setSiteId]=useState("all"),[expanded,setExpanded]=useState(false);
  const types=[...new Set(data.records.map(r=>r.kind))];
  const names=new Map(sites.map(s=>[s.id,s.name]));
  const visible=data.records.filter(r=>(kind==="all"||r.kind===kind)&&(siteId==="all"||(siteId==="unlinked"?r.siteId===null:r.siteId===siteId)));
  return <section id="historico-cliente" className="card mt-5 scroll-mt-28 overflow-hidden">
    <header className="border-b p-5"><h2 className="flex items-center gap-2 font-semibold"><History size={17}/>Histórico do cliente e das obras</h2><p className="mt-1 text-xs text-ink/60">Registros recentes dos módulos permitidos, ordenados pela criação. O status é o atual; não é um log de auditoria.</p></header>
    {data.warnings.map(w=><p key={w} role="status" className="px-5 pt-3 text-xs text-amber-800">{w}</p>)}
    {data.accessibleSources===0?<p className="p-5 text-sm text-ink/60">Nenhuma fonte disponível para suas permissões.</p>:<>
      <div className="flex flex-wrap gap-3 p-4">
        <label className="min-w-0 flex-1"><span className="label">Tipo de registro</span><select className="field w-full" value={kind} onChange={e=>{setKind(e.target.value);setExpanded(false)}}><option value="all">Todos</option>{types.map(t=><option key={t}>{t}</option>)}</select></label>
        <label className="min-w-0 flex-1"><span className="label">Obra</span><select className="field w-full" value={siteId} onChange={e=>{setSiteId(e.target.value);setExpanded(false)}}><option value="all">Todas</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}<option value="unlinked">Sem vínculo confirmado</option></select></label>
      </div>
      {visible.length?<ul className="divide-y">{visible.slice(0,expanded?visible.length:10).map(r=><li key={r.href}><Link href={r.href} className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-cream/50"><div className="min-w-0 flex-1"><p className="text-xs text-ink/55">{r.kind} · {shortDate(r.createdAt)}</p><p className="font-semibold">{r.number}</p><p className="text-xs text-ink/60">{r.siteId?names.get(r.siteId)??"Obra não identificada":"Sem vínculo de obra confirmado"}{r.status?` · ${statusLabel(r.status)}`:""}</p></div><ArrowUpRight size={16} className="shrink-0 text-ink/50"/></Link></li>)}</ul>:<p className="p-5 text-sm text-ink/60">{data.warnings.length?"Nenhum registro disponível nesta consulta; algumas fontes não puderam ser carregadas.":"Nenhum registro recente neste filtro."}</p>}
      <footer className="border-t p-4 text-xs text-ink/60"><p>{visible.length} registro(s) nesta consulta. {data.limited?"Há registros anteriores nos módulos de origem. ":""}Até 25 por módulo; instalações vinculadas aos pedidos recentes. Obras sem vínculo explícito não são inferidas.</p>{visible.length>10&&<button type="button" className="button-ghost mt-3" onClick={()=>setExpanded(!expanded)}>{expanded?"Mostrar menos":`Mostrar todos os ${visible.length} registros`}</button>}</footer>
    </>}
  </section>;
}
