/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { getRequestClient } from "@/lib/supabase/server";
import { loadOrderOperation } from "@/lib/order-operation";
import { factoryQrUrl } from "@/lib/factory-os-link";
import { OrderOperationCard } from "@/components/order-operation-card";
import { SubmitButton } from "@/components/submit-button";
import { FactorySheetForm } from "@/components/factory-sheet-form";
import { InstallOffice } from "@/components/install-office";
import { loadInstallOffice } from "@/lib/install-office";
import { changeQrLink, releaseFactoryPhase, resolveFactoryIssue } from "@/app/(crm)/factory-os-actions";
import { EVENT_LABELS, ISSUE_KINDS, brDate, phaseName, type FactoryState } from "@/lib/factory-os";

export const metadata = { title: "OS da fábrica — Marquinhos" };
const when = (v: string | null) => (v ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v)) : "");

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getRequestClient();
  const { data, error } = await db.rpc("factory_order_state", { p_order_id: id });
  if (error || !data) return <p role="alert" className="card mx-auto max-w-xl p-6">{error && /factory_order_state|function/.test(error.message) ? "Falta aplicar a atualização do banco 20261202090000_os_qr_fabrica.sql." : "Pedido não encontrado ou sem permissão."}</p>;
  const state = data as FactoryState;
  const [colors, canUpdate, canRelease, link, events, operation] = await Promise.all([
    db.from("paint_colors").select("id,name,ral,active").order("name"),
    db.rpc("has_table_access", { resource: "orders", action: "update" }),
    db.rpc("has_table_access", { resource: "cut_release", action: "update" }),
    db.from("os_qr_links").select("token").eq("order_id", id).eq("kind", "fabrica").is("revoked_at", null).maybeSingle(),
    db.from("factory_events").select("id,phase,step,worker_name,created_at").eq("order_id", id).order("created_at", { ascending: false }).limit(40),
    loadOrderOperation(db, id).catch(() => null),
  ]);
  const install = await loadInstallOffice(db, { orderId: id, saleId: state.order.sale_id });
  const photoPaths = state.issues.flatMap(i => i.photos);
  const signed = photoPaths.length ? (await db.storage.from("factory-photos").createSignedUrls(photoPaths, 1800)).data ?? [] : [];
  const photoUrl = new Map(signed.map(s => [s.path, s.signedUrl]));
  const url = link.data?.token ? factoryQrUrl(String(link.data.token)) : null;
  const qrImage = url ? await QRCode.toDataURL(url, { margin: 1, width: 240 }) : null;
  const here = `/ordens-servico/fabrica/${id}`;
  const split = state.sheet.split_phases;
  // Pedido no fluxo novo: o corte da fase 1 sai pelo quadro de medidas.
  const inMeasureFlow = Boolean(state.order.op_stage && state.order.op_stage !== "liberado_corte");

  return <div className="mx-auto max-w-4xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">OS da fábrica</p><h1 className="text-2xl font-semibold">{state.order.number} · {state.client.name}</h1></div>
      <div className="flex flex-wrap gap-2"><Link href="/ordens-servico/fabrica" className="button-ghost">Painel</Link><Link href={`/vendas/${state.order.sale_id}`} className="button-ghost">Ver venda</Link><Link href={`/vendas/${state.order.sale_id}/os`} className="button">Imprimir as OS</Link></div>
    </header>
    {search.erro && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{search.erro.slice(0, 300)}</p>}
    {search.ok && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{search.ok.slice(0, 200)}</p>}
    {state.missing.length > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Para autorizar o corte falta informar: <b>{state.missing.join(", ")}</b>.</p>}

    {state.issues.length > 0 && <section className="card space-y-3 p-5"><h2 className="font-semibold">Problemas relatados</h2>
      {state.issues.map(i => <div key={i.id} className={`rounded-xl border p-3 ${i.resolved_at ? "border-sand opacity-60" : "border-red-200 bg-red-50/50"}`}>
        <p className="font-semibold">{ISSUE_KINDS[i.kind]} {split && `· ${phaseName(i.phase, true)}`}</p>
        <p className="text-sm">{i.description}</p>
        <p className="text-xs text-ink/60">{i.worker} · {when(i.created_at)}{i.resolved_at ? ` · resolvido ${when(i.resolved_at)}` : ""}</p>
        {i.photos.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{i.photos.map(p => photoUrl.get(p) ? <a key={p} href={photoUrl.get(p)!} target="_blank" rel="noreferrer"><img src={photoUrl.get(p)!} alt="Foto do problema" className="h-24 w-24 rounded-lg object-cover" /></a> : null)}</div>}
        {!i.resolved_at && canUpdate.data === true && <form action={resolveFactoryIssue} className="mt-2"><input type="hidden" name="issue_id" value={i.id} /><input type="hidden" name="_back" value={here} /><SubmitButton className="button-ghost">Marcar como resolvido</SubmitButton></form>}
      </div>)}
    </section>}

    <FactorySheetForm state={state} colors={(colors.data ?? []).filter(c => c.active || c.id === state.sheet.paint_color_id)} canEdit={canUpdate.data === true} back={here} />

    {inMeasureFlow && operation && <OrderOperationCard op={operation.op} people={operation.people} canUpdate={operation.canUpdate} isManager={operation.isManager} back={here} />}

    <section className="card space-y-3 p-5"><h2 className="font-semibold">Etapas</h2>
      {state.phases.map(p => <div key={p.phase} className="rounded-xl border border-sand p-3">
        {split && <p className="font-semibold">{phaseName(p.phase, true)}</p>}
        <ul className="mt-1 text-sm">
          <li>Corte autorizado: {p.cut_at ? `${when(p.cut_at)} · ${p.cut_by ?? ""}` : "—"}</li>
          <li>Dobradas e conferidas: {p.checked_at ? `${when(p.checked_at)} · ${p.checked_by}` : "—"}</li>
          {p.needs_paint && <li>Pintura: {p.paint_sent_at ? `foi ${when(p.paint_sent_at)} · ${p.paint_sent_by} · prevista ${brDate(p.paint_due)}` : "—"}{p.paint_back_at ? ` · voltou ${when(p.paint_back_at)} · ${p.paint_back_by}` : ""}</li>}
          <li>Etapas internas finalizadas: {p.finished_at ? `${when(p.finished_at)} · ${p.finished_by}` : "—"}</li>
        </ul>
        {!p.cut_at && !(p.phase === 1 && inMeasureFlow) && (canRelease.data === true
          ? <form action={releaseFactoryPhase} className="mt-2"><input type="hidden" name="order_id" value={id} /><input type="hidden" name="phase" value={p.phase} /><input type="hidden" name="_back" value={here} /><SubmitButton className="button">Autorizar corte{split ? ` da fase ${p.phase}` : ""}</SubmitButton></form>
          : <p className="mt-2 text-sm text-ink/60">Somente quem tem a permissão “Autorizar corte” libera esta etapa.</p>)}
        {!p.cut_at && p.phase === 1 && inMeasureFlow && <p className="mt-2 text-sm text-ink/60">Libere pelo quadro de medidas e corte acima.</p>}
      </div>)}
    </section>

    <section className="card p-5"><h2 className="font-semibold">QR code da fábrica</h2>
      {url && qrImage ? <div className="mt-2 flex flex-wrap items-center gap-4"><img src={qrImage} alt="QR code da OS da fábrica" width={140} height={140} /><div className="min-w-0 flex-1 text-sm"><a href={url} target="_blank" rel="noreferrer" className="break-all font-semibold underline">{url}</a><p className="mt-1 text-ink/60">Abre sem login. Expira 7 dias depois da instalação concluída.</p></div></div>
        : <p className="mt-2 text-sm text-ink/60">Sem link ativo. Ele é criado ao imprimir a OS.</p>}
      {canUpdate.data === true && <div className="mt-3 flex flex-wrap gap-2">
        <form action={changeQrLink}><input type="hidden" name="order_id" value={id} /><input type="hidden" name="_back" value={here} /><SubmitButton className="button-ghost">Gerar novo link</SubmitButton></form>
        {url && <form action={changeQrLink}><input type="hidden" name="order_id" value={id} /><input type="hidden" name="cancel" value="1" /><input type="hidden" name="_back" value={here} /><SubmitButton className="button-ghost">Cancelar link</SubmitButton></form>}
      </div>}
    </section>

    {install && <InstallOffice data={install} back={here} />}

    <section className="card p-5"><h2 className="font-semibold">Histórico da fábrica</h2>
      <ul className="mt-2 divide-y divide-sand text-sm">{(events.data ?? []).map(e => <li key={e.id} className="py-2">{when(e.created_at)} · {EVENT_LABELS[e.step] ?? e.step}{split ? ` (fase ${e.phase})` : ""}{e.worker_name ? ` · ${e.worker_name}` : ""}</li>)}
        {!events.data?.length && <li className="py-2 text-ink/60">Nada registrado ainda.</li>}</ul>
    </section>
  </div>;
}
