import Link from "next/link";
import { ArrowUpRight,BriefcaseBusiness } from "lucide-react";
import { Suspense } from "react";
import { MyWork } from "@/components/my-work";
import { workShortcuts } from "@/lib/dashboard-work";

export function DashboardWorkHome({name,roles,allowed}:{name:string;roles:readonly string[];allowed:readonly string[]}) {
  const links=workShortcuts(roles,allowed);
  return <div className="mx-auto max-w-[1100px] space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold text-forest">Sua área de trabalho</p><h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Olá, {name.split(" ")[0]||"equipe"}</h1><p className="mt-1 text-sm text-ink/60">Atribuições e módulos relevantes para sua função.</p></div>
      <Link className="button-ghost" href="/dashboard?aba=geral">Visão geral</Link>
    </header>
    <Suspense fallback={<div className="ui-skeleton h-24" aria-hidden/>}><MyWork/></Suspense>
    <section aria-label="Atalhos da sua função">
      <div className="mb-3 flex items-center gap-2"><BriefcaseBusiness size={18} className="text-forest"/><h2 className="font-semibold">Atalhos da sua função</h2></div>
      {links.length?<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{links.map(l=><Link href={l.href} key={l.href} className="card flex min-h-20 items-center gap-3 p-4 transition hover:border-forest">
        <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{l.label}</h3><p className="mt-1 text-xs text-ink/60">{l.description}</p></div><ArrowUpRight size={18} className="shrink-0 text-ink/50"/>
      </Link>)}</div>:<p className="text-sm text-ink/60">Nenhum atalho disponível para suas permissões. Consulte o administrador.</p>}
    </section>
  </div>;
}
