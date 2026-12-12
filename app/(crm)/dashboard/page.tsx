import { DecisionPanel } from "@/components/decision-panel";
import { countByGroup, percentBr } from "@/lib/order-etapa-groups";
import { Suspense } from "react";
import { PriorityQueue } from "@/components/priority-queue";
import { MyWork } from "@/components/my-work";
import { DashboardWorkHome } from "@/components/dashboard-work-home";
import { defaultDashboardTab } from "@/lib/dashboard-work";
import { moduleResources } from "@/lib/module-access";
import { DashboardOverview } from "@/components/dashboard-overview";
import { QuickClientDialog } from "@/components/quick-client-dialog";
import { MobileHome } from "@/components/mobile-home";
import Link from "next/link";
import {
  AlertCircle, AlertTriangle, ArrowUpRight, BadgeCheck, BarChart3, Bell,
  CalendarClock, CircleDollarSign, ClipboardList, FileText, ShoppingCart,
  TrendingUp, Users, WalletCards,
} from "lucide-react";
import { getAuthUser, getRequestClient } from "@/lib/supabase/server";
import { money, shortDate, todayISO } from "@/lib/utils";

async function loadLeadSources() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  const db = await getRequestClient();
  const { data } = await db.from("lead_sources").select("id,name").eq("active", true).order("sort_order");
  return (data ?? []) as { id: string; name: string }[];
}

async function loadDashboard(aba: string) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  const db = await getRequestClient();
  const date = todayISO();
  const geral = aba === "geral";
  const none = Promise.resolve({ data: null });
  const [summaryRes, execRes, actionsRes, alertsRes, reportRes, upcomingRes, ordersCountRes, stagesRes, installsRes, etapasRes] = await Promise.all([
    db.rpc("dashboard_summary"),
    db.rpc("dashboard_executivo"),
    // Acoes, alertas, relatorio do ano e agenda so aparecem na aba Geral.
    geral ? db.from("v_order_overview").select("*").neq("operational_status","finalizado").order("next_action_date",{ascending:true}).limit(6) : none,
    geral ? db.from("operational_alerts").select("*").eq("resolved",false).order("created_at",{ascending:false}).limit(5) : none,
    // Tambem na aba Producao: pedidos travados e compras atrasadas saem daqui, como nos Relatorios.
    geral || aba === "producao" ? db.rpc("reporting_summary", {p_start: date.slice(0,4)+"-01-01", p_end:date}) : none,
    geral ? db.from("v_operational_agenda").select("id,title,starts_at,status,event_type,client_name,source").gte("starts_at",date).order("starts_at").limit(30) : none,
    geral ? db.from("v_order_overview").select("id",{count:"exact",head:true}).not("operational_status","in","(finalizado,cancelado)") : none,
    geral ? db.rpc("operational_indicators") : none,
    // Instalações de hoje: fichas e compromissos da Agenda, como na tela de Instalações.
    db.from("v_installation_board").select("id",{count:"exact",head:true}).in("situation",["agendada","em_andamento"]).gte("scheduled_at",`${date}T00:00:00-03:00`).lte("scheduled_at",`${date}T23:59:59-03:00`),
    // Pedidos ativos por etapa: a mesma coluna que a lista de Pedidos mostra, então cada cartão fecha com a lista.
    geral ? db.rpc("order_etapa_counts") : none,
  ]);
  return {
    ...(summaryRes.data as Record<string,unknown> ?? {}),
    ...(execRes.data  as Record<string,unknown> ?? {}),
    actions: actionsRes.data,
    alerts:  alertsRes.data,
    report: reportRes.data,
    upcoming: upcomingRes.data,
    activeOrders: (ordersCountRes as { count?: number | null }).count ?? 0,
    stagesData: stagesRes.data,
    etapas: etapasRes.data,
    ...(typeof (installsRes as { count?: number | null }).count === "number" ? { instalacoes_hoje: (installsRes as { count: number }).count } : {}),
  };
}

