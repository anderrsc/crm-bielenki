import Link from "next/link";
import { ArrowRight, CalendarDays, ClipboardCheck, ListTodo, Ruler, Wrench } from "lucide-react";
import { getAuthUser, getRequestClient } from "@/lib/supabase/server";
import { shortDate, todayISO, APP_TIME_ZONE } from "@/lib/utils";

type WorkItem = { key: string; title: string; category: string; href: string; due: string | null; icon: typeof ListTodo };

/** Atribuições reais do usuário, não uma cópia da agenda nem da central de pendências. */
export async function MyWork() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  const db = await getRequestClient();
  const user = await getAuthUser(db);
  if (!user) return null;
  const [tasks, checklist, measurements, installations] = await Promise.all([
    db.from("tasks").select("id,title,due_at").eq("assigned_to",user.id)
      .in("status",["pendente","em_andamento"]).order("due_at",{ascending:true,nullsFirst:false}).limit(6),
    db.from("order_checklist_items").select("id,title,order_id,due_date").eq("responsible_id",user.id)
      .in("status",["pendente","em_andamento","bloqueado"]).order("due_date",{ascending:true,nullsFirst:false}).limit(6),
    db.from("measurements").select("id,measurement_number,scheduled_at").eq("responsible_id",user.id)
      .is("completed_at",null).not("status","in","(medicao_concluida,cancelado)").order("scheduled_at",{ascending:true,nullsFirst:false}).limit(6),
    db.from("installations").select("id,scheduled_at").eq("responsible_id",user.id)
      .is("completed_at",null).not("status","in","(concluida,concluido,cancelada,cancelado)").order("scheduled_at",{ascending:true,nullsFirst:false}).limit(6),
  ]);
  const failed = [tasks,checklist,measurements,installations].some(r=>!!r.error);
  const entries: WorkItem[] = [
    ...(tasks.data ?? []).map(t=>({key:"task:"+t.id,title:t.title,category:"Tarefa",href:"/agenda",due:t.due_at,icon:ListTodo})),
    ...(checklist.data ?? []).map(t=>({key:"check:"+t.id,title:t.title,category:"Pedido",href:`/pedidos/${t.order_id}`,due:t.due_date,icon:ClipboardCheck})),
    ...(measurements.data ?? []).map(t=>({key:"measure:"+t.id,title:t.measurement_number || "Conferir medição",category:"Medição",href:`/medicoes/${t.id}`,due:t.scheduled_at,icon:Ruler})),
    ...(installations.data ?? []).map(t=>({key:"install:"+t.id,title:"Acompanhar instalação",category:"Instalação",href:`/instalacoes/${t.id}`,due:t.scheduled_at,icon:Wrench})),
  ];
  entries.sort((a,b)=>(a.due??"9999").localeCompare(b.due??"9999")||a.key.localeCompare(b.key));
  const today = todayISO();
  const localDate = (due: string) => due.includes("T") ? new Intl.DateTimeFormat("en-CA",{timeZone:APP_TIME_ZONE,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(due)) : due.slice(0,10);
  return <section aria-label="Meu trabalho" className="card mb-5 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="font-semibold">Meu trabalho</h2><p className="mt-1 text-xs text-ink/60">Atribuições vinculadas à sua conta</p></div>
      <Link href="/pendencias" className="button-ghost text-sm">Pendências da equipe</Link>
    </div>
    {failed && <p role="status" className="mt-3 text-xs text-ink/60">Algumas fontes de tarefas não estão disponíveis. Consulte os módulos de origem.</p>}
    {!entries.length && !failed && <p className="mt-3 text-sm text-ink/60">Nenhuma atribuição aberta encontrada.</p>}
    <ul className="mt-2 divide-y">{entries.slice(0,6).map(item=>{
      const overdue=!!item.due&&localDate(item.due)<today;
      return <li key={item.key}><Link href={item.href} className="flex min-h-14 items-center gap-3 py-3">
        <item.icon className="h-5 w-5 shrink-0 text-ink/60"/>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{item.title}</span><span className="text-xs text-ink/60">{item.category}</span></span>
        <span className={`flex shrink-0 items-center gap-1 text-xs ${overdue?"text-red-700":"text-ink/60"}`}><CalendarDays className="h-3.5 w-3.5"/>{item.due?shortDate(item.due):"Sem data"}</span><ArrowRight className="h-4 w-4 shrink-0 text-ink/40"/>
      </Link></li>;
    })}</ul>
    {entries.length>6&&<p className="mt-2 text-xs text-ink/60">Mostrando as 6 atribuições com data mais próxima. Consulte os módulos para as demais.</p>}
  </section>;
}
