// Estoque ligado aos pedidos (CRM-009/010/011): material reservado/baixado de um pedido, a página do material com o
// histórico de movimentações e o aviso de bobinas que faltam no cadastro.
import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { shortDate } from "@/lib/utils";
import { adjustInventory, returnLeftover, updateMaterialStockSettings } from "@/app/(crm)/stock-actions";
import { ConfirmButton } from "./confirm-button";
import { OriginBack } from "./origin-memory";

const qty = (v: unknown, digits = 3) => v == null || v === "" ? "-" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: digits });

const RES_LABEL: Record<string, string> = { ativa: "Reservado", consumida: "Baixado no corte", liberada: "Liberado", sem_material: "Sem bobina cadastrada" };
const MOV_LABEL: Record<string, string> = { entrada: "Entrada", saida: "Saída", reserva: "Reserva", baixa_producao: "Baixa no corte", baixa_venda_direta: "Baixa (venda direta)", ajuste: "Ajuste", devolucao: "Devolução", perda: "Perda" };

type Reservation = {
  id: string; produto: string; espessura_mm: number | null; corte_mm: number | null; metros: number; kg: number; sobra_kg: number;
  status: string; released_reason: string | null; material_id: string | null; material: { id: string; name: string; unit: string } | null;
};
type Balance = { id: string; name: string; unit: string; fisico: number; disponivel: number; minimo: number; comprar: number };

async function canMoveStock(db: Awaited<ReturnType<typeof getRequestClient>>) {
  const { data } = await db.rpc("has_table_access", { resource: "stock_movements", action: "update" });
  return data === true;
}

/** Painel do pedido: o que foi reservado e baixado de bobina, alertas de falta e a devolução de sobra. */
export async function OrderStockPanel({ orderId, back }: { orderId: string; back: string }) {
  const db = await getRequestClient();
  const { data, error } = await db.from("stock_reservations")
    .select("id,produto,espessura_mm,corte_mm,metros,kg,sobra_kg,status,released_reason,material_id,material:materials(id,name,unit)")
    .eq("order_id", orderId).order("line_key");
  const rows = (data ?? []) as unknown as Reservation[];
  if (error || !rows.length) return null;
  const materialIds = [...new Set(rows.map(r => r.material_id).filter(Boolean))] as string[];
  const [balancesRes, canMove] = await Promise.all([
    materialIds.length ? db.from("v_estoque_saldos").select("id,name,unit,fisico,disponivel,minimo,comprar").in("id", materialIds) : Promise.resolve({ data: [] }),
    canMoveStock(db),
  ]);
  const balances = (balancesRes.data ?? []) as Balance[];
  const missing = rows.filter(r => r.status === "sem_material");
  const short = balances.filter(b => Number(b.comprar) > 0 || Number(b.disponivel) < 0);
  const consumed = new Map<string, { name: string; unit: string; kg: number }>();
  for (const r of rows) if (r.status === "consumida" && r.material) {
    const c = consumed.get(r.material.id) ?? { name: r.material.name, unit: r.material.unit, kg: 0 };
    c.kg += Number(r.kg) - Number(r.sobra_kg || 0); consumed.set(r.material.id, c);
  }
  const totalKg = rows.filter(r => r.status !== "liberada").reduce((s, r) => s + Number(r.kg), 0);
  return <section className="card p-5" data-testid="order-stock-panel" id="material-do-pedido">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-lg font-semibold">Material do pedido</h2>
      <p className="text-sm text-ink/60">{qty(totalKg)} kg de bobina · reservado na aprovação, baixado no corte</p>
    </div>
    {missing.length > 0 && <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
      Sem bobina cadastrada para {missing.map(r => `${qty(r.espessura_mm)} mm com ${r.corte_mm} mm de largura ou mais`).filter((v, i, a) => a.indexOf(v) === i).join("; ")}. Cadastre a bobina em uma compra para reservar.
    </p>}
    {short.map(b => <p role="alert" key={b.id} className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
      <Link className="font-semibold underline" href={`/estoque/${b.id}`}>{b.name}</Link>: disponível {qty(b.disponivel)} {b.unit}{Number(b.minimo) > 0 ? `, mínimo ${qty(b.minimo)} ${b.unit}` : ""}. Sugestão de compra: {qty(b.comprar)} {b.unit}.
    </p>)}
    <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
      <thead className="text-[11px] text-ink/45"><tr><th className="py-2 pr-3">Peça</th><th className="pr-3">Corte</th><th className="pr-3">Metros</th><th className="pr-3">kg</th><th className="pr-3">Bobina</th><th>Situação</th></tr></thead>
      <tbody className="divide-y">{rows.map(r => <tr key={r.id}>
        <td className="py-2 pr-3 font-semibold">{r.produto}</td>
        <td className="pr-3 text-ink/70">{r.corte_mm ? `C/${r.corte_mm} · ${qty(r.espessura_mm)} mm` : "-"}</td>
        <td className="pr-3">{qty(r.metros)}</td>
        <td className="pr-3">{qty(r.kg)}{Number(r.sobra_kg) > 0 ? <span className="block text-xs text-ink/55">sobra {qty(r.sobra_kg)}</span> : null}</td>
        <td className="pr-3">{r.material ? <Link className="underline" href={`/estoque/${r.material.id}`}>{r.material.name}</Link> : "-"}</td>
        <td className={r.status === "sem_material" ? "text-amber-800" : "text-ink/70"}>{RES_LABEL[r.status] ?? r.status}{r.status === "liberada" && r.released_reason ? ` (${r.released_reason})` : ""}</td>
      </tr>)}</tbody>
    </table></div>
    {canMove && consumed.size > 0 && <details className="mt-4 rounded-xl border p-3">
      <summary className="cursor-pointer text-sm font-semibold">Devolver sobra ao estoque</summary>
      <form action={returnLeftover} className="mt-3 grid gap-2 sm:grid-cols-[1fr_8rem_1fr_auto] sm:items-end">
        <input type="hidden" name="order_id" value={orderId} />
        <input type="hidden" name="_back" value={back} />
        <label className="text-sm">Material<select className="field mt-1" name="material_id" required>{[...consumed].map(([id, c]) => <option key={id} value={id}>{c.name} (até {qty(c.kg)} {c.unit})</option>)}</select></label>
        <label className="text-sm">Quanto sobrou<input className="field mt-1" name="quantity" inputMode="decimal" required placeholder="kg" /></label>
        <label className="text-sm">Motivo<input className="field mt-1" name="reason" required minLength={3} maxLength={300} placeholder="Ex.: ponta de bobina que voltou" /></label>
        <ConfirmButton formAction={returnLeftover} className="button-ghost border border-sand" message="Devolver esta sobra ao estoque?">Devolver</ConfirmButton>
      </form>
    </details>}
  </section>;
}