const ALERTA_ICON: Record<string,string>  = { lead_sem_resposta:"⚠️", parcela_vencida:"💰", producao_atrasada:"🏭", instalacao_atrasada:"🔧" };
const ALERTA_COR:  Record<string,string>  = { critical:"bg-red-100 text-red-700", high:"bg-red-100 text-red-700", medium:"bg-amber-100 text-amber-700", low:"bg-slate-100 text-slate-600" };
const ALERTA_LABEL:Record<string,string>  = { critical:"CRÍTICO", high:"ALTO", medium:"MÉDIO", low:"BAIXO" };

export default async function Dashboard({ searchParams }: { searchParams?: Promise<{ aba?: string }> }) {
  const sp   = searchParams ? await searchParams : {};
  const financialDb = await getRequestClient();
  // Consultas em paralelo (o banco fica longe do servidor: cada uma em fila soma uma ida e volta).
  const loadProfile = async () => {
    const u = await getAuthUser(financialDb);
    return u ? ((await financialDb.from("profiles").select("full_name").eq("id", u.id).maybeSingle()).data?.full_name as string | undefined) : undefined;
  };
  // O que não depende do cargo já sai junto com a consulta dos cargos (uma ida ao banco a menos).
  const hasDb = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const profileP = loadProfile();
  const accessP = hasDb ? financialDb.rpc("has_table_access", {resource:"financial_entries",action:"select"}) : Promise.resolve({ data: null });
  const sourcesP = loadLeadSources();
  const roleResult = hasDb ? await financialDb.rpc("current_user_roles") : {data:null};
  const roles = Array.isArray(roleResult.data)?roleResult.data as string[]:[];
  const wanted = defaultDashboardTab(roles,sp.aba);
  if(wanted==="trabalho" && hasDb){
    const [access,name]=await Promise.all([financialDb.rpc("viewable_resources",{p_resources:moduleResources}),profileP]);
    const allowed = !access.error&&Array.isArray(access.data)?access.data as string[]:[];
    return <DashboardWorkHome name={name??"equipe"} roles={roles} allowed={allowed}/>;
  }
  const [accessRes, firstData, sources, firstName] = await Promise.all([accessP, loadDashboard(wanted), sourcesP, profileP]);
  const canViewFinancial = accessRes.data === true;
  const aba = wanted === "financeiro" && !canViewFinancial ? "geral" : wanted;
  // Sem permissão para a aba Financeiro: os números dela não são mostrados; carrega a geral.
  const data = aba === wanted ? firstData : await loadDashboard(aba);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d    = data as any;

  const vendas   = d?.vendas_mes        ?? d?.month_sales  ?? 0;
  const receitas = d?.receitas_abertas  ?? d?.receivable   ?? 0;
  const despesas = d?.despesas_abertas  ?? d?.payable      ?? 0;
  const saldo    = receitas - despesas;

  // Início no celular (referências): saudação, indicadores, agenda de hoje e etapas dos pedidos.
  const profileName = aba === "geral" ? firstName : undefined;
  const hour = Number(new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false }));
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const dateRaw = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" });
  const dateLabel = dateRaw.charAt(0).toUpperCase() + dateRaw.slice(1);
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const todayEvents = ((d?.upcoming ?? []) as { id: string; source?: string; title: string; starts_at: string; event_type: string; client_name?: string }[]).filter(e => new Date(e.starts_at).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) === todayKey);
  const st = d?.stagesData as Record<string, number> | null | undefined;
  const etapaRows = (d?.etapas ?? []) as Array<{ etapa: string | null; quantidade: number }>;
  const byGroup = countByGroup(etapaRows);
  const groupCount = (...keys: string[]) => byGroup.groups.filter(g => keys.includes(g.key)).reduce((n, g) => n + g.count, 0);
  const stages = st ? {
    measure: groupCount("medidas"),
    production: groupCount("corte", "producao"),
    install: groupCount("instalacao"),
    done: st.servicos_concluidos_mes ?? 0,
  } : null;
  const overdueReceivable = Number(d?.overdue_receivable ?? 0);
  // Barras dos últimos 6 meses com vendas registradas (dados reais do relatório; sem dados, o gráfico some).
  const monthNames = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
  const heroBars = ((d?.report?.monthly_sales ?? []) as { mes?: string; month?: string; total: number }[])
    .map(m => ({ key: String(m.mes || m.month || ""), value: Number(m.total) || 0 }))
    .filter(m => m.key.length >= 7)
    .slice(-6)
    .map(m => ({ label: monthNames[Number(m.key.slice(5, 7)) - 1] ?? "", value: m.value, current: m.key.startsWith(new Date().toISOString().slice(0, 7)) }));

  const overdueBadges = [
    (d?.overdue_receivable ?? 0) > 0 && { label:`${money(d.overdue_receivable)} a receber vencido(s)`, href:"/financeiro/receber", color:"bg-red-50 border-red-200 text-red-800", icon:AlertCircle },
    (d?.overdue_payable    ?? 0) > 0 && { label:`${money(d.overdue_payable)} a pagar vencido(s)`,      href:"/financeiro/pagar",  color:"bg-orange-50 border-orange-200 text-orange-800", icon:AlertCircle },
    (d?.due_today          ?? 0) > 0 && { label:`${d.due_today} vencimento(s) hoje`,                   href:"/financeiro",        color:"bg-amber-50 border-amber-200 text-amber-800", icon:AlertTriangle },
    (d?.orcamentos_pendentes ?? d?.quotes_pending ?? 0) > 0 && { label:`${d?.orcamentos_pendentes ?? d?.quotes_pending} orçamento(s) pendente(s)`, href:"/orcamentos?status=pendentes", color:"bg-blue-50 border-blue-200 text-blue-800", icon:FileText },
  ].filter(item => item && (canViewFinancial || !item.href.startsWith("/financeiro"))) as { label:string; href:string; color:string; icon:typeof AlertCircle }[];

  const ABAS = [
    { key:"geral",      label:"Visão geral" },
    { key:"trabalho",   label:"Meu trabalho" },
    { key:"comercial",  label:"Comercial" },
    { key:"producao",   label:"Produção" },
    { key:"financeiro", label:"Financeiro" },
  ];

  return (
    <div className="mx-auto max-w-[1500px]">
      {aba === "geral" && <MobileHome
        name={(profileName ?? "").split(" ")[0] || "equipe"} greeting={greeting} dateLabel={dateLabel}
        hero={{
          label: canViewFinancial ? "Vendas do mês" : "Orçamentos pendentes",
          value: canViewFinancial ? money(vendas) : String(Number(d?.orcamentos_pendentes ?? d?.quotes_pending ?? 0)),
          note: `${Number(d?.activeOrders ?? 0)} ${Number(d?.activeOrders ?? 0) === 1 ? "pedido" : "pedidos"} em andamento · ${todayEvents.length} ${todayEvents.length === 1 ? "compromisso" : "compromissos"} hoje`,
          bars: canViewFinancial ? heroBars : [],
        }}
        kpis={{ quotes: Number(d?.orcamentos_pendentes ?? d?.quotes_pending ?? 0), orders: Number(d?.activeOrders ?? 0), today: todayEvents.length, leads: Number(d?.leads_novos ?? 0),
          receivable: canViewFinancial ? money(receitas) : null, receivableNote: overdueReceivable > 0 ? `${money(overdueReceivable)} vencido` : "em aberto" }}
        today={todayEvents as never} stages={stages} />}
      {/* Header */}
      <div className={"mobile-dashboard-header mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end"+(aba==="geral"?" hidden":"")}>
        <div>
          <p className="text-xs font-semibold text-forest">Pulso da operação</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight lg:text-4xl">Visão geral</h1>
          <p className="mt-1 text-sm text-ink/50">Visão completa — do comercial à instalação.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <QuickClientDialog sources={sources} />
          <Link href="/pendencias" className="button-ghost flex items-center gap-2">
            <ClipboardList className="h-4 w-4" /> Pendências
          </Link>
          <Link href="/orcamentos/calhas" className="button flex items-center gap-2">
            <FileText className="h-4 w-4" /> Novo orçamento
          </Link>
        </div>
      </div>

      {!process.env.NEXT_PUBLIC_SUPABASE_URL && <div className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><b>Configuração necessária:</b> preencha o arquivo <code>.env.local</code> e execute as migrações.</div>}
      {data && "error" in data && <div className="mb-6 rounded-2xl bg-red-50 p-4 text-sm text-red-700">Não foi possível carregar o painel: {(data as Record<string,string>).error}</div>}

      {overdueBadges.length > 0 && (
        <div className="dash-alerts mb-5 flex flex-wrap gap-2">
          {overdueBadges.map(b => (
            <Link key={b.href} href={b.href} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition hover:opacity-80 ${b.color}`}>
              <b.icon className="h-3.5 w-3.5" />{b.label}
            </Link>
          ))}
        </div>
      )}

      {aba === "geral" && <Suspense fallback={<div className="ui-skeleton mb-6 h-32" aria-hidden />}><DecisionPanel canViewFinancial={canViewFinancial} /></Suspense>}
      {aba === "geral" && <Suspense fallback={<div className="ui-skeleton mb-5 h-24" aria-hidden />}><MyWork /></Suspense>}
      {aba === "geral" && <Suspense fallback={<div className="ui-skeleton mb-6 h-24" aria-hidden />}><PriorityQueue /></Suspense>}

      {/* Tabs */}
      <div className="mobile-dashboard-tabs mb-5 flex gap-2 overflow-x-auto pb-1">
        {ABAS.filter(item => item.key !== "financeiro" || canViewFinancial).map(a => (
          <Link key={a.key} href={`/dashboard?aba=${a.key}`}
            className={`shrink-0 rounded-xl border px-4 py-2 text-sm font-semibold transition
              ${aba === a.key ? "bg-brand-strong text-white border-forest" : "bg-surface border-sand hover:bg-cream"}`}>
            {a.label}
          </Link>
        ))}
      </div>

      {/* ── ABA GERAL ─────────────────────────────────────────── */}
      {aba === "geral" && <>
        <section className="mobile-kpis desktop-only grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {([
            ["Vendas do mês",  money(vendas),   TrendingUp,       "text-emerald-700 bg-emerald-50"],
            ["A receber",      money(receitas), WalletCards,      "text-blue-700 bg-blue-50"],
            ["A pagar",        money(despesas), CircleDollarSign, "text-orange-700 bg-orange-50"],
            ["Saldo previsto", money(saldo),    ArrowUpRight,     saldo >= 0 ? "text-violet-700 bg-violet-50" : "text-red-700 bg-red-50"],
          ] as const).filter(([label]) => canViewFinancial || label === "Vendas do mês").map(([label, value, Icon, color]) => (
            <div className={"card p-5"+(label==="Vendas do mês"?" kpi-highlight":"")} key={label}>
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-ink/55">{label}</p>
                <span className={`rounded-xl p-2.5 ${color}`}><Icon className="h-5 w-5" /></span>
              </div>
              <p className="mt-5 text-2xl font-semibold tracking-tight">{value}</p>
            </div>
          ))}
        </section>

        <section className="desktop-only card mt-5 p-5" aria-label="Pedidos em andamento por etapa">
          <div className="mb-3 flex items-center justify-between">
            <div><h2 className="font-semibold">Pedidos em andamento por etapa</h2><p className="text-xs text-ink/45">Mesma etapa da lista de Pedidos; cada pedido está em uma só</p></div>
            <Link href="/pedidos" className="text-sm font-semibold text-forest" data-testid="etapas-total">{byGroup.total} no total</Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
            {byGroup.groups.filter(g => g.count > 0 || g.key !== "outras").map(g => (
              <Link key={g.key} href={`/pedidos?grupo=${g.key}`} data-testid={`etapa-${g.key}`} className="rounded-xl border p-3 transition hover:bg-cream/50">
                <p className="text-2xl font-semibold">{g.count}</p><p className="text-xs text-ink/60">{g.label}</p>
              </Link>
            ))}
          </div>
        </section>

        <div className="desktop-only"><DashboardOverview report={d?.report} upcoming={d?.upcoming ?? []} /></div>
        <section className="desktop-only mt-5 grid gap-5 xl:grid-cols-[1.55fr_.8fr]">
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b p-5">
              <div><h2 className="font-semibold">Próximas ações</h2><p className="text-xs text-ink/45">Pedidos ativos por prazo</p></div>
              <Link href="/pedidos" className="text-sm font-semibold text-forest">Ver todos</Link>
            </div>
            <div className="divide-y">
              {d?.actions?.length ? d.actions.map((x: Record<string,string>) => (
                <Link href={`/pedidos/${x.id}`} key={x.id} className="grid gap-2 p-4 transition hover:bg-cream/50 sm:grid-cols-[1fr_1.5fr_auto] sm:items-center">
                  <div><p className="text-xs text-ink/40">{x.order_number}</p><p className="font-semibold">{x.client_name}</p></div>
                  <div><p className="text-xs text-ink/40">Próxima ação</p><p className="text-sm">{x.etapa_acao || x.etapa || "Definir próxima ação"}</p></div>
                  <span className="text-xs font-semibold text-ink/55">{shortDate(x.next_action_date)}</span>
                </Link>
              )) : <div className="p-10 text-center text-sm text-ink/45">{Number(d?.activeOrders ?? 0) > 0 ? "Não foi possível carregar as próximas ações. Abra a lista de pedidos." : "Nenhum pedido ativo."}</div>}
            </div>
          </div>

          <div className="space-y-5">
            <div className="card p-5">
              <h2 className="mb-4 font-semibold">Pontos de atenção</h2>
              <div className="space-y-3">
                <Attn icon={AlertTriangle} label="Pedidos travados"   value={d?.report?.blocked_orders ?? 0}     href="/pedidos"   color="text-red-600 bg-red-50" />
                <Attn icon={ShoppingCart}  label="Compras atrasadas"  value={d?.report?.late_purchases ?? 0}  href="/compras"  color="text-orange-600 bg-orange-50" />
                <Attn icon={ClipboardList} label="Em produção"        value={d?.em_producao ?? d?.in_production ?? 0}          href="/pedidos?grupo=producao" color="text-amber-600 bg-amber-50" />
                <Attn icon={CalendarClock} label="Follow-ups hoje"    value={d?.followups_hoje ?? d?.late_followups ?? 0}      href="/pipeline" color="text-violet-600 bg-violet-50" />
                <Attn icon={BadgeCheck}    label="Instalações hoje"   value={d?.instalacoes_hoje ?? 0}   href="/instalacoes" color="text-sky-600 bg-sky-50" />
              </div>
            </div>

            {d?.alerts?.length > 0 && (
              <div className="card overflow-hidden">
                <div className="flex items-center gap-2 border-b p-4">
                  <Bell className="h-4 w-4 text-red-600" />
                  <h2 className="text-sm font-semibold">Alertas ativos</h2>
                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{d.alertas_ativos ?? d.alerts.length}</span>
                </div>
                <div className="divide-y">
                  {d.alerts.map((a: Record<string,string>) => (
                    <div key={a.id} className={`flex items-start gap-3 p-3 ${a.severity === "high" || a.severity === "critical" ? "bg-red-50/40" : ""}`}>
                      <span className="mt-0.5 text-sm">{ALERTA_ICON[a.type] ?? "📋"}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold">{a.title}</p>
                        {a.description && <p className="text-xs text-ink/50">{a.description}</p>}
                      </div>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${ALERTA_COR[a.severity] ?? ALERTA_COR.medium}`}>{ALERTA_LABEL[a.severity] ?? "MÉDIO"}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </>}

      {/* ── ABA COMERCIAL ─────────────────────────────────────── */}
      {aba === "comercial" && <>
        <section className="mobile-kpis grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="Leads do mês"      value={String(d?.leads_mes ?? 0)}         sub={`Mês anterior: ${d?.leads_mes_ant ?? 0}`}        icon={Users}      color="text-violet-700 bg-violet-50" />
          <KpiCard label="Vendas fechadas"   value={String(d?.qtd_vendas_mes ?? 0)}    sub={money(d?.vendas_mes ?? 0)}                         icon={TrendingUp} color="text-emerald-700 bg-emerald-50" />
          <KpiCard label="Ticket médio"      value={money(d?.ticket_medio ?? 0)}       sub="Média das vendas do mês"                           icon={BarChart3}  color="text-blue-700 bg-blue-50" />
          <KpiCard label="Taxa de conversão" value={percentBr(d?.funil_vendas ?? 0, d?.funil_leads ?? 0)}      sub="Leads do mês com venda"                                    icon={ArrowUpRight} color="text-amber-700 bg-amber-50" />
        </section>
        <section className="mt-5 grid gap-5 xl:grid-cols-2">
          <div className="card overflow-hidden">
            <div className="border-b p-5"><h2 className="font-semibold">Top vendedores do mês</h2></div>
            <div className="divide-y">
              {(d?.top_vendedores as { nome:string; qtd_vendas:number; total_vendido:number }[] | null)?.length
                ? (d.top_vendedores as { nome:string; qtd_vendas:number; total_vendido:number }[]).map((v, i) => (
                  <div key={v.nome} className="flex items-center gap-4 p-4">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-strong/10 text-sm font-semibold text-forest">{i+1}</span>
                    <div className="flex-1"><p className="font-semibold">{v.nome}</p><p className="text-xs text-ink/45">{v.qtd_vendas} venda{v.qtd_vendas !== 1 ? "s" : ""}</p></div>
                    <p className="font-semibold text-emerald-700">{money(v.total_vendido)}</p>
                  </div>
                ))
                : <div className="p-10 text-center text-sm text-ink/45">Nenhuma venda neste mês.</div>}
            </div>
          </div>
          <div className="card p-5">
            <h2 className="mb-4 font-semibold">Funil comercial</h2>
            <div className="space-y-3">
              <FunnelRow label="Leads do mês"                value={d?.funil_leads ?? 0}      total={d?.funil_leads ?? 0} color="bg-violet-500" />
              <FunnelRow label="Com orçamento ou venda"      value={d?.funil_orcamentos ?? 0} total={d?.funil_leads ?? 0} color="bg-blue-500" />
              <FunnelRow label="Com venda fechada"           value={d?.funil_vendas ?? 0}     total={d?.funil_leads ?? 0} color="bg-emerald-500" />
            </div>
            <div className="mt-5 flex gap-3">
              <Link href="/pipeline" className="button-ghost flex-1 text-center text-sm">Ver pipeline</Link>
              <Link href="/orcamentos" className="button-ghost flex-1 text-center text-sm">Ver orçamentos</Link>
            </div>
          </div>
        </section>
      </>}

      {/* ── ABA PRODUÇÃO ──────────────────────────────────────── */}
      {aba === "producao" && <>
        <section className="mobile-kpis grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="Em produção"       value={String(d?.em_producao ?? 0)}         sub="Pedidos ativos"          icon={ClipboardList} color="text-amber-700 bg-amber-50" />
          <KpiCard label="Compras pendentes" value={String(d?.compras_pendentes ?? 0)}   sub="Aguardando recebimento"  icon={ShoppingCart}  color="text-orange-700 bg-orange-50" />
          <KpiCard label="Instalações hoje"  value={String(d?.instalacoes_hoje ?? 0)}    sub="Agendadas para hoje"     icon={CalendarClock} color="text-sky-700 bg-sky-50" />
          <KpiCard label="Pedidos travados"  value={String(d?.report?.blocked_orders ?? 0)}      sub="Bloqueados por materiais" icon={AlertTriangle}  color="text-red-700 bg-red-50" />
        </section>
        <section className="mt-5 grid gap-4 sm:grid-cols-3">
          <Link href="/producao" className="card flex flex-col items-center gap-3 p-6 text-center hover:shadow-md transition hover:-translate-y-px">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50"><ClipboardList className="h-6 w-6 text-amber-700" /></span>
            <div><p className="font-semibold">Fluxo de Produção</p><p className="text-xs text-ink/45">Gerenciar etapas</p></div>
          </Link>
          <Link href="/producao/materiais-do-pedido" className="card flex flex-col items-center gap-3 p-6 text-center hover:shadow-md transition hover:-translate-y-px">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50"><ShoppingCart className="h-6 w-6 text-orange-700" /></span>
            <div><p className="font-semibold">Materiais do pedido</p><p className="text-xs text-ink/45">Receber materiais</p></div>
          </Link>
          <Link href="/instalacoes" className="card flex flex-col items-center gap-3 p-6 text-center hover:shadow-md transition hover:-translate-y-px">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-50"><BadgeCheck className="h-6 w-6 text-sky-700" /></span>
            <div><p className="font-semibold">Instalações</p><p className="text-xs text-ink/45">Checklists e status</p></div>
          </Link>
        </section>
      </>}

      {/* ── ABA FINANCEIRO ────────────────────────────────────── */}
      {aba === "financeiro" && <>
        <section className="mobile-kpis grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="Recebido no mês"  value={money(d?.receitas_mes ?? 0)}    sub="Pagamentos do mês"    icon={TrendingUp}      color="text-emerald-700 bg-emerald-50" />
          <KpiCard label="Pago no mês"      value={money(d?.despesas_mes ?? 0)}    sub="Saídas do mês"        icon={CircleDollarSign} color="text-orange-700 bg-orange-50" />
          <KpiCard label="A receber"        value={money(d?.receitas_abertas ?? 0)} sub="Saldo em aberto"     icon={WalletCards}     color="text-blue-700 bg-blue-50" />
          <KpiCard label="A pagar"          value={money(d?.despesas_abertas ?? 0)} sub="Saldo em aberto"     icon={AlertCircle}     color="text-red-700 bg-red-50" />
        </section>
        <section className="mt-5 grid gap-4 sm:grid-cols-3">
          <Link href="/financeiro" className="card flex flex-col items-center gap-3 p-6 text-center hover:shadow-md transition hover:-translate-y-px">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50"><WalletCards className="h-6 w-6 text-emerald-700" /></span>
            <div><p className="font-semibold">Financeiro</p><p className="text-xs text-ink/45">Visão geral</p></div>
          </Link>
          <Link href="/financeiro/receber" className="card flex flex-col items-center gap-3 p-6 text-center hover:shadow-md transition hover:-translate-y-px">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50"><TrendingUp className="h-6 w-6 text-blue-700" /></span>
            <div><p className="font-semibold">A receber</p><p className="text-xs text-ink/45">Contas a receber</p></div>
          </Link>
          <Link href="/financeiro/pagar" className="card flex flex-col items-center gap-3 p-6 text-center hover:shadow-md transition hover:-translate-y-px">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50"><CircleDollarSign className="h-6 w-6 text-orange-700" /></span>
            <div><p className="font-semibold">A pagar</p><p className="text-xs text-ink/45">Contas a pagar</p></div>
          </Link>
        </section>
        {(d?.overdue_receivable > 0 || d?.overdue_payable > 0) && (
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {d.overdue_receivable > 0 && <div className="card border-red-200 bg-red-50 p-5"><p className="text-xs font-semibold text-red-600">Recebimentos vencidos</p><p className="mt-2 text-2xl font-semibold text-red-700">{money(d.overdue_receivable)}</p><Link href="/financeiro/receber" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-red-600">Ver detalhes <ArrowUpRight className="h-3 w-3" /></Link></div>}
            {d.overdue_payable > 0 && <div className="card border-orange-200 bg-orange-50 p-5"><p className="text-xs font-semibold text-orange-600">Pagamentos vencidos</p><p className="mt-2 text-2xl font-semibold text-orange-700">{money(d.overdue_payable)}</p><Link href="/financeiro/pagar" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-orange-600">Ver detalhes <ArrowUpRight className="h-3 w-3" /></Link></div>}
          </div>
        )}
      </>}
    </div>
  );
}

function Attn({ icon:Icon, label, value, href, color }: { icon:typeof AlertTriangle; label:string; value:number; href:string; color:string }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-xl border p-3 hover:bg-cream/50 transition">
      <span className={`rounded-lg p-2 ${color}`}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1 text-sm font-medium">{label}</span>
      <b>{value}</b>
    </Link>
  );
}

function KpiCard({ label, value, sub, icon:Icon, color }: { label:string; value:string; sub:string; icon:typeof TrendingUp; color:string }) {
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-ink/55">{label}</p>
        <span className={`rounded-xl p-2.5 ${color}`}><Icon className="h-5 w-5" /></span>
      </div>
      <p className="mt-4 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-ink/40">{sub}</p>
    </div>
  );
}

function FunnelRow({ label, value, total, color }: { label:string; value:number; total:number; color:string }) {
  const pct = Math.min(100, total > 0 ? Math.round((value / total) * 100) : 0);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="font-semibold">{value} <span className="font-normal text-ink/40">({percentBr(value, total)})</span></span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-cream/10">
        <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
