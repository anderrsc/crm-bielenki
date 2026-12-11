import Link from "next/link";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { PrintButton } from "@/components/print-button";
import { qty } from "@/lib/factory-os";
import type { ProductionOrderSheetData as Data } from "@/lib/production-order-sheet";

const day = (v: string | null) => (v ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(v.length === 10 ? `${v}T12:00:00` : v)) : null);
const num = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: digits }));
const STATUS: Record<string, string> = { ativa: "Reservado", consumida: "Cortado", liberada: "Liberado", sem_material: "Sem bobina" };

/** OP impressa (CRM-008): tudo que a fábrica precisa numa folha A4, sem preço. */
export function ProductionOrderSheet({ data }: { data: Data }) {
  const windowItems = data.esquadrias && data.items.some(i => i.parts);
  return <main className="op-page">
    <style>{OP_CSS}</style>
    <div className="op-toolbar no-print">
      <Link href={`/producao/${data.id}`} className="button-ghost"><ArrowLeft className="h-4 w-4" />Voltar à produção</Link>
      <Link href={`/pedidos/${data.orderId}`} className="button-ghost"><ClipboardList className="h-4 w-4" />Abrir o pedido</Link>
      <PrintButton />
    </div>
    <article className="op-sheet print-sheet" data-testid="op-sheet">
      <header className="op-head">
        <img src="/brand/marquinhos-logo.svg" alt="Marquinhos" className="op-logo" />
        <div className="op-title">
          <small>ORDEM DE PRODUÇÃO · {data.esquadrias ? "ESQUADRIAS" : "CALHAS"}</small>
          <b data-testid="op-number">{data.number}</b>
          <small>Pedido {data.orderNumber}{data.saleNumber ? ` · Venda ${data.saleNumber}` : ""}{data.wvetroNumber ? ` · W.Vetro ${data.wvetroNumber}` : ""}</small>
        </div>
      </header>

      <section className="op-grid">
        <div><p className="op-label">Cliente</p><p className="op-strong">{data.client.name}</p>{data.client.phone && <p>{data.client.phone}</p>}</div>
        <div><p className="op-label">{data.pickup ? "Retirada na empresa · endereço do cliente" : "Obra / endereço"}</p><p>{data.client.address || "—"}</p></div>
        <div className="op-deadline"><p className="op-label">Prazo de produção</p><p className="op-strong" data-testid="op-deadline">{day(data.deadline) ?? "Não definido"}</p>{data.deadlineText && <small>Instalação: {data.deadlineText}</small>}</div>
        <div><p className="op-label">Responsável</p><p className="op-strong">{data.responsible ?? "______________________"}</p>{data.measurer && <small>Medido por {data.measurer}</small>}</div>
      </section>

      <section className="op-block">
        <h2>Itens</h2>
        {windowItems ? <table className="op-table">
          <thead><tr><th>Qtd</th><th>Item</th><th>Linha</th><th>Medidas</th><th>Vidro</th><th>Acessórios</th><th>Cor</th></tr></thead>
          <tbody>{data.items.map((i, k) => <tr key={k}><td className="op-q">{qty(i.quantity)}{i.unit && i.unit !== "un" ? ` ${i.unit}` : ""}</td><td>{i.product}</td>
            {i.parts ? i.parts.map((p, n) => <td key={n}>{p}</td>) : <td colSpan={5}>{i.description}</td>}</tr>)}</tbody>
        </table> : <table className="op-table">
          <thead><tr><th>Qtd</th><th>Item</th><th>Descrição (medidas, cor, material)</th></tr></thead>
          <tbody>{data.items.map((i, k) => <tr key={k}><td className="op-q">{qty(i.quantity)} {i.unit ?? ""}</td><td>{i.product}</td><td>{(i.description ?? "").replace(/\s*\|\s*/g, " · ")}</td></tr>)}</tbody>
        </table>}
        {!data.items.length && <p className="op-empty">Pedido sem itens.</p>}
      </section>

      {data.specs.length > 0 && <section className="op-block op-specs">
        {data.specs.map(s => <p key={s.label}><span className="op-label">{s.label}</span> {s.value}</p>)}
      </section>}

      {!data.esquadrias && <section className="op-block" data-testid="op-cuts">
        <h2>Plano de corte</h2>
        {data.cuts.length ? <table className="op-table">
          <thead><tr><th>Peça</th><th>Esp.</th><th>Corte</th><th>Cor</th><th>Peças × m</th><th>Total m</th><th>Bobina</th><th>kg</th><th>✓</th></tr></thead>
          <tbody>{data.cuts.map((c, k) => <tr key={k}><td>{c.product}</td><td>{c.thickness ?? "—"}</td><td>{c.cut ? `C/${c.cut}` : "—"}</td><td>{c.color ?? "—"}</td>
            <td>{qty(c.pieces)} × {num(c.length_m)}</td><td>{num(c.meters)}</td><td>{c.coil ?? (c.status ? STATUS[c.status] ?? c.status : "—")}</td><td>{num(c.kg, 3)}</td><td className="op-box" /></tr>)}</tbody>
        </table> : <p className="op-empty">Sem peças de calha no orçamento.</p>}
        {data.oneMm.length > 0 && <div className="op-onemm"><p className="op-label">Aproveitamento das bobinas de 1 mm</p>
          {data.oneMm.map((p, k) => <p key={k}>Bobina {p.coil_width_mm} mm · {num(p.coil_meters)} m: {p.cuts.map(c => `${c.strips} tira${c.strips === 1 ? "" : "s"} C/${c.cut_mm}`).join(" + ")}</p>)}
        </div>}
      </section>}

      {data.esquadrias && <section className="op-block" data-testid="op-profiles">
        <h2>Lista de perfis</h2>
        <p>Conforme o projeto {data.wvetroNumber ? <b>W.Vetro nº {data.wvetroNumber}</b> : "do W.Vetro"} (relatório de barras anexado a esta OP).</p>
        {[0, 1, 2].map(n => <div key={n} className="op-line" />)}
      </section>}

      <section className="op-block" data-testid="op-material">
        <h2>Material reservado</h2>
        {data.cuts.some(c => c.status) || data.otherReserved.length ? <table className="op-table">
          <thead><tr><th>Peça</th><th>Bobina</th><th>kg</th><th>Situação</th></tr></thead>
          <tbody>
            {data.cuts.filter(c => c.status).map((c, k) => <tr key={`c${k}`}><td>{c.product} C/{c.cut} · {c.thickness}</td><td>{c.coil ?? "—"}</td><td>{num(c.kg, 3)}</td><td>{STATUS[c.status!] ?? c.status}</td></tr>)}
            {data.otherReserved.map((r, k) => <tr key={`o${k}`}><td>{r.product} C/{r.cut_mm} · {num(r.thickness_mm)} mm</td><td>{r.coil ?? "—"}</td><td>{num(r.kg, 3)}</td><td>{STATUS[r.status ?? ""] ?? r.status ?? "—"}</td></tr>)}
          </tbody>
        </table> : <p className="op-empty">{data.esquadrias ? "Perfis e vidros conforme o W.Vetro." : "Nenhuma reserva de bobina para este pedido."}</p>}
      </section>

      <section className="op-block op-steps">
        <h2>Etapas</h2>
        <table className="op-table">
          <thead><tr><th>✓</th><th>Etapa</th><th>Data</th><th>Quem fez</th><th>Observação</th></tr></thead>
          <tbody>{data.steps.map(s => <tr key={s.number} className={s.doneAt ? "op-done" : ""}>
            <td className="op-box">{s.doneAt ? "✓" : ""}</td><td>{s.number}. {s.name}</td><td>{day(s.doneAt) ?? ""}</td><td>{s.by ?? ""}</td>
            <td>{s.notes ?? ""}{s.photos > 0 && <span className="op-photos"> {s.photos} foto{s.photos === 1 ? "" : "s"}</span>}</td>
          </tr>)}</tbody>
        </table>
        {data.steps.some(s => s.images.length) && <div className="op-gallery">
          {data.steps.flatMap(s => s.images.map((p, k) => <figure key={`${s.number}-${k}`}><img src={p.url} alt={p.caption ?? s.name} /><figcaption>{s.name}{p.caption ? ` · ${p.caption}` : ""}</figcaption></figure>))}
        </div>}
      </section>

      <footer className="op-foot">
        <div><p className="op-label">Observações da fábrica</p>{data.notes && <p>{data.notes}</p>}<div className="op-line" /><div className="op-line" /></div>
        {data.qr && <figure className="op-qr"><img src={data.qr} alt="QR da OS da fábrica" /><figcaption>Escaneie para marcar as etapas</figcaption></figure>}
      </footer>
    </article>
  </main>;
}