/** Aviso na tela de Estoque: pedidos que precisam de bobina que não existe no cadastro. */
export async function MissingCoilsNotice() {
  const db = await getRequestClient();
  const { data } = await db.from("v_bobinas_sem_cadastro").select("espessura_mm,corte_mm,kg,pedidos").order("espessura_mm").order("corte_mm");
  const rows = (data ?? []) as { espessura_mm: number; corte_mm: number; kg: number; pedidos: number }[];
  if (!rows.length) return null;
  return <div role="alert" className="mb-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-800" data-testid="bobinas-sem-cadastro">
    <p className="font-semibold">Bobina que falta no cadastro</p>
    <ul className="mt-1 list-disc pl-5">{rows.map(r => <li key={`${r.espessura_mm}-${r.corte_mm}`}>{qty(r.espessura_mm)} mm com {r.corte_mm} mm de largura ou mais: {qty(r.kg)} kg em {r.pedidos} {Number(r.pedidos) === 1 ? "pedido" : "pedidos"}</li>)}</ul>
  </div>;
}

type Movement = {
  id: string; movement_type: string; quantity: number; notes: string | null; created_at: string; reverses_movement_id: string | null;
  location: { name: string } | null; author: { full_name: string } | null;
  order: { id: string; order_number: string } | null; production_order: { id: string; production_number: string } | null;
};

