"use server";

import { OriginBack } from "@/components/origin-memory";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { advanceProductionStep } from "@/app/(crm)/actions";
import { productionStepBack } from "@/app/(crm)/undo-actions";
import { OrderStockPanel } from "./stock-panels";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { shortDate, todayISO } from "@/lib/utils";
import { OP_STAGE_LABEL } from "@/components/order-operation-card";
import { ProductionStepPhotos } from "@/components/production-step-photos";
import { loadProductionStepPhotos } from "@/lib/production-photos";
import { NOBODY, isLate, matchesProduction, type ProductionItem } from "@/lib/service-board";
import { phaseOf, stepList } from "@/lib/production-phase";

// Fases do pos-pedido, na ordem em que o trabalho anda.
const PHASES = [
  { key: "medidas", title: "Medidas e liberação para corte", hint: "Falta conferir medidas ou confirmar o envio para corte" },
  { key: "novo", title: "A iniciar", hint: "Pedido fechado, produção ainda não começou" },
  { key: "fabricacao", title: "Em fabricação", hint: "Corte, dobra, pintura e montagem" },
  { key: "agendar", title: "Agendar instalação ou avisar retirada", hint: "Pronto: combinar a data (instalação) ou avisar o cliente (retirada na empresa)" },
  { key: "instalar", title: "Para instalar ou retirar", hint: "Marque quando a instalação terminar ou o cliente retirar" },
  { key: "posvenda", title: "Pós-venda", hint: "Instalado: conferir satisfação e pendências" },
  { key: "concluido", title: "Concluídos", hint: "Toque para ver" },
] as const;

type Order = {
  id: string;
  production_number: string;
  flow_type: string;
  current_step: number;
  status: string;
  planned_end: string | null;
  responsible: { full_name: string } | null;
  order: { id?: string; order_number: string; sale_id?: string | null; op_stage?: string | null; operational_status?: string | null; installation_status?: string | null; sale_type?: { requires_installation: boolean | null } | null; client?: { name: string; phone?: string | null; neighborhood?: string | null; city?: string | null } } | null;
  trail?: { installed: boolean; missingMaterial?: boolean } | null;
};

/** Retirada na empresa: o tipo de venda do pedido não tem instalação. */
function isPickup(order: { order?: { sale_type?: { requires_installation: boolean | null } | null } | null }) {
  return order.order?.sale_type?.requires_installation === false;
}

/** Obras com trilha de etapas entre os pedidos informados, e se a etapa "Instalado" está resolvida. */
async function loadTrails(db: Awaited<ReturnType<typeof createClient>>, orderIds: string[]) {
  const trails = new Map<string, { installed: boolean }>();
  if (!orderIds.length) return trails;
  const { data } = await db.from("order_checklist_items").select("order_id,status").eq("stage_key", "instalado").in("order_id", orderIds);
  for (const row of (data ?? []) as { order_id: string; status: string }[]) trails.set(row.order_id, { installed: row.status === "concluido" });
  return trails;
}

type StepLog = {
  id: string;
  step_number: number;
  step_name: string;
  completed_at: string | null;
  notes: string | null;
  responsible: { full_name: string } | null;
};

const PHASE_COLOR: Record<string, string> = {
  medidas: "bg-amber-600", novo: "bg-gray-600", fabricacao: "bg-orange-600", agendar: "bg-blue-600",
  instalar: "bg-green-600", posvenda: "bg-teal-600", concluido: "bg-emerald-600",
};

