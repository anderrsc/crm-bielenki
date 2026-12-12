import { Suspense } from "react";
import { ClientHistory } from "./client-history";
import { statusLabel } from "@/lib/status-label";
import Link from "next/link";
import { Check, Circle, Clock3, ClipboardPenLine } from "lucide-react";
import { deactivateClient, reactivateClient, deleteClientRecord, toggleChecklistItem } from "@/app/(crm)/actions";
import { ConfirmButton } from "@/components/confirm-button";
import { ModuleConfig } from "@/lib/modules";
import { getRequestClient } from "@/lib/supabase/server";
import { money, shortDate } from "@/lib/utils";
import { OrderProductionPhotos } from "./order-production-photos";
import { OriginBack } from "./origin-memory";
import { OrderWorkTrail } from "./order-work-trail";
import { loadWorkTrail } from "@/lib/work-trail-server";
import { ClientSites, type ClientSite } from "./client-sites";
import { RecordSite } from "./record-site";

export async function DetailPage({ config, id, error: actionError, notice, base }: { config: ModuleConfig; id: string; subpage?: string; error?: string; notice?: string; base?: string }) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return <Missing />;
  const db = await getRequestClient();
  const [{ data, error }, checklistResult, sitesResult] = await Promise.all([
    db.from(config.table).select(config.table === "clients" ? `${config.select},address,neighborhood,postal_code` : config.select).eq("id", id).single(),
    config.table === "v_order_overview"
      ? db.from("order_checklist_items").select("id,title,status,due_date,completed_at,notes,responsible:profiles!order_checklist_items_responsible_id_fkey(full_name),executor:profiles!order_checklist_items_completed_by_fkey(full_name),sort_order").eq("order_id", id).order("sort_order")
      : Promise.resolve({ data: [], error: null }),
    config.table === "clients"
      ? db.from("client_sites").select("id,name,address,neighborhood,city,state,postal_code,location_url").eq("client_id", id).order("name")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (error || !data) return <Missing message={error?.message} />;
  const record = data as unknown as Record<string, unknown>;
  const checklist = (checklistResult.data as unknown as Record<string, unknown>[]) ?? [];
  // Esquadrias, fachadas e portões têm a trilha das 13 etapas no lugar do checklist.
  const trail = config.table === "v_order_overview" ? await loadWorkTrail(db, id) : null;
  // Pedido de calhas com produção: as etapas da produção e da instalação marcam sozinhas, não à mão.
  const followsProduction = config.table === "v_order_overview" && !trail
    && ((await db.from("production_orders").select("id").eq("order_id", id).neq("status", "cancelado").neq("flow_type", "esquadrias").limit(1)).data?.length ?? 0) > 0;
  const locked = (title: unknown) => followsProduction && PRODUCTION_OWNED.includes(String(title));
  // Obra do orçamento/pedido (consulta separada: a página não pode quebrar se a coluna ainda não existir no banco).
  const siteTable = config.table === "quotes" ? "quotes" : config.table === "v_order_overview" ? "orders" : null;
  const siteRecord = siteTable ? ((await db.from(siteTable).select("client_id,client_site_id").eq("id", id).maybeSingle()).data as { client_id: string; client_site_id: string | null } | null) : null;
  const recordSites = siteRecord ? (((await db.from("client_sites").select("id,name").eq("client_id", siteRecord.client_id).order("name")).data ?? []) as { id: string; name: string }[]) : [];
  const title = String(record.name ?? record.order_number ?? record.sale_number ?? record.quote_number ?? config.singular);

  const postalCode = typeof record.postal_code === "string" ? record.postal_code.replace(/^(\d{5})(\d{3})$/, "$1-$2") : "";
  const clientAddress = config.table === "clients"
    ? [record.address, record.neighborhood, [record.city, record.state].filter(Boolean).join(" / "), postalCode].filter(Boolean).join(" · ")
    : "";

  return <div className="mx-auto max-w-6xl">
    <div className="mb-5"><OriginBack href={`/${base ?? config.title.toLowerCase()}`} label="Voltar" /></div>
    {actionError && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{actionError}</p>}
    <div className="mh-hero is-simple detail-hero">
      <div className="mh-hero-main"><p className="detail-kind">{config.singular}</p><h1 className="mh-greeting">{title}</h1></div>
      {config.table === "clients" && <div className="no-print detail-actions"><Link href={`/clientes/${id}/editar`} className="button-ghost">Editar cliente</Link><Link href={`/clientes/${id}/ficha-visita`} className="button"><ClipboardPenLine className="h-4 w-4" /> Emitir ficha de visita</Link><form><input type="hidden" name="id" value={id}/>{record.status==="inativo"?<ConfirmButton formAction={reactivateClient} message="Reativar este cliente? Ele volta a aparecer nas listas e nos novos orçamentos." className="button-ghost">Reativar cliente</ConfirmButton>:<ConfirmButton formAction={deactivateClient} message="Desativar este cliente?" className="button-ghost text-red-700">Desativar</ConfirmButton>}</form><form><input type="hidden" name="id" value={id}/><ConfirmButton formAction={deleteClientRecord} message="Apagar este cliente de vez? Esta ação não pode ser desfeita. Clientes com orçamento, venda ou lançamento no financeiro não podem ser apagados (use Desativar)." className="button-ghost text-red-700">Apagar cliente</ConfirmButton></form></div>}
    </div>
    <div className="detail-grid">{config.columns.slice(0, 8).map((column) => <div className="detail-tile" key={column.key}><p className="detail-label">{column.label}</p><p className="detail-value">{format(get(record, column.key), column.kind)}</p></div>)}
      {clientAddress && <div className="detail-tile detail-wide"><p className="detail-label">Endereço</p><p className="detail-value">{clientAddress}</p></div>}
    </div>
    {siteTable && siteRecord && <RecordSite table={siteTable} id={id} clientId={siteRecord.client_id} siteId={siteRecord.client_site_id} sites={recordSites} />}
    {config.table === "clients" && <ClientSites clientId={id} sites={(sitesResult.data ?? []) as unknown as ClientSite[]} />}
    {config.table === "clients" && <Suspense fallback={<div className="ui-skeleton mt-5 h-24" aria-hidden/>}><ClientHistory clientId={id} sites={((sitesResult.data ?? []) as unknown as ClientSite[]).map(({id,name})=>({id,name}))}/></Suspense>}
    {config.table === "v_order_overview" && <OrderResultCard orderId={id} />}
    {config.table === "v_order_overview" && <OrderAluminumCost orderId={id} />}
    {config.table === "v_order_overview" && <div className="mt-5"><OrderStockPanel orderId={id} back={`/pedidos/${id}`} /></div>}
    {config.table === "v_order_overview" && <OrderProductionPhotos orderId={id} />}
    {notice && trail && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice.slice(0, 200)}</p>}
    {trail && <OrderWorkTrail data={trail} />}
    {config.table === "v_order_overview" && !trail && <div id="checklist-operacional" className="card mt-5 scroll-mt-28 overflow-hidden">
      <div className="border-b p-5"><h2 className="font-semibold">Checklist operacional</h2><p className="text-xs text-ink/45">{checklist.filter((x) => x.status === "concluido").length} de {checklist.length} etapas concluídas</p></div>
      <div className="divide-y">{checklist.length ? checklist.map((item) => <form action={toggleChecklistItem} className="flex items-center gap-4 p-4" key={String(item.id)}>
        <input type="hidden" name="id" value={String(item.id)} /><input type="hidden" name="order_id" value={id} /><input type="hidden" name="status" value={String(item.status)} />
        <ChecklistToggle done={item.status === "concluido"} title={String(item.title)} byProduction={locked(item.title)} />
        <div className="min-w-0 flex-1"><p className="font-semibold">{String(item.title)}</p>
          <p className="text-xs text-ink/60">{item.status === "concluido" ? `Concluído por: ${(item.executor as { full_name?: string })?.full_name ?? "Sistema (automático)"}${item.completed_at ? ` em ${new Date(String(item.completed_at)).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" })}` : ""}` : `Responsável: ${(item.responsible as { full_name?: string })?.full_name ?? "A definir"}`}</p>
          {item.status === "concluido" && Boolean(item.responsible) && <p className="text-xs text-ink/50">Responsável: {(item.responsible as { full_name?: string }).full_name}</p>}
          {item.status !== "concluido" && locked(item.title) && <p className="text-xs text-ink/50">Marca sozinha quando a etapa for concluída em Produção.</p>}
        </div>
        <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-ink/55"><span>{item.status === "concluido" ? "Conclusão" : "Previsto"}</span><span className="flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" />{(item.status === "concluido" ? item.completed_at : item.due_date) ? shortDate((item.status === "concluido" ? item.completed_at : item.due_date) as string) : "—"}</span></span>
      </form>) : <p className="p-8 text-center text-sm text-ink/45">Checklist ainda não gerado.</p>}</div>
    </div>}
  </div>;
}

/** Etapas financeiras são atualizadas pelo módulo de origem. */
const PRODUCTION_OWNED = ["Chapa separada", "Calhas dobradas", "Instalação agendada", "Instalação realizada", "Produto retirado pelo cliente"];
function ChecklistToggle({ done, title, byProduction = false }: { done: boolean; title: string; byProduction?: boolean }) {
  const financial = ["Entrada recebida", "Cobrança final", "Pagamento recebido"].includes(title) || (byProduction && !done);
  const className = `flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${done ? "bg-brand-strong text-white" : "border bg-surface"}`;
  const label = byProduction && !done ? `${title} — marca sozinha quando a Produção concluir a etapa` : financial ? `${title} — atualizado pelo Financeiro` : `${done ? "Reabrir" : "Concluir"} etapa: ${title}`;
  const icon = done ? <Check className="h-4 w-4" /> : <Circle className="h-4 w-4 text-ink/40" />;
  return <button type="submit" disabled={financial} aria-label={label} title={label} className={className}>{icon}</button>;
}

const get = (row: Record<string, unknown>, path: string) => path.split(".").reduce<unknown>((value, key) => value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined, row);
const format = (value: unknown, kind?: string) => kind === "money" ? money(value as number) : kind === "date" ? shortDate(value as string) : kind === "status" ? statusLabel(String(value ?? "-")) : String(value ?? "-").replaceAll("_", " ");
function Missing({ message }: { message?: string }) { return <div className="card mx-auto max-w-2xl p-8"><h1 className="text-2xl font-semibold">Registro não encontrado</h1><p className="mt-2 text-sm text-ink/50">{message ?? "Configure o Supabase e execute as migrações para consultar este registro."}</p></div>; }
import { OrderAluminumCost } from "./aluminum-cost-summary";
import { OrderResultCard } from "./order-result-card";
import { OrderStockPanel } from "./stock-panels";