const OP_CSS = `
@page{size:A4 portrait;margin:10mm}
.op-page{min-height:100vh;background:#e9ece8;padding:16px;color:#111}
.op-toolbar{max-width:210mm;margin:0 auto 14px;display:flex;flex-wrap:wrap;gap:10px}
.op-sheet{box-sizing:border-box;max-width:210mm;margin:0 auto;background:#fff;padding:10mm;box-shadow:0 2px 12px rgba(0,0,0,.12);font:9pt/1.3 Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.op-sheet p{margin:0}
.op-sheet h2{break-after:avoid;page-break-after:avoid;font-size:9pt;text-transform:uppercase;letter-spacing:.06em;margin:0 0 1.5mm;border-bottom:.4mm solid #111;padding-bottom:.8mm}
.op-head{display:flex;justify-content:space-between;align-items:center;border-bottom:.6mm solid #111;padding-bottom:2mm;margin-bottom:3mm}
.op-logo{height:12mm;width:auto}
.op-title{display:flex;flex-direction:column;align-items:flex-end;text-align:right}
.op-title b{font-size:16pt;font-weight:800}
.op-title small{font-size:8pt;color:#444}
.op-label{font-size:7pt;text-transform:uppercase;letter-spacing:.05em;color:#555;font-weight:700}
.op-strong{font-weight:700;font-size:10pt}
.op-grid{display:grid;grid-template-columns:1fr 1fr;gap:2mm 5mm;margin-bottom:3mm}
.op-deadline{background:#f1f1f1;border-radius:1mm;padding:1mm 2mm}
.op-block{margin-bottom:3.5mm;break-inside:auto}
.op-table{width:100%;border-collapse:collapse}
.op-table th{text-align:left;font-size:7pt;text-transform:uppercase;color:#555;border-bottom:.3mm solid #999;padding:.6mm 1mm}
.op-table td{border-bottom:.1mm solid #ccc;padding:.8mm 1mm;vertical-align:top}
.op-table tr{break-inside:avoid}
.op-q{white-space:nowrap;font-weight:700}
.op-box{width:6mm;border:.3mm solid #777!important;text-align:center}
.op-done td{color:#333}
.op-photos{color:#555;font-style:italic}
.op-empty{color:#555;font-style:italic}
.op-specs{display:grid;grid-template-columns:1fr 1fr;gap:1mm 5mm}
.op-onemm{margin-top:2mm}
.op-line{border-bottom:.2mm solid #777;height:6mm}
.op-gallery{display:grid;grid-template-columns:repeat(4,1fr);gap:2mm;margin-top:2mm}
.op-gallery figure{margin:0;break-inside:avoid}
.op-gallery img{width:100%;height:32mm;object-fit:cover;border:.2mm solid #ccc}
.op-gallery figcaption{font-size:7pt;color:#444}
.op-foot{display:flex;gap:5mm;align-items:flex-end;break-inside:avoid}
.op-foot>div{flex:1}
.op-qr{margin:0;text-align:center;flex:0 0 28mm}
.op-qr img{width:28mm;height:28mm}
.op-qr figcaption{font-size:6.6pt;font-weight:700}
@media print{
  html,body{background:#fff!important;margin:0!important;padding:0!important;width:auto!important;min-height:0!important}
  .op-table thead{display:table-header-group}
  .op-page,.op-page *{visibility:visible}
  .no-print{display:none!important}
  .op-page{padding:0;background:#fff;min-height:0}
  .op-sheet{box-shadow:none;padding:0;max-width:none}
}
`;
