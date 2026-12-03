"use client";
import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { AuthorSignature } from "./brand-logo";
import { KIND_LABEL, measureWhen, type MeasureRow } from "@/lib/measurements";

/** Folha da medida impressa: dados da visita, espaço para anotar e o QR que abre a ficha no celular. */
export function MeasurementSheet({ row, qr, company }: { row: MeasureRow; qr: string; company: string }) {
  const field = (label: string, value?: string | null) => <div className="measure-card"><p className="measure-card-label">{label}</p>{value ? <p className="measure-card-value">{value}</p> : <div className="measure-card-line" />}</div>;
  return <div className="mx-auto max-w-[210mm]">
    <div className="no-print mb-4 flex justify-between gap-2">
      <Link href={`/medicoes/${row.id}`} className="button-ghost"><ArrowLeft size={16} />Voltar à ficha</Link>
      <button type="button" className="button" onClick={() => window.print()}><Printer size={16} />Imprimir</button>
    </div>
    <article className="measure-sheet print-sheet bg-white text-black shadow-md" style={{ "--measure-primary": "var(--red-500)" } as React.CSSProperties}>
      <header className="flex items-center justify-between gap-4">
        <div><img alt={company} src="/brand/marquinhos-logo.svg" className="measure-logo-img" />
          <h1 className="mt-2 text-lg font-bold">Folha de medida · {row.measurement_number}</h1>
          <p className="text-sm">{row.check_id ? `Conferência do pedido ${row.order_number ?? ""}` : "Medição"} · {row.service_kind ? KIND_LABEL[row.service_kind] : "Calhas / Esquadrias"}</p></div>
        <figure className="shrink-0 text-center"><img src={qr} alt="QR code da medição" width={120} height={120} /><figcaption className="text-[10px]">Leia para abrir a ficha</figcaption></figure>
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
