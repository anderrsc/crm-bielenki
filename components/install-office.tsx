/* eslint-disable @next/next/no-img-element */
import { SubmitButton } from "@/components/submit-button";
import { OsMediaUpload } from "@/components/os-media-upload";
import { changeInstallLink, handoverPickup, removeOsMedia, resolveFactoryIssue, setOsPriority } from "@/app/(crm)/factory-os-actions";
import type { InstallOfficeData } from "@/lib/install-office";
import { ISSUE_KINDS, phaseName } from "@/lib/factory-os";
import { INSTALL_EVENTS, PRIORITIES, when } from "@/lib/install-os";
import { money } from "@/lib/utils";

/** Instalação, retirada ou manutenção na tela do escritório. */
export function InstallOffice({ data, back }: { data: InstallOfficeData; back: string }) {
  const { state, link, events, office, canUpdate } = data;
  const orderId = state.order_id ?? undefined, serviceId = state.service_id ?? undefined;
  const split = state.phases.length > 1;
  const pickup = Boolean(state.factory?.sheet.pickup);
  const handed = state.phases[0]?.done;
  const target = <><input type="hidden" name="order_id" value={orderId ?? ""} /><input type="hidden" name="service_id" value={serviceId ?? ""} /><input type="hidden" name="_back" value={back} /></>;
  return <>
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">{pickup ? "Retirada na empresa" : state.type === "servico" ? "Execução pelo QR" : "Instalação"}</h2>
      {orderId && canUpdate && <form action={setOsPriority} className="flex flex-wrap items-end gap-2">{target}
        <label><span className="label">Prioridade</span><select name="priority" className="field" defaultValue={state.priority}>{(["normal", "alta", "urgente"] as const).map(p => <option key={p} value={p}>{PRIORITIES[p]}</option>)}</select></label>
        <SubmitButton className="button-ghost">Salvar prioridade</SubmitButton></form>}
      {pickup ? handed ? <p className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">Retirado por {state.phases[0].done_by}{state.phases[0].done_at ? ` · ${when(state.phases[0].done_at)}` : ""}</p>
        : office && canUpdate ? <form action={handoverPickup} className="space-y-3 rounded-xl border border-sand p-3">{target}
          {data.balance !== null && <p className={`text-sm font-semibold ${data.balance > 0 ? "text-amber-800" : "text-emerald-800"}`}>{data.balance > 0 ? `Saldo em aberto: ${money(data.balance)}. Pode liberar; o saldo fica registrado.` : "Pagamento em dia."}</p>}
          <label className="block"><span className="label">Quem retirou</span><input name="received_by" required minLength={2} maxLength={80} className="field w-full" /></label>
          <label className="block"><span className="label">Observação (opcional)</span><input name="note" maxLength={500} className="field w-full" /></label>
          <SubmitButton className="button">Conferi o pagamento: liberar retirada</SubmitButton>
        </form> : <p className="text-sm text-ink/60">O escritório libera a retirada.</p>
        : <ul className="space-y-2">{state.phases.map(p => <li key={p.phase} className="rounded-xl border border-sand p-3 text-sm">
          {split && <p className="font-semibold">{phaseName(p.phase, true)}</p>}
          <p className="font-semibold">{p.done ? `Concluído por ${p.done_by}` : p.started ? `Equipe a caminho: ${p.started_by}` : p.scheduled_for ? `Agendado para ${when(p.scheduled_for)} por ${p.scheduled_by}` : p.failed ? `Não concluído: ${p.fail_reason}${p.fail_note ? ` — ${p.fail_note}` : ""}` : p.checked ? `Conferido por ${p.checked_by}` : p.ready ? "Aguardando a equipe" : "Aguardando a fábrica"}</p>
          {(p.checked_at || p.started_at || p.done_at || p.failed_at) && <p className="text-ink/60">{[p.checked_at && `Conferência ${when(p.checked_at)}`, p.started_at && `Saída ${when(p.started_at)}`, p.done_at && `Conclusão ${when(p.done_at)}`, p.failed_at && `Não concluído ${when(p.failed_at)}`].filter(Boolean).join(" · ")}</p>}
        </li>)}</ul>}
    </section>

    {serviceId && state.issues.length > 0 && <section className="card space-y-2 p-5"><h2 className="font-semibold">Problemas relatados</h2>
      {state.issues.map(i => <div key={i.id} className={`rounded-xl border p-3 text-sm ${i.resolved ? "border-sand opacity-60" : "border-red-200 bg-red-50/50"}`}>
        <p className="font-semibold">{ISSUE_KINDS[i.kind]}</p><p>{i.description}</p><p className="text-xs text-ink/60">{i.worker} · {when(i.created_at)}</p>
        <div className="mt-2 flex flex-wrap gap-2">{(data.issuePhotos[i.id] ?? []).map(u => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Foto do problema" className="h-24 w-24 rounded-lg object-cover" /></a>)}</div>
        {!i.resolved && canUpdate && <form action={resolveFactoryIssue} className="mt-2"><input type="hidden" name="issue_id" value={i.id} /><input type="hidden" name="_back" value={back} /><SubmitButton className="button-ghost">Marcar como resolvido</SubmitButton></form>}
      </div>)}</section>}

    <section className="card space-y-3 p-5"><h2 className="font-semibold">Fotos, vídeos e PDFs para a equipe</h2>
      {state.media.length > 0 && <div className="flex flex-wrap gap-3">{state.media.map(m => <div key={m.id} className="w-32 space-y-1">
        {m.url && (m.type === "application/pdf" ? <a href={m.url} target="_blank" rel="noreferrer" className="button-ghost h-32 w-32 justify-center text-center">Abrir PDF</a> : m.type.startsWith("video/") ?<video src={m.url} controls preload="metadata" className="h-32 w-32 rounded-lg object-cover" /> : <a href={m.url} target="_blank" rel="noreferrer"><img src={m.url} alt={m.name} className="h-32 w-32 rounded-lg object-cover" /></a>)}
        <p className="truncate text-xs">{m.name}</p>
        {office && <form action={removeOsMedia}><input type="hidden" name="media_id" value={m.id} /><input type="hidden" name="_back" value={back} /><SubmitButton className="text-xs font-semibold text-red-700 underline">Remover</SubmitButton></form>}
      </div>)}</div>}
      {office ? <OsMediaUpload companyId={state.company_id} orderId={orderId} serviceId={serviceId} /> : <p className="text-sm text-ink/60">Somente o escritório adiciona arquivos.</p>}
    </section>

    {!pickup && <section className="card p-5"><h2 className="font-semibold">QR code {state.type === "servico" ? "deste serviço" : "da instalação"}</h2>
      {link ? <div className="mt-2 flex flex-wrap items-center gap-4"><img src={link.image} alt="QR code da instalação" width={140} height={140} /><div className="min-w-0 flex-1 text-sm"><a href={link.url} target="_blank" rel="noreferrer" className="break-all font-semibold underline">{link.url}</a><p className="mt-1 text-ink/60">Abre sem login. Expira 7 dias depois de concluído.</p></div></div>
        : <p className="mt-2 text-sm text-ink/60">Sem link ativo. Ele é criado ao imprimir a OS.</p>}
      {canUpdate && <div className="mt-3 flex flex-wrap gap-2">
        <form action={changeInstallLink}>{target}<SubmitButton className="button-ghost">{link ? "Gerar novo link (cancela o antigo)" : "Gerar link"}</SubmitButton></form>
        {link && <form action={changeInstallLink}>{target}<input type="hidden" name="cancel" value="1" /><SubmitButton className="button-ghost">Cancelar link</SubmitButton></form>}
      </div>}
    </section>}

    {events.length > 0 && <section className="card p-5"><h2 className="font-semibold">Horários e registros da equipe</h2>
      <ul className="mt-2 divide-y divide-sand text-sm">{events.map(e => <li key={e.id} className="py-2">
        <p>{when(e.created_at)} · <b>{INSTALL_EVENTS[e.step] ?? e.step}</b>{split ? ` (fase ${e.phase})` : ""} · {String(e.details.retirado_por ?? e.worker_name ?? "")}</p>
        {Boolean(e.details.motivo || e.details.observacao) && <p className="text-ink/70">{[e.details.motivo, e.details.observacao].filter(Boolean).join(" — ")}</p>}
        {e.files.length > 0 && <div className="mt-1 flex flex-wrap gap-2">{e.files.map(f => f.video ? <video key={f.url} src={f.url} controls preload="metadata" className="h-28 rounded-lg" /> : <a key={f.url} href={f.url} target="_blank" rel="noreferrer"><img src={f.url} alt="Foto enviada pela equipe" className="h-24 w-24 rounded-lg object-cover" /></a>)}</div>}
      </li>)}</ul></section>}
  </>;
}
