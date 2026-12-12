import { etapaGroupFilter } from "@/lib/order-etapa-groups";
import { OperationalPending } from "@/components/operational-pending";
import Link from "next/link";
import { WhatsappChannels } from "@/components/whatsapp-channels";
import { OperationalIndicators } from "@/components/operational-indicators";
import dynamic from "next/dynamic";
import { friendlyError } from "@/lib/friendly-error";
import { SaleDetail } from "@/components/sale-detail";
const TriageDraftEditor = dynamic(() => import("@/components/triage-draft-editor").then((m) => m.TriageDraftEditor));
import { DesignSystem } from "@/components/design-system";
const QuoteWorkspace = dynamic(() => import("@/components/quote-workspace").then((m) => m.QuoteWorkspace));
import { loadActiveGutterPrices, loadGutterQuoteRates } from "@/lib/load-gutter-prices";
import { selectOwnProfile } from "@/lib/own-profile";
import { loadSheetExtras } from "@/lib/visit-sheet-data";
import { pageNumber, searchFilter } from "@/lib/query";

// Coluna de ordenacao das listas genericas que nao tem created_at.
const LIST_ORDER: Record<string, [string, boolean]> = {
  v_operational_agenda: ["starts_at", true],
  v_order_materials: ["expected_at", true],
  v_order_overview: ["order_number", false],
  v_stock_balance: ["name", true],
  v_estoque: ["name", true],
  v_estoque_saldos: ["name", true],
  v_supplier_summary: ["name", true],
};
import { ModuleTable } from "@/components/module-table";
import { modules } from "@/lib/modules";
import { getAuthUser, getRequestClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";
import { FinancialEntryForm } from "@/components/financial-entry-form";
import { FinancialPage } from "@/components/financial-page";
import { ClientForm } from "@/components/client-form";
import { type GutterQuoteInitial } from "@/components/gutter-quote";
const GutterQuote = dynamic(() => import("@/components/gutter-quote").then((m) => m.GutterQuote));
import { DetailPage } from "@/components/detail-page";
import { MaterialStockPage, MissingCoilsNotice } from "@/components/stock-panels";
import { CompanySettings } from "@/components/company-settings";
import { QuoteDocument } from "@/components/quote-document";
import { scheduleQuotePdfPrewarm } from "@/lib/quote-pdf-cache";
import { type VisitSheetData } from "@/components/visit-sheet";
const VisitSheet = dynamic(() => import("@/components/visit-sheet").then((m) => m.VisitSheet));
import { AutomationSettings } from "@/components/automation-settings";
import { AutomationsHub } from "@/components/automations-hub";
const WorkflowBuilder = dynamic(() => import("@/components/workflow-builder").then((m) => m.WorkflowBuilder));
import { GlobalSearch } from "@/components/global-search";
import { PipelinePage } from "@/components/pipeline-page";
import { ReportsPage } from "@/components/reports-page";
import { OrderMaterialsPage } from "@/components/order-materials-page";
import { ContractPage, ContractTemplatePage } from "@/components/contract-page";
import { InstallationChecklistPage } from "@/components/installation-checklist-page";
import { InstallationBoard } from "@/components/installation-board";
import { GutterPricesPage } from "@/components/gutter-prices-page";
import { PricingCenter } from "@/components/pricing-center";
import type { GutterPrice, QuoteClient } from "@/lib/gutters";
const ManualSaleForm = dynamic(() => import("@/components/manual-sale-form").then((m) => m.ManualSaleForm));
const ManualPurchaseForm = dynamic(() => import("@/components/manual-purchase-form").then((m) => m.ManualPurchaseForm));
import { LeadSourcesPage } from "@/components/lead-sources-page";
import { SuppliersPage } from "@/components/suppliers-page";
import { EmployeesPage } from "@/components/employees-page";
import { RolesPage } from "@/components/roles-page";
const AiTriagePage = dynamic(() => import("@/components/ai-triage-page").then((m) => m.AiTriagePage));
import { normalizeTriageSession } from "@/lib/triage";
const AiCentral = dynamic(() => import("@/components/ai-central").then((m) => m.AiCentral));
const AtendimentoPage = dynamic(() => import("@/components/atendimento-page").then((m) => m.AtendimentoPage));
import { loadInbox } from "@/app/(crm)/atendimento-actions";
import { loadCentralData } from "@/lib/ai/central-data";
import { loadLiaV2Data } from "@/lib/ai/lia-v2-data";
import type { PromptVersionRow } from "@/app/(crm)/lia-prompt-actions";
import { ProductionFlowPage } from "@/components/production-flow-page";
import { WorkPlanningPage } from "@/components/work-planning-page";
import { AuditLogPage, type HistoryFilters } from "@/components/audit-log-page";
import { PendingCenter } from "@/components/pending-center";
const WindowQuote = dynamic(() => import("@/components/window-quote").then((m) => m.WindowQuote));
import { encryptSecret, maskSecret } from "@/lib/encrypt";
const AgendaPage = dynamic(() => import("@/components/agenda-page").then((m) => m.AgendaPage));
import { getAgendaEvents, getPendingServices } from "@/app/(crm)/agenda-actions";
import { type LogoConfig } from "@/components/company-identity";
const CompanyIdentityEditor = dynamic(() => import("@/components/company-identity").then((m) => m.CompanyIdentityEditor));
import { type DocumentTemplate } from "@/components/templates-page";
import { draftOwner } from "@/lib/quote-draft-server";
import { MeasurementBoard } from "@/components/measurement-board";
import { ArrivalsPage } from "@/components/arrivals-board";
import { WorksBoard, WorksStrip } from "@/components/works-board";
import { MeasurementFile } from "@/components/measurement-file";
import { MeasurementSheet } from "@/components/measurement-sheet";
import type { MeasureRow } from "@/lib/measurements";
import QRCode from "qrcode";
import { loadSystemTexts, quoteDefaults, SYSTEM_TEXT_DEFAULTS } from "@/lib/system-texts";
import { SystemTextsPage } from "@/components/system-texts-page";
import { TestDataPage } from "@/components/test-data-page";
const TemplatesPage = dynamic(() => import("@/components/templates-page").then((m) => m.TemplatesPage));

export default async function CatchAll({ params, searchParams }: { params: Promise<{ path?: string[] }>; searchParams: Promise<{ q?: string; erro?: string; criado?: string }> }) {
  const path = (await params).path ?? [];
  if (!path.length) { const { redirect } = await import("next/navigation"); redirect("/dashboard"); }
  const search = await searchParams;
  if(path[0]==='equipes')return <WorkPlanningPage date={(search as {dia?:string}).dia} error={search.erro} saved={(search as {salvo?:string}).salvo==='1'}/>;
  // Erro tecnico do banco vira mensagem em portugues claro em todas as telas.
  if (search.erro) search.erro = friendlyError(search.erro);
  if (path[0] === "design-system") return <DesignSystem />;
  const quoteStatus = (search as {status?:string}).status;
  if (path[0] === "dashboard") { const { redirect } = await import("next/navigation"); redirect("/dashboard"); }
  if (path[0] === "tabela-calhas") {
    const s = search as { aba?: string; espessura?: string; salvo?: string; q?: string };
    return <PricingCenter tab={s.aba as never} thickness={s.espessura} q={s.q} error={search.erro} saved={s.salvo === "1"} backHref="/dashboard" selfHref="/tabela-calhas" />;
  }
  if (path[0] === "configuracoes" && path[1] === "testes") { return <TestDataPage ok={(search as { ok?: string }).ok} error={search.erro} />; }
  if (path[0] === "configuracoes" && path[1] === "textos") { const s = search as { salvo?: string; grupo?: string }; return <SystemTextsPage saved={s.salvo} open={s.grupo} error={search.erro} />; }
  if (path[0] === "configuracoes" && path[1] === "origens-lead") return <LeadSourcesPage error={search.erro} saved={(search as { salvo?: string }).salvo === "1"} />;
  if (path[0] === "configuracoes" && path[1] === "identidade") {
    let company: LogoConfig = {};
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const { data: p } = await selectOwnProfile(db, "company_id");
      if (p?.company_id) {
        const { data } = await db.from("companies").select("trade_name,name,tax_id,phone,whatsapp,email,website,address,neighborhood,city,state,logo_url,primary_color,logo_width,logo_max_height,logo_align,logo_margin_top,logo_margin_bottom,quote_footer").eq("id", p.company_id).single();
        company = (data as LogoConfig) ?? {};
      }
    }
    return <CompanyIdentityEditor company={company} />;
  }
  if (path[0] === "configuracoes" && path[1] === "templates") {
    let templates: DocumentTemplate[] = [];
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const { data: p } = await selectOwnProfile(db, "company_id");
      if (p?.company_id) {
        const { data } = await db.from("document_templates").select("id,name,type,status,is_default,config,updated_at").eq("company_id", p.company_id).order("type").order("updated_at", { ascending: false });
        templates = (data as DocumentTemplate[]) ?? [];
      }
    }
    return <TemplatesPage templates={templates} />;
  }
  if (path[0] === "configuracoes" && path[1] === "tabela-calhas") {
    const s = search as { aba?: string; espessura?: string; salvo?: string; q?: string };
    return <PricingCenter tab={s.aba as never} thickness={s.espessura} q={s.q} error={search.erro} saved={s.salvo === "1"} backHref="/configuracoes" selfHref="/configuracoes/tabela-calhas" />;
  }
  if ((path[0] === "configuracoes" && path[1] === "fornecedores") || (path[0] === "fornecedores" && !path[1])) { const isCfg = path[0] === "configuracoes"; return <SuppliersPage error={search.erro} saved={(search as { salvo?: string }).salvo === "1"} backHref={isCfg ? "/configuracoes" : "/dashboard"} selfHref={isCfg ? "/configuracoes/fornecedores" : "/fornecedores"} />; }
  if ((path[0] === "configuracoes" && path[1] === "funcionarios") || path[0] === "funcionarios") return <EmployeesPage error={search.erro} saved={(search as { salvo?: string }).salvo === "1"} passwordFor={(search as { senha?: string }).senha} />;
  if ((path[0] === "configuracoes" && path[1] === "usuarios") || path[0] === "usuarios") return <EmployeesPage error={search.erro} saved={(search as { salvo?: string }).salvo === "1"} passwordFor={(search as { senha?: string }).senha} />;
  if (path[0] === "configuracoes" && path[1] === "cargos") return <RolesPage error={search.erro} saved={(search as { salvo?: string }).salvo === "1"} />;
  if (path[0] === "configuracoes") return <CompanySettings error={search.erro} saved={(search as { salvo?: string }).salvo === "1"} />;
  if (path[0] === "atendimento" && path[1] === "canais") return <WhatsappChannels />;
  if (path[0] === "atendimento") {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return <AtendimentoPage initial={[]} />;
    const inbox = await loadInbox();
    const open = (search as { c?: string }).c;
    return <AtendimentoPage initial={inbox.items} initialTotal={inbox.total} initialError={inbox.error} initialOpen={open && /^[0-9a-f-]{36}$/i.test(open) ? open : undefined} initialNumero={(search as { numero?: string }).numero} />;
  }
  if (path[0] === "central-ia") {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return <AiCentral data={null} />;
    const db = await getRequestClient();
    const user = await getAuthUser();
    const { data: profile } = user ? await db.from("profiles").select("company_id").eq("id", user.id).single() : { data: null };
    if (!profile?.company_id) return <AiCentral data={null} error="Empresa não encontrada" />;
    const [data, v2, promptRes] = await Promise.all([
      loadCentralData(db, profile.company_id).catch(() => null),
      loadLiaV2Data(db, profile.company_id).catch(() => null),
      db.from("lia_prompt_versions").select("id,content,version,status,change_note,published_at,created_at").eq("company_id", profile.company_id).order("version", { ascending: false }).limit(20),
    ]);
    const promptVersions = ((promptRes as { data?: unknown[] }).data ?? []) as PromptVersionRow[];
    return <AiCentral data={data} error={search.erro} v2={v2} promptVersions={promptVersions} />;
  }
  if (path[0] === "agente-ia") {
    const tab = (search as { aba?: string }).aba ?? "triagens";
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const user = await getAuthUser();
      const { data: profile } = user ? await db.from("profiles").select("company_id").eq("id", user.id).single() : { data: null };
      const companyId = profile?.company_id;
      const [configRes, sessionsRes] = await Promise.all([
        companyId ? db.from("ai_agent_config").select("*").eq("company_id", companyId).single() : Promise.resolve({ data: null }),
        companyId ? db.from("triage_sessions").select("id,phone,nome,status,produto,tipo_servico,score,prioridade,probabilidade,prazo,necessita_visita,possui_projeto,possui_fotos,eh_manutencao,resumo_executivo,created_at,completed_at,messages").eq("company_id", companyId).order("created_at", { ascending: false }).limit(50) : Promise.resolve({ data: [] }),
      ]);
      // Chaves gravadas sem criptografia (versoes antigas) sao criptografadas
      // na primeira vez que um gestor abre a pagina.
      if (configRes.data && companyId) {
        const plain = Object.fromEntries((["groq_api_key", "openai_api_key", "anthropic_api_key", "gemini_api_key", "evolution_api_key", "whatsapp_token"] as const)
          .filter((k) => typeof configRes.data[k] === "string" && configRes.data[k] && !configRes.data[k].startsWith("enc:"))
          .map((k) => [k, encryptSecret(configRes.data[k])]));
        if (Object.keys(plain).length) await db.from("ai_agent_config").update(plain).eq("company_id", companyId);
      }
      const errorOf = (r: object) => ("error" in r ? (r.error as { code?: string; message: string } | null) : null);
      const loadError = [errorOf(configRes)?.code === "PGRST116" ? null : errorOf(configRes), errorOf(sessionsRes)]
        .filter(Boolean).map((e) => (e as { message: string }).message).join(" · ");
      const safeConfig = configRes.data ? {
        ...configRes.data,
        groq_api_key: maskSecret(configRes.data.groq_api_key ?? ""),
        openai_api_key: maskSecret(configRes.data.openai_api_key ?? ""),
        gemini_api_key: maskSecret(configRes.data.gemini_api_key ?? ""),
        anthropic_api_key: maskSecret(configRes.data.anthropic_api_key ?? ""),
        evolution_api_key: maskSecret(configRes.data.evolution_api_key ?? ""),
        whatsapp_token: maskSecret(configRes.data.whatsapp_token ?? ""),
      } : null;
      return <AiTriagePage config={safeConfig as React.ComponentProps<typeof AiTriagePage>["config"]} sessions={(sessionsRes.data ?? []).map(normalizeTriageSession) as React.ComponentProps<typeof AiTriagePage>["sessions"]} tab={tab} saved={(search as { salvo?: string }).salvo === "1"} error={search.erro ?? (loadError ? `Falha ao consultar os dados: ${loadError}` : undefined)} ollamaReady={Boolean(process.env.OLLAMA_API_KEY)} />;
    }
    return <AiTriagePage config={null} sessions={[]} tab={tab} />;
  }
  if (path[0] === "automacoes" && path[1] === "novo") {
    let templates: { id: string; name: string; channel: string }[] = [];
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const { data } = await db.from("message_templates").select("id,name,channel").eq("active", true).order("name");
      templates = data ?? [];
    }
    return <WorkflowBuilder templates={templates} />;
  }
  if (path[0] === "automacoes" && path[1] && path[2] === "editar") {
    let wf = null; let templates: { id: string; name: string; channel: string }[] = [];
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const [wfRes, tplRes] = await Promise.all([
        db.from("workflows").select("id,name,description,status,trigger_type,trigger_config,conditions,steps").eq("id", path[1]).single(),
        db.from("message_templates").select("id,name,channel").eq("active", true).order("name"),
      ]);
      wf = wfRes.data; templates = tplRes.data ?? [];
    }
    if (!wf) return notFound();
    return <WorkflowBuilder workflow={wf as React.ComponentProps<typeof WorkflowBuilder>["workflow"]} templates={templates} />;
  }
  if (path[0] === "automacoes") {
    const tab = (search as { aba?: string }).aba ?? "fluxos";
    return <AutomationsHub tab={tab} saved={(search as { salvo?: string }).salvo === "1"} error={search.erro}/>;
  }
  if (path[0] === "auditoria") { const h = search as HistoryFilters; return <AuditLogPage tabela={h.tabela} usuario={h.usuario} acao={h.acao} de={h.de} ate={h.ate} busca={h.busca} pagina={h.pagina} />; }
  if (path[0] === "pendencias") return <PendingCenter category={(search as { categoria?: string }).categoria} urgentOnly={(search as { urgentes?: string }).urgentes === "1"} />;
  if (path[0] === "agenda") {
    try { const [events, services] = await Promise.all([getAgendaEvents(), getPendingServices()]); return <div className="agenda-stack"><div className="agenda-after mb-4"><OperationalIndicators /></div><div className="agenda-after"><OperationalPending /></div><WorksStrip /><AgendaPage initialEvents={events} initialPending={services} /></div>; }
    catch { return <AgendaPage initialEvents={[]} initialError="Não foi possível carregar a agenda. Verifique a conexão e as migrações." />; }
  }
  if (path[0] === "obras" && !path[1]) { const s = search as { q?: string; situacao?: string; erro?: string }; return <>{s.erro && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{s.erro}</p>}<WorksBoard search={s.q} situation={s.situacao} /></>; }
  if (path[0] === "pedidos" && path[1] && path[2] === "contrato" && !path[3]) { const s = search as { ok?: string; erro?: string }; return <ContractPage orderId={path[1]} ok={s.ok} error={s.erro} />; }
  if (path[0] === "contratos" && path[1] === "modelo" && !path[2]) { const s = search as { ok?: string; erro?: string }; return <ContractTemplatePage ok={s.ok} error={s.erro} />; }
  if (path[0] === "busca") return <GlobalSearch query={search.q} />;
  if (path[0] === "pipeline") return <PipelinePage error={search.erro} created={(search as { criado?: string }).criado === "1"} filters={search as never} />;
  if (path[0] === "relatorios") return <ReportsPage start={(search as { inicio?: string }).inicio} end={(search as { fim?: string }).fim} />;
  if (path[0] === "producao" && path[1] === "chegadas" && !path[2]) { const s = search as { q?: string; ok?: string; erro?: string }; return <ArrivalsPage search={s.q} ok={s.ok} error={s.erro} />; }
  if (path[0] === "producao" && path[1] === "materiais-do-pedido") return <OrderMaterialsPage error={search.erro} received={(search as { recebido?: string }).recebido === "1"} />;
  if (path[0] === "producao" && path[1] && path[1] !== "materiais-do-pedido") return <ProductionFlowPage id={path[1]} error={search.erro} aviso={(search as { aviso?: string }).aviso} />;
  if (path[0] === "producao") { const p = search as { tipo?: string; aviso?: string; funcionario?: string; de?: string; ate?: string; atrasados?: string }; return <ProductionFlowPage filter={p.tipo} error={search.erro} search={search.q} aviso={p.aviso} person={p.funcionario} from={p.de} to={p.ate} late={p.atrasados === "1"} />; }
  if (path[0] === "instalacoes" && path[1]) return <InstallationChecklistPage id={path[1]} error={search.erro} saved={(search as { salvo?: string }).salvo === "1"}  aviso={(search as { aviso?: string }).aviso} />;
  if (path[0] === "instalacoes") return <InstallationBoard done={(search as { situacao?: string }).situacao === "encerradas"} week={(search as { semana?: string }).semana === "1"} />;
  if (path[0] === "clientes" && path[1] === "novo") {let sources:{id:string;name:string}[]=[];if(process.env.NEXT_PUBLIC_SUPABASE_URL){const db=await getRequestClient();const result=await db.from("lead_sources").select("id,name").eq("active",true).order("sort_order");sources=result.data??[];}return <ClientForm error={search.erro} sources={sources}/>;}
  if (path[0] === "clientes" && path[1] && path[2] === "editar") {if(!process.env.NEXT_PUBLIC_SUPABASE_URL)return notFound();const db=await getRequestClient();const [clientResult,sourceResult]=await Promise.all([db.from("clients").select("id,name,tax_id,phone,email,address,neighborhood,postal_code,city,state,notes,lead_source_id,auto_messages_optout").eq("id",path[1]).single(),db.from("lead_sources").select("id,name").eq("active",true).order("sort_order")]);if(!clientResult.data)return notFound();return <ClientForm error={search.erro} sources={sourceResult.data??[]} client={clientResult.data}/>;}
  if (path[0] === "vendas" && path[1] === "nova") {
    let clients:{id:string;name:string}[]=[];let saleTypes:{id:string;name:string}[]=[];
    if(process.env.NEXT_PUBLIC_SUPABASE_URL){const db=await getRequestClient();const [clientResult,typeResult]=await Promise.all([db.from("clients").select("id,name").eq("status","ativo").order("name").order("id").limit(30),db.from("sale_types").select("id,name").eq("active",true).order("name")]);clients=clientResult.data??[];saleTypes=typeResult.data??[];}
    return <ManualSaleForm clients={clients} saleTypes={saleTypes} error={search.erro}/>;
  }
  if (path[0] === "compras" && path[1] === "nova") {
    let suppliers:{id:string;name:string;credit?:number}[]=[];let orders:{id:string;label:string}[]=[];
    if(process.env.NEXT_PUBLIC_SUPABASE_URL){const db=await getRequestClient();const [supplierResult,creditResult,orderResult]=await Promise.all([db.from("suppliers").select("id,name").eq("status","ativo").order("name"),db.from("v_supplier_credit_balance").select("supplier_id,balance").gt("balance",0),db.from("orders").select("id,order_number,client:clients(name)").not("operational_status","in","(finalizado,cancelado)").order("created_at",{ascending:false}).limit(300)]);orders=((orderResult.data??[]) as unknown as {id:string;order_number:string;client:{name:string}|null}[]).map(o=>({id:o.id,label:`${o.order_number}${o.client?.name?` · ${o.client.name}`:""}`}));const credit=new Map(((creditResult.data??[]) as {supplier_id:string;balance:number}[]).map(c=>[c.supplier_id,Number(c.balance)]));suppliers=(supplierResult.data??[]).map(s=>({...s,credit:credit.get(s.id)??0}));}
    return <ManualPurchaseForm suppliers={suppliers} orders={orders} error={search.erro}/>;
  }
  if (path[0] === "clientes" && path[1] && path[2] === "ficha-visita") {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return notFound();
    const db = await getRequestClient();
    const [clientRes, companyRes] = await Promise.all([
      db.from("clients").select("company_id,name,phone,whatsapp,neighborhood,city,state,address").eq("id", path[1]).single(),
      selectOwnProfile(db, "company_id,company:companies(trade_name,name,tax_id,phone,whatsapp,email,website,address,neighborhood,city,state,logo_url,primary_color)"),
    ]);
    if (!clientRes.data) return notFound();
    const sheet = search as { venda?: string; orcamento?: string };
    // Ficha de visita emitida: o cliente entra no pipeline (sem duplicar). Conferência de venda não é nova oportunidade.
    if (!sheet.venda) {
      const { error: pipelineError } = await db.rpc("ensure_client_opportunity", { p_client_id: path[1] });
      if (pipelineError) console.error("Pipeline automático (ficha de visita):", pipelineError.message);
    }
    const extras = await loadSheetExtras(db, { clientId: path[1], companyId: String(clientRes.data.company_id), saleId: sheet.venda, quoteId: sheet.orcamento, siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "https://crm.bielenki.com.br" });
    const company = (companyRes.data?.company ?? {}) as VisitSheetData["company"];
    return <VisitSheet key={`${extras.saleId}:${extras.quoteId}`} clientId={path[1]} client={clientRes.data} company={company} extras={extras} backHref={extras.saleId ? `/vendas/${extras.saleId}` : `/clientes/${path[1]}`} />;
  }
  if (path[0] === "medicoes" && path[1] === "ficha-em-branco") {
    let company: VisitSheetData["company"] = {};
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const res = await selectOwnProfile(db, "company:companies(trade_name,name,tax_id,phone,whatsapp,email,website,address,neighborhood,city,state,logo_url,primary_color)");
      company = (res.data?.company ?? {}) as VisitSheetData["company"];
    }
    return <VisitSheet company={company} backHref="/medicoes" />;
  }
  if (path[0] === "medicoes" && !path[1]) {
    const closed = (search as { situacao?: string }).situacao === "encerradas";
    let rows: MeasureRow[] = []; let error: string | undefined;
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const base = db.from("v_measurements_board").select("*");
      const result = await (closed ? base.eq("stage", "encerrada").order("created_at", { ascending: false }).limit(200) : base.neq("stage", "encerrada").order("created_at").limit(500));
      rows = (result.data ?? []) as unknown as MeasureRow[]; error = result.error?.message;
    }
    return <MeasurementBoard rows={rows} closed={closed} error={error} />;
  }
  if (path[0] === "medicoes" && path[1] && path[1] !== "novo" && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    if (path[2] === "ficha") {
      const db = await getRequestClient();
      const [measure, companyRes] = await Promise.all([db.from("v_measurements_board").select("*").eq("id", path[1]).maybeSingle(), selectOwnProfile(db, "company:companies(trade_name,name)")]);
      if (!measure.data) return notFound();
      const company = (companyRes.data?.company ?? {}) as { trade_name?: string; name?: string };
      // QR sem login (pede só o nome): link secreto desta medição.
      const link = await db.rpc("sheet_qr_measure_link", { p_measurement_id: path[1] });
      const qr = link.data ? await QRCode.toDataURL(`${(process.env.NEXT_PUBLIC_SITE_URL || "https://crm.bielenki.com.br").replace(/\/$/, "")}/q/f/${link.data}`, { margin: 1, width: 240 }) : null;
      return <MeasurementSheet row={measure.data as unknown as MeasureRow} qr={qr} company={company.trade_name || company.name || "Marquinhos Calhas e Esquadrias"} />;
    }
    return <MeasurementFile id={path[1]} error={search.erro} ok={(search as { ok?: string }).ok} />;
  }
  if (path[0] === "orcamentos" && path[1] === "calhas") {
    let prices:GutterPrice[]=[];let clients:QuoteClient[]=[];let rates:Awaited<ReturnType<typeof loadGutterQuoteRates>>={matrix:[],paints:[]};let texts=SYSTEM_TEXT_DEFAULTS;
    if(process.env.NEXT_PUBLIC_SUPABASE_URL){const db=await getRequestClient();const [priceResult,rateResult,clientResult,textResult]=await Promise.all([loadActiveGutterPrices(db),loadGutterQuoteRates(db),db.from("clients").select("id,name").eq("status","ativo").order("name").order("id").limit(30),loadSystemTexts(db)]);prices=priceResult;rates=rateResult;clients=(clientResult.data as QuoteClient[])??[];texts=textResult;}
    return <GutterQuote prices={prices} rates={rates} clients={clients} error={search.erro} userId={await draftOwner()} defaults={quoteDefaults(texts,"calhas")}/>;
  }
  if(path[0]==="orcamentos"&&path[1]==="esquadrias"){let clients:{id:string;name:string}[]=[];let texts=SYSTEM_TEXT_DEFAULTS;if(process.env.NEXT_PUBLIC_SUPABASE_URL){const db=await getRequestClient();const [result,textResult]=await Promise.all([db.from("clients").select("id,name").eq("status","ativo").order("name").order("id").limit(30),loadSystemTexts(db)]);clients=result.data??[];texts=textResult;}return <WindowQuote clients={clients} error={search.erro} userId={await draftOwner()} defaults={quoteDefaults(texts,"esquadrias")}/>;}
  if(path[0]==="orcamentos"&&path[1]&&path[2]==="editar"){
    const triageDb=await getRequestClient();
    const {data:triageQuote}=await triageDb.from("quotes").select("id,quote_number,status,triage_session_id,notes,updated_at,client:clients(name)").eq("id",path[1]).maybeSingle();
    if(triageQuote?.triage_session_id && triageQuote.status==="rascunho"){
      const {data:triageSource}=await triageDb.from("triage_sessions").select("resumo_executivo,dados_coletados").eq("id",triageQuote.triage_session_id).maybeSingle();
      const {data:items}=await triageDb.from("quote_items").select("id,product,description,quantity,unit_price").eq("quote_id",triageQuote.id);
      const client=Array.isArray(triageQuote.client)?triageQuote.client[0]:triageQuote.client;
      return <TriageDraftEditor quoteId={triageQuote.id} number={triageQuote.quote_number} clientName={client?.name??"Cliente"} notes={[triageSource?.resumo_executivo,JSON.stringify(triageSource?.dados_coletados??{},null,2)].filter(Boolean).join("\n")} initial={items??[]} userId={await draftOwner()} updatedAt={triageQuote.updated_at}/>;
    }
    const db=await getRequestClient();const [quoteResult,gutterResult,priceResult,rateResult,clientResult,specialResult]=await Promise.all([db.from("quotes").select("*").eq("id",path[1]).single(),db.from("gutter_quotes").select("items:gutter_quote_items(product,thickness,cut,color,category,quantity,meters,unit_price)").eq("quote_id",path[1]).single(),loadActiveGutterPrices(db),loadGutterQuoteRates(db),db.from("clients").select("id,name").eq("status","ativo").order("name").order("id").limit(30),db.from("quote_items").select("product,description,unit,quantity,unit_price,item_type").eq("quote_id",path[1]).neq("item_type","calha").neq("item_type","esquadria")]);
    if(!quoteResult.data||!gutterResult.data||quoteResult.data.status==="aprovado")return notFound();
    const initial={...quoteResult.data,notes:quoteResult.data.notes??"",valid_until:quoteResult.data.valid_until??"",installation_deadline:quoteResult.data.installation_deadline??"",hide_unit_prices:quoteResult.data.hide_unit_prices??false,hide_travel_price:quoteResult.data.hide_travel_price??true,items:(gutterResult.data as unknown as {items:GutterQuoteInitial["items"]}).items,special_items:(specialResult.data??[]) as GutterQuoteInitial["special_items"]} as GutterQuoteInitial;
    return <GutterQuote prices={priceResult} rates={rateResult} clients={(clientResult.data as QuoteClient[])??[]} initial={initial} error={search.erro} userId={await draftOwner()} defaults={quoteDefaults(await loadSystemTexts(db),"calhas")}/>;
  }
  if (path[0] === "orcamentos" && path[1] && path[1] !== "novo") {
    await scheduleQuotePdfPrewarm(path[1]);
    return <QuoteDocument id={path[1]} error={search.erro} />;
  }
  if (path[0] === "financeiro") {
    const filter = path[1] === "receber" || path[1] === "pagar" ? path[1] : undefined;
    if (filter && path[2] === "novo") return <FinancialEntryForm type={filter} error={search.erro} />;
    const financialPage=pageNumber((search as {pagina?:string}).pagina);
    return <FinancialPage filter={filter} error={search.erro} created={search.criado === "1"} received={(search as {recebido?:string}).recebido === "1"} notice={(search as {ok?:string}).ok} page={financialPage} filters={search as never}/>;
  }
  if (path[0] === "vendas" && path[1]) return <SaleDetail id={path[1]} error={search.erro} received={(search as {recebido?:string}).recebido === "1"} notice={(search as {ok?:string}).ok} />;
  const key = path[0] === "producao" && path[1] === "materiais-do-pedido" ? "materiais" : path[0];
  const config = modules[key];
  if (!config) return <ComingSoon name={path[0] ?? "Página"} />;
  const isMaterialsList = path[0] === "producao" && path[1] === "materiais-do-pedido";
  if (path[0] === "estoque" && path[1] && /^[0-9a-f-]{36}$/i.test(path[1])) return <MaterialStockPage id={path[1]} error={search.erro} notice={(search as { ok?: string }).ok} />;
    if (path[1] && path[1] !== "novo" && !isMaterialsList) return <DetailPage config={config} id={path[1]} subpage={path[2]} error={search.erro} notice={(search as { ok?: string }).ok} base={path[0]} />;
  const PAGE_SIZE = 50;
  const page = pageNumber((search as { pagina?: string }).pagina);
  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE; // fetch one extra to detect hasMore
  let rows: Record<string, unknown>[] = []; let error: string | undefined; let hasMore = false;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const db = await getRequestClient();
    // Ordem estavel para a paginacao: mais recentes primeiro; "id" so desempata
    // (ordenar so por id, que e UUID, embaralhava as listas).
    const [orderColumn, ascending] = LIST_ORDER[config.table] ?? ["created_at", false];
    let request = db.from(config.table).select(config.select).order(orderColumn, { ascending }).order("id").range(from, to);
    if (path[0] === "orcamentos" && quoteStatus && ["rascunho","enviado","aprovado","recusado","cancelado"].includes(quoteStatus)) request = request.eq("status", quoteStatus);
    // "Pendentes" = a mesma definição do contador do painel (nem aprovado, nem recusado, cancelado ou perdido).
    else if (path[0] === "orcamentos" && quoteStatus === "pendentes") request = request.not("status", "in", "(aprovado,recusado,cancelado,perdido)");
    // Estoque abaixo do mínimo = mesma definição do painel "Decisões do dia" (comprar > 0).
    if (path[0] === "estoque" && (search as { abaixo?: string }).abaixo === "1") request = request.gt("comprar", 0);
    // Filtros de orcamentos/vendas: periodo, vendedor e servico.
    const f = search as { de?: string; ate?: string; vendedor?: string; servico?: string };
    const isDay = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const isId = (v?: string) => !!v && /^[0-9a-f-]{36}$/i.test(v);
    if (path[0] === "orcamentos" || path[0] === "vendas") {
      if (isDay(f.de)) request = request.gte("created_at", `${f.de}T00:00:00-03:00`);
      if (isDay(f.ate)) request = request.lte("created_at", `${f.ate}T23:59:59-03:00`);
      if (isId(f.vendedor)) request = request.eq("seller_id", f.vendedor!);
      if (isId(f.servico)) request = request.eq("sale_type_id", f.servico!);
    }
    // Pedidos: o que está pronto (finalizado/cancelado) fica em aba própria, fora do meio dos novos.
    const ordersDone = path[0] === "pedidos" && (search as { situacao?: string }).situacao === "finalizados";
    if (path[0] === "pedidos") request = ordersDone ? request.in("operational_status", ["finalizado", "cancelado"]) : request.not("operational_status", "in", "(finalizado,cancelado)");
    // Dashboard → lista: ?grupo=producao (ou "producao,corte") mostra os pedidos das mesmas etapas que o cartão contou.
    const etapaGrupo = path[0] === "pedidos" && !ordersDone ? etapaGroupFilter(String((search as { grupo?: string }).grupo ?? "")) : null;
    if (etapaGrupo) request = request.or(etapaGrupo);
    if (search.q && config.search.length) {
      let clause = searchFilter(config.search, search.q);
      // Orcamentos e vendas tambem pelo nome do cliente.
      if ((path[0] === "orcamentos" || path[0] === "vendas") && search.q.trim().length >= 2) {
        const { data: found } = await db.from("clients").select("id").or(searchFilter(["name"], search.q.trim())).limit(200);
        if (found?.length) clause += `,client_id.in.(${found.map((c: { id: string }) => c.id).join(",")})`;
      }
      request = request.or(clause);
    }
    const result = await request;
    const all = (result.data as unknown as Record<string, unknown>[]) ?? [];
    hasMore = all.length > PAGE_SIZE;
    rows = hasMore ? all.slice(0, PAGE_SIZE) : all;
    error = result.error?.message;
  }
  if (path[0] === "orcamentos") {
    let sellers: { id: string; name: string }[] = []; let saleTypes: { id: string; name: string }[] = [];
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const db = await getRequestClient();
      const [p, t] = await Promise.all([db.from("profiles").select("id,full_name").eq("status", "ativo").order("full_name"), db.from("sale_types").select("id,name").eq("active", true).order("name")]);
      sellers = ((p.data ?? []) as { id: string; full_name: string }[]).map((x) => ({ id: x.id, name: x.full_name }));
      saleTypes = (t.data ?? []) as { id: string; name: string }[];
    }
    // Total real por status (CRM-015): a soma dos status fecha com o total geral.
    let counts: Record<string, number> | undefined;
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const cdb = await getRequestClient();
      const keys = ["rascunho", "enviado", "aprovado", "recusado", "cancelado"] as const;
      const [all, ...each] = await Promise.all([cdb.from("quotes").select("id", { count: "exact", head: true }), ...keys.map((k) => cdb.from("quotes").select("id", { count: "exact", head: true }).eq("status", k))]);
      if (!all.error) counts = { todos: all.count ?? 0, ...Object.fromEntries(keys.map((k, i) => [k, each[i].count ?? 0])) };
    }
    return <QuoteWorkspace counts={counts} rows={rows} error={error} query={search.q} page={page} hasMore={hasMore} status={quoteStatus} filters={search as never} sellers={sellers} saleTypes={saleTypes} userId={await draftOwner()} />;
  }
  const ordersTabs = path[0] === "pedidos" ? (() => {
    const done = (search as { situacao?: string }).situacao === "finalizados";
    return <nav aria-label="Situação dos pedidos" className="mb-3 flex gap-2"><Link href="/pedidos" className={done ? "button-ghost" : "button"}>Em andamento</Link><Link href="/pedidos?situacao=finalizados" className={done ? "button" : "button-ghost"}>Finalizados e cancelados</Link></nav>;
  })() : undefined;
  const stockNotice = path[0] === "estoque" && process.env.NEXT_PUBLIC_SUPABASE_URL ? await MissingCoilsNotice().catch(() => null) : undefined;
  return <ModuleTable config={config} rows={rows} base={path[0]} query={search.q} error={error} page={page} hasMore={hasMore} tabs={ordersTabs ?? stockNotice} extraQuery={path[0] === "pedidos" && (search as { situacao?: string }).situacao === "finalizados" ? "&situacao=finalizados" : ""} />;
}

function ComingSoon({ name }: { name: string }) { return <div className="card mx-auto max-w-3xl p-10"><p className="text-xs font-semibold text-forest">Marquinhos Calhas e Esquadrias</p><h1 className="mt-2 text-3xl font-semibold ">{name.replaceAll("-", " ")}</h1><p className="mt-3 text-ink/55">Este módulo usa a estrutura central de permissões, atividades e auditoria do sistema. Configure o Supabase para começar a operá-lo.</p></div> }