/** Página do material (CRM-011): saldos, reservas e o histórico de cada movimentação (quando, quanto, pedido e quem). */
export async function MaterialStockPage({ id, error, notice }: { id: string; error?: string; notice?: string }) {
  const db = await getRequestClient();
  const { data: material } = await db.from("materials")
    .select("id,name,sku,unit,minimum_stock,kg_por_metro,controla_estoque,category:material_categories(name)").eq("id", id).maybeSingle();
  if (!material) return <div className="card mx-auto max-w-3xl p-8"><OriginBack href="/estoque" label="Voltar ao estoque" /><p className="mt-3">Material não encontrado.</p></div>;
  const m = material as unknown as { id: string; name: string; sku: string | null; unit: string; minimum_stock: number; kg_por_metro: number | null; controla_estoque: boolean; category: { name: string } | null };
  const [saldoRes, locaisRes, reservasRes, movRes, comprasRes, editRes, finRes, allLocsRes] = await Promise.all([
    db.from("v_estoque_saldos").select("fisico,reservado,disponivel,minimo,a_chegar,comprar").eq("id", id).maybeSingle(),
    db.from("v_stock_balance").select("location,balance").eq("id", id),
    db.from("stock_reservations").select("id,produto,corte_mm,espessura_mm,metros,kg,status,created_at,order:orders(id,order_number)").eq("material_id", id).in("status", ["ativa", "consumida"]).order("created_at", { ascending: false }).limit(50),
    db.from("stock_movements").select("id,movement_type,quantity,notes,created_at,reverses_movement_id,location:stock_locations(name),author:profiles!stock_movements_created_by_fkey(full_name),order:orders(id,order_number),production_order:production_orders(id,production_number)").eq("material_id", id).order("created_at", { ascending: false }).limit(200),
    db.from("purchase_order_items").select("unit_price,purchase_order:purchase_orders(order_number,created_at,status,supplier:suppliers(name))").eq("material_id", id).limit(50),
    db.rpc("has_table_access", { resource: "materials", action: "update" }),
    db.rpc("has_table_access", { resource: "financial_entries", action: "select" }),
    db.from("stock_locations").select("id,name").order("name")]);
  const saldo = saldoRes.data as { fisico: number; reservado: number; disponivel: number; minimo: number; a_chegar: number; comprar: number } | null;
  const locais = ((locaisRes.data ?? []) as { location: string; balance: number }[]).filter(l => Number(l.balance) !== 0);
  const reservas = (reservasRes.data ?? []) as unknown as { id: string; produto: string; corte_mm: number | null; espessura_mm: number | null; metros: number; kg: number; status: string; created_at: string; order: { id: string; order_number: string } | null }[];
  const movs = (movRes.data ?? []) as unknown as Movement[];
  // Custo e fornecedor só para quem vê o financeiro (a produção não vê preço de compra nem custo do alumínio).
  const seesCost = finRes.data === true;
  let custoMedio: number | null = null;
  if (seesCost) {
    const { data: ent } = await db.from("stock_movements").select("quantity,unit_cost").eq("material_id", id).eq("movement_type", "entrada").not("unit_cost", "is", null).gt("quantity", 0).limit(1000);
    const rowsEnt = (ent ?? []) as { quantity: number; unit_cost: number }[];
    const qEnt = rowsEnt.reduce((s, x) => s + Number(x.quantity), 0);
    custoMedio = qEnt > 0 ? rowsEnt.reduce((s, x) => s + Number(x.quantity) * Number(x.unit_cost), 0) / qEnt : null;
  }
  const compras = ((comprasRes.data ?? []) as unknown as { unit_price: number; purchase_order: { order_number: string; created_at: string; status: string; supplier: { name: string } | null } | null }[])
    .filter(c => c.purchase_order && c.purchase_order.status !== "cancelado")
    .sort((a, b) => Date.parse(b.purchase_order!.created_at) - Date.parse(a.purchase_order!.created_at));
  const ultima = compras[0];
  const canEdit = editRes.data === true;
  const tiles: [string, string][] = [
    ["Físico", `${qty(saldo?.fisico ?? 0)} ${m.unit}`], ["Reservado", `${qty(saldo?.reservado ?? 0)} ${m.unit}`],
    ["Disponível", `${qty(saldo?.disponivel ?? 0)} ${m.unit}`], ["Mínimo", `${qty(m.minimum_stock)} ${m.unit}`],
    ...(seesCost ? [
      ["Custo médio", custoMedio == null ? "-" : `${custoMedio.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}/${m.unit}`],
      ["Último fornecedor", ultima?.purchase_order?.supplier?.name ?? "-"],
    ] as [string, string][] : []),
  ];
  return <div className="mx-auto max-w-6xl space-y-5" data-testid="material-stock-page">
    <OriginBack href="/estoque" label="Voltar ao estoque" />
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice.slice(0, 200)}</p>}
    <section className="mh-hero">
      <p className="detail-kind">Material{m.category?.name ? ` · ${m.category.name}` : ""}</p>
      <h1 className="mh-greeting">{m.name}</h1>
      <p className="text-sm text-ink/60">{m.sku ? `Código ${m.sku} · ` : ""}Unidade {m.unit}{m.kg_por_metro ? ` · ${qty(m.kg_por_metro, 4)} kg por metro` : ""}{m.controla_estoque ? "" : " · fora do controle de estoque"}</p>
      {saldo && Number(saldo.comprar) > 0 && <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Disponível abaixo do mínimo{Number(saldo.a_chegar) > 0 ? ` (já há ${qty(saldo.a_chegar)} ${m.unit} para chegar)` : ""}. Sugestão de compra: {qty(saldo.comprar)} {m.unit}.</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">{tiles.map(([t, v]) => <div key={t} className="rounded-xl border bg-surface p-3"><p className="text-xs text-ink/55">{t}</p><p className="mt-1 font-semibold">{v}</p></div>)}</div>
      {locais.length > 1 && <p className="mt-3 text-sm text-ink/60">Por local: {locais.map(l => `${l.location} ${qty(l.balance)} ${m.unit}`).join(" · ")}</p>}
    </section>
    {canEdit && <details className="card p-5"><summary className="cursor-pointer text-sm font-semibold">Ajustar estoque mínimo e peso por metro</summary>
      <form action={updateMaterialStockSettings} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="id" value={m.id} />
        <label className="text-sm">Estoque mínimo ({m.unit})<input className="field mt-1" name="minimum_stock" inputMode="decimal" defaultValue={String(m.minimum_stock ?? 0)} required /></label>
        <label className="text-sm">Peso por metro (kg/m, bobina)<input className="field mt-1" name="kg_por_metro" inputMode="decimal" defaultValue={m.kg_por_metro == null ? "" : String(m.kg_por_metro)} /></label>
        <button className="button" type="submit">Salvar</button>
      </form>
    </details>}
    {canEdit && ((allLocsRes.data ?? []) as { id: string; name: string }[]).length > 0 && <details className="card p-5"><summary className="cursor-pointer text-sm font-semibold">Registrar inventário (contagem física)</summary>
      <form action={adjustInventory} className="mt-3 grid gap-2 sm:grid-cols-[1fr_8rem_1fr_auto] sm:items-end">
        <input type="hidden" name="material_id" value={m.id} />
        <label className="text-sm">Local<select className="field mt-1" name="location_id" required>{((allLocsRes.data ?? []) as { id: string; name: string }[]).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label className="text-sm">Contado ({m.unit})<input className="field mt-1" name="counted" inputMode="decimal" required /></label>
        <label className="text-sm">Motivo<input className="field mt-1" name="reason" minLength={5} maxLength={300} placeholder="Ex.: contagem do mês" required /></label>
        <ConfirmButton formAction={adjustInventory} className="button-ghost border border-sand" message="Registrar esta contagem? O saldo do local passa a ser o valor contado e a diferença fica no histórico.">Registrar</ConfirmButton>
      </form>
    </details>}
    {reservas.length > 0 && <section className="card p-5"><h2 className="text-lg font-semibold">Pedidos com este material</h2>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-[11px] text-ink/45"><tr><th className="py-2 pr-3">Pedido</th><th className="pr-3">Peça</th><th className="pr-3">Metros</th><th className="pr-3">{m.unit}</th><th>Situação</th></tr></thead>
        <tbody className="divide-y">{reservas.map(r => <tr key={r.id}><td className="py-2 pr-3">{r.order ? <Link className="font-semibold underline" href={`/pedidos/${r.order.id}`}>{r.order.order_number}</Link> : "-"}</td><td className="pr-3">{r.produto}{r.corte_mm ? ` · C/${r.corte_mm}` : ""}</td><td className="pr-3">{qty(r.metros)}</td><td className="pr-3">{qty(r.kg)}</td><td className="text-ink/70">{RES_LABEL[r.status] ?? r.status}</td></tr>)}</tbody></table></div>
    </section>}
    <section className="card p-5"><h2 className="text-lg font-semibold">Movimentações</h2>
      {movs.length === 0 ? <p className="mt-2 text-sm text-ink/60">Nenhuma movimentação ainda.</p> :
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="text-[11px] text-ink/45"><tr><th className="py-2 pr-3">Quando</th><th className="pr-3">Tipo</th><th className="pr-3">Quantidade</th><th className="pr-3">Pedido / OP</th><th className="pr-3">Quem</th><th>Observação</th></tr></thead>
        <tbody className="divide-y">{movs.map(x => {
          const sign = ["entrada", "devolucao"].includes(x.movement_type) || (x.movement_type === "ajuste" && Number(x.quantity) > 0) ? "+" : "−";
          return <tr key={x.id}><td className="py-2 pr-3 whitespace-nowrap">{shortDate(x.created_at)}</td><td className="pr-3">{MOV_LABEL[x.movement_type] ?? x.movement_type}{x.reverses_movement_id ? " (estorno)" : ""}</td>
            <td className={`pr-3 font-semibold ${sign === "+" ? "text-emerald-700" : "text-red-700"}`}>{sign}{qty(Math.abs(Number(x.quantity)))} {m.unit}{x.location?.name && locais.length > 1 ? <span className="block text-xs font-normal text-ink/55">{x.location.name}</span> : null}</td>
            <td className="pr-3">{x.order ? <Link className="underline" href={`/pedidos/${x.order.id}`}>{x.order.order_number}</Link> : "-"}{x.production_order ? <Link className="block text-xs underline" href={`/producao/${x.production_order.id}`}>{x.production_order.production_number}</Link> : null}</td>
            <td className="pr-3">{x.author?.full_name ?? (x.movement_type === "baixa_producao" ? "Fábrica (QR)" : "-")}</td><td className="text-ink/70">{x.notes ?? ""}</td></tr>;
        })}</tbody></table></div>}
    </section>
  </div>;
}