export async function ProductionFlowPage({
  id,
  filter,
  error,
  search,
  aviso,
  person,
  from,
  to,
  late: onlyLate,
}: {
  id?: string;
  filter?: string;
  error?: string;
  search?: string;
  aviso?: string;
  person?: string;
  from?: string;
  to?: string;
  late?: boolean;
}) {
  const db = await createClient();

  if (id) {
    const [orderRes, logsRes, profilesRes, photos, photoPermission] = await Promise.all([
      db
        .from("production_orders")
        .select(
          "id,production_number,flow_type,current_step,status,planned_start,planned_end,notes," +
            "responsible:profiles!production_orders_responsible_id_fkey(full_name)," +
            "order:orders(id,order_number,sale_id,op_stage,operational_status,installation_status,sale_type:sale_types(requires_installation),client:clients(name))"
        )
        .eq("id", id)
        .single(),
      db
        .from("production_step_logs")
        .select(
          "id,step_number,step_name,started_at,completed_at,notes," +
            "responsible:profiles!production_step_logs_responsible_id_fkey(full_name)"
        )
        .eq("production_order_id", id)
        .order("step_number"),
      db.from("profiles").select("id,full_name").eq("status", "ativo").order("full_name"),
      loadProductionStepPhotos(db,id),
      db.rpc("has_table_access",{resource:"production_orders",action:"update"}),
    ]);

    const order = orderRes.data as unknown as Order & {
      planned_start: string | null;
      notes: string | null;
    };
    if (!order) {
      return <p className="card p-8">Ordem não encontrada</p>;
    }

    const logs = (logsRes.data ?? []) as unknown as StepLog[];
    const profiles = profilesRes.data ?? [];
    const pickup = isPickup(order);
    const steps = stepList(order.flow_type, pickup);
    const isFinished = order.current_step > steps.length;
    // Pedido finalizado encerra a producao onde ela estava; reabrir uma etapa do pedido devolve a ordem.
    const closedWithOrder = !isFinished && order.status === "finalizado";
    const open = !isFinished && !closedWithOrder;
    const trail = order.order?.id ? (await loadTrails(db, [order.order.id])).get(order.order.id) : undefined;
    const cutPending = open && !!order.order?.op_stage && order.order.op_stage !== "liberado_corte";
    // Pedido novo ainda sem liberacao para corte: a producao espera a etapa de medidas. Na obra com
    // trilha nada trava: vira aviso.
    const waitingCut = cutPending && !trail;
    // Prazo: o da OP; sem ele, o prazo de produção combinado na aprovação do orçamento.
    // Vem da mesma função da OP impressa: a produção não lê orçamentos, e tela e papel mostram a mesma data.
    const sheet = order.planned_end ? null : (await db.rpc("production_order_sheet", { p_op: order.id })).data as { quote?: { production_deadline?: string | null } } | null;
    const quoteDeadline = typeof sheet?.quote?.production_deadline === "string" ? sheet.quote.production_deadline : null;
    const deadline = order.planned_end ?? quoteDeadline;

    return (
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <OriginBack href="/producao" label="Produção" />
          <span className="text-ink/25">/</span>
          <span className="text-sm font-semibold">{order.production_number}</span>
          <span className="ml-auto flex flex-wrap gap-2">
            {order.order?.id && <Link href={`/pedidos/${order.order.id}`} className="button-ghost">Abrir o pedido</Link>}
            <Link href={`/producao/${order.id}/op`} className="button" data-testid="print-op">Imprimir OP</Link>
          </span>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</div>
        )}
        {aviso && (
          <div role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
            {aviso === "queued" ? "Instalação concluída. A mensagem ao cliente está aguardando aprovação em Ordens de serviço → Pós-instalação." : aviso === "sobra" ? "Sobra devolvida ao estoque." : "Etapa concluída."}
          </div>
        )}

        <div className="card mb-6 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-forest">
                {order.flow_type === "esquadrias" ? "Esquadrias" : "Calhas"}
              </p>
              <h1 className="mt-1 text-2xl font-semibold">{order.production_number}</h1>
              {order.order && (
                <p className="mt-1 text-sm text-ink/55">
                  Pedido {order.order.id ? <Link href={`/pedidos/${order.order.id}`} className="underline">{order.order.order_number}</Link> : order.order.order_number}
                  {order.order.client?.name && ` — ${order.order.client.name}`}
                </p>
              )}
              <p className="mt-1 text-sm text-ink/55" data-testid="op-header-meta">
                Prazo: <b className="text-ink">{deadline ? shortDate(deadline) : "não definido"}</b>
                {" · "}Responsável: <b className="text-ink">{order.responsible?.full_name ?? "não definido"}</b>
              </p>
            </div>
            <span
              className={`rounded-xl px-3 py-1 text-xs font-semibold ${
                !open
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              {isFinished ? "Concluído" : closedWithOrder ? "Encerrada com o pedido" : `Etapa ${order.current_step}/${steps.length}`}
            </span>
          </div>
        </div>

        {/* Barra de progresso das etapas */}
        <div className="card mb-6 overflow-hidden">
          <div className="border-b p-4">
            <h2 className="font-semibold">Fluxo de Produção</h2>
          </div>
          <div className="divide-y">
            {steps.map((stepName, i) => {
              const stepNum = i + 1;
              const log = logs.find((l) => l.step_number === stepNum);
              const isDone = stepNum < order.current_step || isFinished;
              const isCurrent = stepNum === order.current_step && open;

              return (
                <div
                  key={stepNum}
                  className={`flex flex-wrap items-center gap-4 p-4 ${isCurrent ? "bg-brand-strong/10" : ""}`}
                >
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      isDone
                        ? "bg-emerald-500 text-white"
                        : isCurrent
                        ? "bg-brand-strong text-white"
                        : "bg-sand text-ink/40"
                    }`}
                  >
                    {isDone ? "✓" : stepNum}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`font-medium ${!isDone && !isCurrent ? "text-ink/40" : ""}`}>
                      {stepName}
                    </p>
                    {log?.responsible && (
                      <p className="text-xs text-ink/50">
                        {log.responsible.full_name}
                        {log.completed_at &&
                          ` — ${new Date(log.completed_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`}
                      </p>
                    )}
                    {log?.notes && (
                      <p className="mt-0.5 text-xs text-ink/40">{log.notes}</p>
                    )}
                  </div>
                  {isCurrent && (
                    <span className="rounded-lg bg-brand-strong px-2 py-1 text-xs font-semibold text-white">
                      Em andamento
                    </span>
                  )}
                  {(log || isCurrent || photos.some(p=>p.step_number===stepNum)) && <div className="w-full">
                    <ProductionStepPhotos productionOrderId={id} orderId={order.order?.id??''} stepNumber={stepNum} stepName={stepName}
                      photos={photos} canEdit={photoPermission.data===true && order.status!=='cancelado' && !waitingCut && !!(log||isCurrent)} back={`/producao/${id}`} />
                  </div>}
                </div>
              );
            })}
          </div>
        </div>

        {/* Avançar etapa */}
        {waitingCut && (
          <div className="card border-amber-300 bg-amber-50/60 p-6">
            <p className="font-semibold">{OP_STAGE_LABEL[order.order?.op_stage ?? ""] ?? "Aguardando medidas"}</p>
            <p className="mt-1 text-sm">A produção começa depois que as medidas forem confirmadas e o pedido for liberado para corte.</p>
            {order.order?.sale_id && <Link href={`/vendas/${order.order.sale_id}#etapa-operacional`} className="button mt-4 inline-flex">Resolver etapa do pedido</Link>}
          </div>
        )}
        {trail && cutPending && (
          <div role="alert" className="card mb-4 border-amber-300 bg-amber-50/60 p-4 text-sm">
            <b>Aviso:</b> as medidas deste pedido ainda não foram liberadas para corte. A produção pode seguir mesmo assim.
            {order.order?.sale_id && <> <Link href={`/vendas/${order.order.sale_id}#etapa-operacional`} className="font-semibold underline">Ver medidas</Link></>}
          </div>
        )}
        {open && !waitingCut && (
          <div className="card p-6">
            <h2 className="mb-4 font-semibold">
              Concluir etapa {order.current_step}: {steps[order.current_step - 1]}
            </h2>
            <form action={advanceProductionStep} className="space-y-4">
              <input type="hidden" name="production_order_id" value={id} />
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Responsável pela etapa</label>
                  <select name="responsible_id" className="field">
                    <option value="">Selecionar responsável</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">Observações (opcional)</label>
                  <input
                    type="text"
                    name="notes"
                    className="field"
                    placeholder="Detalhe algum ponto..."
                  />
                </div>
              </div>
              <button type="submit" className="button">
                ✓ Concluir etapa e avançar
              </button>
            </form>
          </div>
        )}
        {order.order?.id && <OrderStockPanel orderId={order.order.id} back={`/producao/${id}`} />}
        {order.current_step > 1 && order.status !== "cancelado" && !closedWithOrder && (
          <details className="card p-5">
            <summary className="cursor-pointer text-sm font-semibold text-ink/70">Concluiu etapa por engano? Voltar para a etapa {order.current_step - 1}: {steps[order.current_step - 2]}</summary>
            <form action={productionStepBack} className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={id} />
              <input className="field flex-1" name="reason" aria-label="Motivo para voltar a etapa" placeholder="Motivo (ex.: corte precisa ser refeito)" required minLength={3} maxLength={500} />
              <ConfirmButton formAction={productionStepBack} className="button-ghost border border-sand" message={`Voltar a produção para a etapa ${order.current_step - 1}?`}>Voltar etapa</ConfirmButton>
            </form>
          </details>
        )}
        {closedWithOrder && (
          <div className="card border-emerald-200 bg-emerald-50 p-6 text-center">
            <p className="text-lg font-semibold text-emerald-700">✓ Produção encerrada junto com o pedido</p>
            <p className="mt-1 text-sm text-emerald-800">Para reabrir, reabra uma etapa do checklist do pedido.</p>
            {order.order?.sale_id && <Link href={`/vendas/${order.order.sale_id}`} className="button mt-4 inline-flex">Abrir o pedido</Link>}
          </div>
        )}
        {isFinished && (
          <div className="card border-emerald-200 bg-emerald-50 p-6 text-center">
            <p className="text-lg font-semibold text-emerald-700">
              ✓ Produção concluída em {steps.length} etapas
            </p>
            {trail && order.order?.id && <Link href={`/pedidos/${order.order.id}#checklist-operacional`} className="button mt-4 inline-flex">Seguir na trilha da obra</Link>}
          </div>
        )}
      </div>
    );
  }

  // Lista: todos os pedidos fechados, organizados pela fase em que estao.
  const q = db
    .from("production_orders")
    .select(
      "id,production_number,flow_type,current_step,status,planned_end,created_at," +
        "responsible:profiles!production_orders_responsible_id_fkey(full_name)," +
        "order:orders(id,order_number,sale_id,op_stage,operational_status,installation_status,sale_type:sale_types(requires_installation),client:clients(name,phone,neighborhood,city))"
    )
    .neq("status", "cancelado")
    .order("created_at", { ascending: false })
    .limit(150);

  const { data: orders } = filter ? await q.eq("flow_type", filter) : await q;
  const found = (orders ?? []) as unknown as Order[];
  const trails = await loadTrails(db, found.map((o) => o.order?.id).filter((v): v is string => !!v));
  const rows = found.map((o) => ({ ...o, trail: trails.get(o.order?.id ?? "") ?? null }));
  // Quem trabalhou em cada ordem: o responsável dela e os responsáveis das etapas.
  const stepPeople = rows.length
    ? await db
        .from("production_step_logs")
        .select("production_order_id,responsible:profiles!production_step_logs_responsible_id_fkey(full_name)")
        .in("production_order_id", rows.map((o) => o.id))
        .not("responsible_id", "is", null)
    : null;
  const workers = new Map<string, string[]>();
  for (const log of (stepPeople?.data ?? []) as unknown as { production_order_id: string; responsible: { full_name: string } | null }[]) {
    if (log.responsible) workers.set(log.production_order_id, [...(workers.get(log.production_order_id) ?? []), log.responsible.full_name]);
  }
  const today = todayISO();
  const items = rows.map((order) => {
    const item: ProductionItem = {
      number: order.production_number,
      orderNumber: order.order?.order_number ?? "",
      client: order.order?.client?.name ?? "",
      people: [...new Set([order.responsible?.full_name, ...(workers.get(order.id) ?? [])].filter((n): n is string => !!n))],
      deadline: order.planned_end,
      finished: phaseOf(order) === "concluido",
    };
    return { order, item };
  });
  const peopleOptions = [...new Set(items.flatMap((i) => i.item.people))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const term = (search ?? "").trim();
  const filters = { search: term, person, from, to, late: onlyLate };
  const filtering = !!(term || person || from || to || onlyLate);
  const shown = items.filter((i) => matchesProduction(i.item, filters, today));
  const groups = PHASES.map((phase) => ({ ...phase, items: shown.filter((i) => phaseOf(i.order) === phase.key) }));
  const open = shown.filter((i) => !i.item.finished);
  const late = open.filter((i) => isLate(i.item, today)).length;
  const tabs: Array<[string, string]> = [["", "Todas"], ["calhas", "Calhas"], ["esquadrias", "Esquadrias"]];
  // Trocar de aba mantém os demais filtros.
  const tabHref = (tipo: string) => {
    const query = new URLSearchParams(Object.entries({ tipo, q: term, funcionario: person ?? "", de: from ?? "", ate: to ?? "", atrasados: onlyLate ? "1" : "" }).filter(([, v]) => v)).toString();
    return query ? `/producao?${query}` : "/producao";
  };
  const notice = aviso === "queued" ? "Instalação concluída. A mensagem ao cliente está aguardando aprovação em Ordens de serviço → Pós-instalação." : aviso === "skipped" ? "Etapa concluída." : "";

  return (
    <div className="mx-auto w-full">
      <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold text-forest">Produção</p>
          <h1 className="mt-2 text-3xl font-semibold">Pedidos em produção</h1>
          <p className="mt-1 text-sm text-ink/50">Todo pedido fechado entra aqui sozinho e anda de uma coluna para a outra até o pós-venda.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {tabs.map(([key, label]) => (
            <Link key={key} href={tabHref(key)}
              className={`rounded-xl border px-4 py-2 text-sm font-semibold ${(filter ?? "") === key ? "border-forest bg-brand-strong text-white" : "border-sand hover:bg-sand/50"}`}>
              {label}
            </Link>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-4"><p className="text-xs font-semibold text-ink/45">Em aberto</p><p className="mt-1 text-2xl font-semibold">{open.length}</p></div>
        <div className="card p-4"><p className="text-xs font-semibold text-ink/45">Aguardando medidas ou corte</p><p className="mt-1 text-2xl font-semibold">{groups[0].items.length}</p></div>
        <div className="card p-4"><p className="text-xs font-semibold text-ink/45">Para instalar</p><p className="mt-1 text-2xl font-semibold">{groups[3].items.length + groups[4].items.length}</p></div>
        <div className={`card p-4 ${late ? "border-red-200" : ""}`}><p className={`text-xs font-semibold ${late ? "text-red-600" : "text-ink/45"}`}>Atrasados</p><p className={`mt-1 text-2xl font-semibold ${late ? "text-red-700" : ""}`}>{late}</p></div>
      </div>

      <form method="get" aria-label="Filtros da produção" key={[term, person, from, to, onlyLate].join("|")} className="card mb-5 grid items-end gap-3 p-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_1fr_auto]">
        {filter && <input type="hidden" name="tipo" value={filter} />}
        <label className="block"><span className="label">Buscar</span><input className="field" name="q" defaultValue={term} placeholder="Cliente, pedido ou ordem" aria-label="Buscar pedido" /></label>
        <label className="block"><span className="label">Funcionário</span>
          <select className="field" name="funcionario" defaultValue={person ?? ""}>
            <option value="">Todos os funcionários</option>
            {peopleOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            <option value={NOBODY}>Sem funcionário definido</option>
          </select>
        </label>
        <label className="block"><span className="label">Prazo de</span><input className="field" type="date" name="de" defaultValue={from ?? ""} /></label>
        <label className="block"><span className="label">Prazo até</span><input className="field" type="date" name="ate" defaultValue={to ?? ""} /></label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" name="atrasados" value="1" defaultChecked={!!onlyLate} /> Só atrasados</label>
          <button className="button">Filtrar</button>
          {filtering && <Link href={filter ? `/producao?tipo=${filter}` : "/producao"} className="text-sm font-semibold text-ink/55 underline">Limpar</Link>}
        </div>
      </form>

      {shown.length === 0 && <div className="card p-10 text-center text-sm text-ink/40">{filtering ? "Nenhum pedido com esses filtros." : "Nenhum pedido em produção."}</div>}

      {shown.length > 0 && <div data-testid="production-board" className="flex flex-col gap-3 md:flex-row md:items-start md:overflow-x-auto md:pb-3">
        {groups.map((group) => {
          const header = (
            <span className="block">
              <span className="flex items-center gap-2">
                <i aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${PHASE_COLOR[group.key]}`} />
                <span className="text-sm font-semibold">{group.title}</span>
                <span className="ml-auto rounded-full bg-sand px-2 py-0.5 text-xs font-semibold">{group.items.length}</span>
              </span>
              <span className="mt-1 block text-xs font-normal text-ink/50">{group.hint}</span>
            </span>
          );
          const body = (
            <div className="space-y-2 p-2 md:max-h-[70vh] md:overflow-y-auto">
              {group.items.map(({ order, item }) => <ProductionCard key={order.id} order={order} people={item.people} overdue={isLate(item, today)} waiting={group.key === "medidas"} />)}
              {!group.items.length && <p className="py-4 text-center text-xs text-ink/35">Vazio</p>}
            </div>
          );
          // No celular as colunas empilham, então as vazias somem.
          const box = `min-w-0 flex-1 rounded-2xl border bg-cream/40 md:min-w-[210px] ${group.items.length ? "" : "hidden md:block"}`;
          return group.key === "concluido"
            ? <details key={group.key} className={box}><summary className="cursor-pointer list-none rounded-t-2xl bg-surface p-3">{header}</summary>{body}</details>
            : <section key={group.key} aria-label={group.title} className={box}><h2 className="rounded-t-2xl border-b bg-surface p-3">{header}</h2>{body}</section>;
        })}
      </div>}
    </div>
  );
}

function ProductionCard({ order, people, overdue, waiting }: { order: Order; people: string[]; overdue: boolean; waiting: boolean }) {
  const pickup = isPickup(order);
  const steps = stepList(order.flow_type, pickup);
  const finished = phaseOf(order) === "concluido";
  // Obra com trilha: a fábrica já terminou, o cartão segue em instalar e pós-venda.
  const made = !finished && (order.current_step > steps.length || order.status === "finalizado");
  const stepName = finished ? "Concluído" : steps[order.current_step - 1];
  const pct = finished || made ? 100 : Math.round(((order.current_step - 1) / steps.length) * 100);
  const client = order.order?.client;
  const place = [client?.neighborhood, client?.city].filter(Boolean).join(" · ");
  const installing = !finished && order.flow_type !== "esquadrias" && order.current_step === 6;
  return (
    <article className={`rounded-xl border bg-surface p-3 shadow-sm ${overdue ? "border-red-400" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-semibold leading-snug">{client?.name ?? "Cliente não informado"}</p>
        <span className={`shrink-0 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold ${order.flow_type === "esquadrias" ? "bg-violet-50 text-violet-700" : "bg-blue-50 text-blue-700"}`}>
          {order.flow_type === "esquadrias" ? "Esquadrias" : "Calhas"}
        </span>
      </div>
      <p className="mt-1 text-xs text-ink/55">
        {order.order?.order_number ? `Pedido ${order.order.order_number} · ` : ""}{order.production_number}{place ? ` · ${place}` : ""}
      </p>
      <p className="mt-2 text-xs font-semibold">{waiting ? OP_STAGE_LABEL[order.order?.op_stage ?? ""] ?? "Aguardando medidas" : finished ? "✓ Concluído" : made ? "✓ Produção concluída" : `Etapa ${order.current_step}/${steps.length}: ${stepName}`}</p>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sand">
        <div className={`h-full rounded-full ${finished ? "bg-emerald-600" : overdue ? "bg-red-500" : "bg-brand-strong"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className={`mt-2 text-xs ${overdue ? "font-semibold text-red-700" : !order.planned_end && !finished ? "font-semibold text-amber-700" : "text-ink/55"}`} data-testid="op-prazo">
        {order.planned_end ? `Prazo ${shortDate(order.planned_end)}${overdue ? " · atrasado" : ""}` : "Sem prazo definido"}
      </p>
      <p className={`mt-0.5 text-xs text-ink/55 ${people.length ? "" : "italic"}`}>{people.join(", ") || "Sem funcionário"}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {waiting && order.order?.sale_id && <Link href={`/vendas/${order.order.sale_id}#etapa-operacional`} className="button w-full justify-center">Resolver etapa</Link>}
        {made && order.order?.id && <Link href={`/pedidos/${order.order.id}#checklist-operacional`} className="button w-full justify-center">Seguir na trilha</Link>}
        {!finished && !made && !waiting && (
          <form action={advanceProductionStep} className="w-full">
            <input type="hidden" name="production_order_id" value={order.id} />
            <input type="hidden" name="_list" value="1" />
            <SubmitButton className="button w-full justify-center" pendingText="Salvando…">{installing ? (pickup ? "✓ Já foi retirado" : "✓ Já foi instalado") : `✓ Concluir ${stepName}`}</SubmitButton>
          </form>
        )}
        <Link href={`/producao/${order.id}`} className="text-xs font-semibold text-forest underline">Detalhes</Link>
        {order.order?.sale_id && <Link href={`/vendas/${order.order.sale_id}`} className="text-xs font-semibold text-forest underline">Venda</Link>}
      </div>
      {installing && !pickup && <p className="mt-2 text-xs text-ink/55">Ao marcar como instalado, a mensagem ao cliente fica aguardando aprovação em Pós-instalação.</p>}
    </article>
  );
}
