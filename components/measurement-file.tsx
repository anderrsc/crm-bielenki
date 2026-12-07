import Link from "next/link";
import { OriginBack } from "@/components/origin-memory";
import { notFound } from "next/navigation";
import { Camera, Printer, Trash2 } from "lucide-react";
import { addMeasurementPhotos, changeMeasurementStep, removeMeasurementPhoto, saveMeasurement } from "@/app/(crm)/measurement-actions";
import { SubmitButton } from "@/components/submit-button";
import { SitePicker, type PickerSite } from "@/components/site-picker";
import { isLate, measureDate, measureTime, measureWhen, SERVICE_TYPES, stageLabel, type MeasureRow } from "@/lib/measurements";
import { getRequestClient } from "@/lib/supabase/server";
import { shortDate } from "@/lib/utils";

/** Ficha da medição: tudo da visita num lugar só. */
export async function MeasurementFile({ id, error, ok }: { id: string; error?: string; ok?: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getRequestClient();
  const [board, extra, photos, people] = await Promise.all([
    db.from("v_measurements_board").select("*").eq("id", id).maybeSingle(),
    db.from("measurements").select("sketch_notes").eq("id", id).maybeSingle(),
    db.from("measurement_photos").select("id,original_name,created_at").eq("measurement_id", id).order("created_at"),
    db.from("profiles").select("id,full_name").eq("status", "ativo").order("full_name"),
  ]);
  if (!board.data) notFound();
  const row = board.data as unknown as MeasureRow;
  const sites = row.client_id ? ((await db.from("client_sites").select("id,client_id,name,address,neighborhood,city,location_url").eq("client_id", row.client_id).order("name")).data ?? []) as PickerSite[] : [];
  const openCheck = !!row.check_id && ["pendente", "agendada"].includes(String(row.check_status));
  const hidden = <input type="hidden" name="measurement_id" value={row.id} />;
  const shots = (photos.data ?? []) as { id: string; original_name: string }[];

  return <div className="mx-auto max-w-4xl space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <OriginBack href="/medicoes" label="Medições" />
      <Link href={`/medicoes/${row.id}/ficha`} className="button-ghost"><Printer size={16} />Folha com QR code</Link>
    </div>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {ok && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{ok}</p>}

    <header className="card p-5">
      <p className="text-xs text-ink/50">{row.measurement_number} · {row.check_id ? "Conferência de medidas do pedido" : "Medição"}</p>
      <h1 className="mt-1 text-2xl font-semibold">{row.client_name}</h1>
      <p className="mt-1 text-sm text-ink/65"><b>{stageLabel(row.stage)}</b> · {measureWhen(row.scheduled_at)}{isLate(row) ? " (atrasada)" : ""}</p>
      {row.scheduled_by_name && <p className="text-xs text-ink/50">Agendado por {row.scheduled_by_name}{row.scheduled_set_at ? ` em ${shortDate(row.scheduled_set_at)}` : ""}</p>}
      {row.event_title && <p className="text-xs text-ink/50">Na Agenda: {row.event_title}</p>}
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        {row.phone && <a className="button-ghost" href={`https://wa.me/55${row.phone.replace(/\D/g, "").replace(/^55(?=\d{10,})/, "")}`} target="_blank" rel="noreferrer">WhatsApp {row.phone}</a>}
        {(row.address || row.neighborhood) && <a className="button-ghost" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([row.address, row.neighborhood, row.city].filter(Boolean).join(", "))}`} target="_blank" rel="noreferrer">Abrir no mapa</a>}
        {row.client_id && <Link className="button-ghost" href={`/clientes/${row.client_id}`}>Cliente</Link>}
        {row.order_id && <Link className="button-ghost" href={`/pedidos/${row.order_id}`}>Pedido {row.order_number}</Link>}
        {row.quote_id && <Link className="button-ghost" href={`/orcamentos/${row.quote_id}`}>Orçamento</Link>}
        {!row.order_id && !row.quote_id && <><Link className="button-ghost" href="/orcamentos/calhas">Fazer orçamento de calhas</Link><Link className="button-ghost" href="/orcamentos/esquadrias">De esquadrias</Link></>}
      </div>
    </header>

    <section className="card space-y-3 p-5" aria-label="Andamento">
      <h2 className="font-semibold">Andamento</h2>
      {row.status === "cancelado" || row.status === "medicao_concluida" && !openCheck
        ? <form action={changeMeasurementStep}>{hidden}<p className="mb-2 text-sm text-ink/60">{row.status === "cancelado" ? "Medição cancelada." : `Medida feita${row.completed_at ? ` em ${shortDate(row.completed_at)}` : ""}.`}</p>{!row.check_id && <button name="step" value="reabrir" className="button-ghost">Reabrir</button>}</form>
        : openCheck
          ? <form action={changeMeasurementStep} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">{hidden}<input type="hidden" name="step" value="feita" />
              <select className="field" name="result" required defaultValue="" aria-label="Resultado da conferência"><option value="">Resultado da conferência…</option><option value="conferidas">Medidas conferidas</option><option value="alteradas">Medidas mudaram (validar)</option><option value="revisar_orcamento">Revisar o orçamento</option><option value="nova_visita">Precisa de nova visita</option></select>
              <input className="field" name="result_notes" maxLength={2000} placeholder="Observação do resultado" aria-label="Observação do resultado" />
              <SubmitButton className="button">Registrar</SubmitButton></form>
          : <form action={changeMeasurementStep} className="flex flex-wrap gap-2">{hidden}
              {row.status !== "em_medicao" && <button name="step" value="iniciar" className="button-ghost">Estou medindo</button>}
              <button name="step" value="feita" className="button">Medida feita</button>
              <button name="step" value="cancelar" className="button-ghost text-red-700">Cancelar medição</button></form>}
    </section>

    <form action={saveMeasurement} data-warn-unsaved className="card grid gap-4 p-5 sm:grid-cols-2">{hidden}
      <h2 className="font-semibold sm:col-span-2">Dados da visita</h2>
      <label className="block"><span className="label">Dia</span><input className="field" type="date" name="date" defaultValue={row.scheduled_at ? measureDate(row.scheduled_at) : ""} /></label>
      <label className="block"><span className="label">Horário</span><input className="field" type="time" name="time" defaultValue={row.scheduled_at ? measureTime(row.scheduled_at) : ""} /></label>
      <label className="block"><span className="label">Medidor</span><select className="field" name="responsible_id" defaultValue={row.responsible_id ?? ""}><option value="">Sem medidor</option>{((people.data ?? []) as { id: string; full_name: string }[]).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
      <label className="block"><span className="label">Calhas ou esquadrias</span><select className="field" name="service_kind" defaultValue={row.service_kind ?? ""}><option value="">A definir</option><option value="calhas">Calhas</option><option value="esquadrias">Esquadrias</option></select></label>
      <label className="block"><span className="label">Tipo de serviço</span><input className="field" name="service_type" list="tipos-servico" maxLength={120} defaultValue={row.service_type ?? ""} placeholder="Escolha ou digite" /><datalist id="tipos-servico">{SERVICE_TYPES.map((t) => <option key={t} value={t} />)}</datalist></label>
      <label className="block"><span className="label">Telefone</span><input className="field" name="phone" maxLength={40} defaultValue={row.phone ?? ""} /></label>
      <SitePicker sites={sites} clientId={row.client_id ?? undefined} />
      <label className="block"><span className="label">Bairro</span><input className="field" name="neighborhood" maxLength={120} defaultValue={row.neighborhood ?? ""} /></label>
      <label className="block"><span className="label">Endereço</span><input className="field" name="address" maxLength={500} defaultValue={row.address ?? ""} /></label>
      <label className="block sm:col-span-2"><span className="label">Observações (o que o medidor precisa saber)</span><textarea className="field min-h-24" name="notes" maxLength={4000} defaultValue={row.notes ?? ""} /></label>
      <label className="block sm:col-span-2"><span className="label">Medidas anotadas no local</span><textarea className="field min-h-28" name="sketch_notes" maxLength={4000} defaultValue={(extra.data as { sketch_notes: string | null } | null)?.sketch_notes ?? ""} /></label>
      <div className="sm:col-span-2"><SubmitButton className="button">Salvar medição</SubmitButton></div>
    </form>

    <section id="fotos" className="card space-y-3 p-5" aria-label="Fotos do local">
      <h2 className="flex items-center gap-2 font-semibold"><Camera size={17} />Fotos do local</h2>
      {shots.length ? <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">{shots.map((p) => <li key={p.id} className="space-y-1">
        <a href={`/api/medicoes/foto/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/medicoes/foto/${p.id}`} alt={p.original_name} loading="lazy" className="aspect-square w-full rounded-xl border object-cover" /></a>
        <form action={removeMeasurementPhoto}>{hidden}<input type="hidden" name="photo_id" value={p.id} /><button className="flex items-center gap-1 text-xs text-red-700"><Trash2 size={12} />Remover</button></form>
      </li>)}</ul> : <p className="text-sm text-ink/50">Nenhuma foto ainda.</p>}
      <form action={addMeasurementPhotos} className="flex flex-wrap items-end gap-2">{hidden}
        <label className="min-w-0 flex-1"><span className="label">Tirar ou escolher fotos (até 6)</span><input className="field p-2 text-xs" type="file" name="photos" accept="image/*" multiple required /></label>
        <SubmitButton className="button">Enviar fotos</SubmitButton></form>
    </section>
  </div>;
}
