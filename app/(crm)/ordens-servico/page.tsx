import { accentPattern } from "@/lib/query";
import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { deadlineFrom, spDate } from "@/lib/service-order";
import { OsQueue, type OsRow } from "@/components/os-queue";
import { SERVICE_KINDS } from "@/lib/service-orders";
import { onlyOrdersWithOs, OS_SALE_TYPE } from "@/lib/order-os";

const FILTERS: Record<string, string> = { fila: "Na fila", impressas: "Impressas", todas: "Todas", apagadas: "Apagadas" };

export const metadata = { title: "Ordens de serviço — Marquinhos" };

export default async function Page({ searchParams }: { searchParams: Promise<{ filtro?: string; q?: string; ok?: string }> }) {
  const search = await searchParams;
  const filtro = search.filtro && FILTERS[search.filtro] ? search.filtro : "fila";
  const term = (search.q ?? "").trim().slice(0, 80).replace(/[,()*%\\]/g, " ").trim();
  const db = await getRequestClient();
  // Os dois tipos de OS usam o mesmo filtro de cliente. Consultar apenas uma vez.
  const clientsResult = term ? await db.from("clients").select("id").filter("name", "imatch", accentPattern(term)).limit(200) : null;
  const matchingIds = clientsResult && !clientsResult.error ? (clientsResult.data ?? []).map(c => c.id).concat("00000000-0000-0000-0000-000000000000") : null;

  let query = onlyOrdersWithOs(db.from("orders")
    .select(`id,order_number,sale_id,created_at,os_queued_at,os_printed_at,os_print_sent_at,installer_name,installer:profiles!orders_installer_id_fkey(full_name),client:clients(name,neighborhood,city),${OS_SALE_TYPE},sale:sales!inner(sale_number,operational_status)`)
    .neq("sale.operational_status", "cancelado")).limit(80);
  // Apagadas só aparecem na própria aba.
  query = filtro === "apagadas" ? query.not("os_removed_at", "is", null) : query.is("os_removed_at", null);
  if (filtro === "apagadas") query = query.order("os_removed_at", { ascending: false });
  // Impressão não confirmada fica na fila mesmo em pedido antigo (sem os_queued_at), e vem antes do limite.
  else if (filtro === "fila") query = query.or("os_queued_at.not.is.null,os_print_sent_at.not.is.null").is("os_printed_at", null)
    .order("os_print_sent_at", { ascending: true, nullsFirst: false }).order("os_queued_at", { ascending: true });
  else if (filtro === "impressas") query = query.not("os_printed_at", "is", null).order("os_printed_at", { ascending: false });
  else query = query.order("created_at", { ascending: false });
  if (matchingIds) query = query.in("client_id", matchingIds);
  // Manutenções e serviços avulsos seguem a mesma fila: em aberto até imprimir e confirmar.
  let serviceQuery = db.from("service_orders")
    .select("id,service_number,kind,description,opened_at,scheduled_at,expected_date,os_printed_at,os_print_sent_at,client:clients(name,neighborhood,city),responsible:profiles!service_orders_responsible_id_fkey(full_name)")
    .limit(80);
  serviceQuery = filtro === "apagadas" ? serviceQuery.not("os_removed_at", "is", null) : serviceQuery.is("os_removed_at", null);
  if (filtro === "apagadas") serviceQuery = serviceQuery.order("os_removed_at", { ascending: false });
  else if (filtro === "fila") serviceQuery = serviceQuery.not("status", "in", "(concluido,cancelado)").is("os_printed_at", null)
    .order("os_print_sent_at", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true });
  else if (filtro === "impressas") serviceQuery = serviceQuery.neq("status", "cancelado").not("os_printed_at", "is", null).order("os_printed_at", { ascending: false });
  else serviceQuery = serviceQuery.neq("status", "cancelado").order("created_at", { ascending: false });
  if (matchingIds) serviceQuery = serviceQuery.in("client_id", matchingIds);

  // Em caso de falha na pesquisa, não carregar lista sem filtro nem mostrar falso vazio.
  const [orderResult, serviceResult] = clientsResult?.error
    ? [{data:null,error:null},{data:null,error:null}]
    : await Promise.all([query,serviceQuery]);
  const {data,error}=orderResult;
  const missing = error && /os_queued_at|os_printed_at|os_print_sent_at|os_removed_at|installer/.test(error.message)
    ? /os_removed_at/.test(error.message) ? "20261130160000_os_apagar_da_fila.sql" : "20261127120000_fila_ordens_servico.sql"
    : "";

  // Prazo máximo: precisa do orçamento (data de aprovação + prazo escrito).
  const saleIds = (data ?? []).map(r => String(r.sale_id));
  const quoteResult = saleIds.length ? await db.from("quotes").select("sale_id,approved_at,installation_deadline").in("sale_id", [...new Set(saleIds)]) : { data: [], error: null };
  const {data:quotes}=quoteResult;
  const bySale = new Map((quotes ?? []).map(q => [String(q.sale_id), q]));

  const mapped: OsRow[] = (data ?? []).map(r => {
    const x = r as unknown as { id: string; order_number: string; sale_id: string; created_at: string; os_queued_at: string | null; os_printed_at: string | null; os_print_sent_at: string | null; installer_name: string | null; installer: { full_name: string | null } | null; client: { name: string; neighborhood: string | null; city: string | null } | null; sale_type: { name: string } | null };
    const q = bySale.get(x.sale_id);
    const closed = spDate(String(q?.approved_at ?? x.created_at));
    return {
      orderId: x.id, saleId: x.sale_id, number: x.order_number, client: x.client?.name ?? "Cliente",
      place: [x.client?.neighborhood, x.client?.city].filter(Boolean).join(" · "), service: x.sale_type?.name ?? "Serviço",
      installer: x.installer_name || x.installer?.full_name || null, closedAt: closed,
      deadline: deadlineFrom(closed, q?.installation_deadline as string | null) ?? (q?.installation_deadline as string | null) ?? null,
      printedAt: x.os_printed_at, unconfirmed: Boolean(x.os_print_sent_at) && !x.os_printed_at, queued: Boolean(x.os_queued_at) && !x.os_printed_at,
    };
  });
  const servicesError = serviceResult.error
    ? /os_removed_at/.test(serviceResult.error.message) ? "Falta aplicar a atualização do banco 20261130160000_os_apagar_da_fila.sql para as manutenções aparecerem."
      : /os_print/.test(serviceResult.error.message) ? "Falta aplicar a atualização do banco 20261127130000_fila_os_servicos.sql para as manutenções aparecerem." :"Não foi possível carregar as manutenções. Atualize a página."
    : "";
  const services: OsRow[] = (serviceResult.data ?? []).map(r => {
    const x = r as unknown as { id: string; service_number: string; kind: string; description: string; opened_at: string; scheduled_at: string | null; expected_date: string | null; os_printed_at: string | null; os_print_sent_at: string | null; client: { name: string; neighborhood: string | null; city: string | null } | null; responsible: { full_name: string | null } | null };
    return {
      serviceId: x.id, orderId: "", saleId: "", number: x.service_number, client: x.client?.name ?? "Cliente",
      place: [x.client?.neighborhood, x.client?.city].filter(Boolean).join(" · "), service: `${SERVICE_KINDS[x.kind] ?? x.kind} — ${x.description}`,
      installer: x.responsible?.full_name ?? null, closedAt: x.opened_at,
      deadline: x.scheduled_at ? spDate(x.scheduled_at) : x.expected_date, scheduled: Boolean(x.scheduled_at),
      printedAt: x.os_printed_at, unconfirmed: Boolean(x.os_print_sent_at) && !x.os_printed_at, queued: !x.os_printed_at,
    };
  });
  // Impressão não confirmada sempre no topo.
  const all = [...services, ...mapped];
  const rows = [...all.filter(r => r.unconfirmed), ...all.filter(r => !r.unconfirmed)];

  return <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Operação</p><h1 className="text-2xl font-semibold">Ordens de serviço</h1>
        <p className="mt-1 text-sm text-ink/60">Todo pedido fechado sai com duas ordens (fábrica e instalação); manutenção sai com uma. Cabem 4 por folha A4.</p></div>
      <div className="flex flex-wrap gap-2"><Link href="/ordens-servico/fabrica" className="button-ghost">Painel da fábrica</Link><Link href="/ordens-servico/pos-instalacao" className="button-ghost">Pós-instalação</Link></div>
    </header>
    <nav className="flex flex-wrap gap-2" aria-label="Filtro">
      {Object.entries(FILTERS).map(([k, label]) => <Link key={k} href={`/ordens-servico?filtro=${k}${term ? `&q=${encodeURIComponent(term)}` : ""}`} className={k === filtro ? "button" : "button-ghost"}>{label}</Link>)}
      <form className="ml-auto flex gap-2" action="/ordens-servico"><input type="hidden" name="filtro" value={filtro} /><input name="q" defaultValue={term} placeholder="Buscar cliente" className="field p-2 text-sm" /><button className="button-ghost">Buscar</button></form>
    </nav>
    {search.ok && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{search.ok.slice(0, 200)}</p>}
    {quoteResult.error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Não foi possível consultar os prazos dos orçamentos. Confira o orçamento de origem antes de programar a instalação.</p>}
    {servicesError && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">{servicesError}</p>}
    {clientsResult?.error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">Não foi possível pesquisar os clientes. Tente novamente.</p>
      : missing ? <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Falta aplicar a atualização do banco {missing} para a fila funcionar.</p>
      : error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">Não foi possível carregar as ordens de serviço.</p>
      : <OsQueue key={`${filtro}:${term}`} rows={rows} filtro={filtro} />}
  </div>;
}
