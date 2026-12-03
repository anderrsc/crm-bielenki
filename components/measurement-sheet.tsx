"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { AuthorSignature } from "./brand-logo";
import { confirmAction } from "@/components/ui-feedback/confirm";
import { createClient } from "@/lib/supabase/client";
import { KIND_LABEL, measureWhen, type MeasureRow } from "@/lib/measurements";

/** Folha da medida impressa: dados da visita, espaço para anotar e o QR que abre a folha no celular, sem login. */
export function MeasurementSheet({ row, qr, company }: { row: MeasureRow; qr: string | null; company: string }) {
  const router = useRouter();
  const revoke = () => { void confirmAction({ message: "Cancelar o QR? As folhas já impressas param de abrir e um QR novo é criado.", confirmLabel: "Cancelar o QR" }).then(async ok => { if (!ok) return; await createClient().rpc("sheet_qr_measure_revoke", { p_measurement_id: row.id }); router.refresh(); }); };
  const field = (label: string, value?: string | null) => <div className="measure-card"><p className="measure-card-label">{label}</p>{value ? <p className="measure-card-value">{value}</p> : <div className="measure-card-line" />}</div>;
  return <div className="mx-auto max-w-[210mm]">
    <div className="no-print mb-4 flex justify-between gap-2">
      <Link href={`/medicoes/${row.id}`} className="button-ghost"><ArrowLeft size={16} />Voltar à ficha</Link>
      <button type="button" className="button" onClick={() => window.print()}><Printer size={16} />Imprimir</button>
    </div>
    {qr ? <p className="no-print mb-4 text-sm text-ink/60">O QR abre sem login e pede só o nome. Vale 90 dias. <button type="button" className="font-semibold underline" onClick={revoke}>Cancelar o QR</button></p>
      : <p role="alert" className="no-print mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Não foi possível criar o QR. Atualize a página antes de imprimir.</p>}
    <article className="measure-sheet print-sheet bg-white text-black shadow-md" style={{ "--measure-primary": "var(--red-500)" } as React.CSSProperties}>
      <header className="flex items-center justify-between gap-4">
        <div><img alt={company} src="/brand/marquinhos-logo.svg" className="measure-logo-img" />
          <h1 className="mt-2 text-lg font-bold">Folha de medida · {row.measurement_number}</h1>
          <p className="text-sm">{row.check_id ? `Conferência do pedido ${row.order_number ?? ""}` : "Medição"} · {row.service_kind ? KIND_LABEL[row.service_kind] : "Calhas / Esquadrias"}</p></div>
        {qr && <figure className="shrink-0 text-center"><img src={qr} alt="QR code da medição" width={120} height={120} /><figcaption className="text-[10px]">Leia para abrir a ficha</figcaption></figure>}
      </header>
      <div className="measure-red-line" />
      <section className="measure-grid measure-grid-4">{field("CLIENTE", row.client_name)}{field("TELEFONE / WHATSAPP", row.phone)}{field("BAIRRO", row.neighborhood)}{field("CIDADE", row.city)}</section>
      <section className="measure-grid measure-grid-4">{field("ENDEREÇO", row.address)}{field("DIA E HORÁRIO", row.scheduled_at ? measureWhen(row.scheduled_at) : null)}{field("MEDIDOR", row.responsible_name)}{field("TIPO DE SERVIÇO", row.service_type)}</section>
      <section className="measure-card"><p className="measure-card-label">OBSERVAÇÕES</p><p className="measure-card-value whitespace-pre-wrap">{row.notes || " "}</p></section>
      <section className="measure-lines" aria-label="Área para medidas" />
      <div className="measure-credit"><AuthorSignature /></div>
    </article>
  </div>;
}
