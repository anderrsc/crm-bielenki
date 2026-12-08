"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ServiceCallSheet as ServiceCall, ServiceOrderSheet as Data } from "@/lib/service-order";

const br = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toLocaleString("pt-BR", { maximumFractionDigits: 3 }));

/** Itens do pedido: saem os que couberem inteiros no quadro e o aviso conta os que ficaram de fora. */
function OsItems({ items }: { items: Data["items"] }) {
  const box = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLParagraphElement>(null);
  const [fit, setFit] = useState(items.length);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const { top, height } = el.getBoundingClientRect();
      const rows = Array.from(el.querySelectorAll("li"), li => li.getBoundingClientRect().bottom - top);
      const count = (room: number) => rows.filter(bottom => bottom <= room + .5).length;
      const all = count(height);
      setFit(all === rows.length ? all : count(height - (note.current?.getBoundingClientRect().height ?? 0)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // O espaço do quadro muda quando nome, endereço ou instalador passam a ocupar mais linhas.
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [items]);
  const extra = Math.max(items.length - fit, 0);
  return <div className="os-fit" ref={box}>
    <ul className="os-items">
      {items.map((i, k) => <li key={k} className={k < fit ? undefined : "os-off"}><span className="os-q">{qty(i.quantity)} {i.unit}</span><span className="os-p">{i.product}{i.description ? ` — ${i.description}` : ""}</span></li>)}
      {!items.length && <li className="os-more">Itens conforme pedido</li>}
    </ul>
    {/* Fica fora da lista (que corta o excesso) para nunca sumir. Sem excesso, só serve de medida. */}
    <p className={extra ? "os-more" : "os-more os-off"} ref={note}>+ {extra} {extra === 1 ? "item" : "itens"} — ver pedido</p>
  </div>;
}

const money = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Situação do pagamento na OS de retirada: pago, parcial (com o que falta) ou não pago. */
export function paymentText(total: number | null | undefined, paid: number | null | undefined) {
  if (total == null) return "Conferir no escritório";
  const p = Math.max(Number(paid ?? 0), 0);
  const open = Math.max(total - p, 0);
  if (open < 0.005) return "PAGO";
  if (p >= 0.005) return `PARCIAL · falta ${money(open)}`;
  return "NÃO PAGO";
}

/** Uma ordem de serviço em 1/4 de A4 (105 × 148,5 mm). */
export function OsCard({ data, via }: { data: Data; via?: number }) {
  const c = data.client;
  const place = [c.neighborhood, [c.city, c.state].filter(Boolean).join("/")].filter(Boolean).join(" · ");
  return <article className="os-card">
    <header className="os-head">
      <img src="/brand/marquinhos-logo.svg" alt={data.companyName} className="os-logo" />
      <div className="os-title"><b>{!data.factory ? "ORDEM DE SERVIÇO" : data.factory.pickup ? "OS · RETIRADA" : "OS · INSTALAÇÃO"}</b><span className="os-num">{data.number}</span><small>Venda {data.saleNumber}{via ? ` · via ${via}` : ""}</small></div>
    </header>
    <section className="os-block">
      <p className="os-label">Cliente</p>
      <p className="os-strong">{c.name}</p>
      {c.phone && <p>Fone: {c.phone}</p>}
    </section>
    <section className="os-block">
      <p className="os-label">Endereço da obra</p>
      <p>{c.address || "______________________________________"}</p>
      <p>{place}{c.postal_code ? ` · CEP ${c.postal_code}` : ""}</p>
    </section>
    <section className="os-block os-grow os-services">
      <p className="os-label">Serviço · {data.serviceType}</p>
      <OsItems items={data.items} />
    </section>
    {data.factory?.pickup ? <section className="os-grid">
      <div><p className="os-label">Valor da venda</p><p className="os-strong">{data.total != null ? money(data.total) : "________________"}</p></div>
      <div><p className="os-label">Pagamento</p><p className="os-strong">{paymentText(data.total, data.paid)}</p></div>
      <div><p className="os-label">Fechado em</p><p className="os-strong">{br(data.closedAt)}</p></div>
      <div className="os-deadline"><p className="os-label">Vem buscar em</p><p className="os-strong">{data.pickupDate ? br(data.pickupDate) : "___/___/______"}</p></div>
      {data.measurer && <div><p className="os-label">Medido por</p><p className="os-strong">{data.measurer}</p></div>}
    </section> : <section className="os-grid">
      <div><p className="os-label">Medido por</p><p className="os-strong">{data.measurer || "________________"}</p></div>
      <div><p className="os-label">Instalador</p><p className="os-strong">{data.installer || "________________"}</p></div>
      <div><p className="os-label">Fechado em</p><p className="os-strong">{br(data.closedAt)}</p></div>
      <div className="os-deadline"><p className="os-label">Prazo máx. instalação</p><p className="os-strong">{data.deadlineDate ? br(data.deadlineDate) : (data.deadlineText || "A combinar")}</p>{data.deadlineDate && data.deadlineText && <small>({data.deadlineText})</small>}</div>
    </section>}
    {data.factory?.pickup ? <>
      <section className="os-block os-pickup"><p className="os-label">Checklist de retirada</p>
        <p>☐ Corte autorizado (escritório)</p><p>☐ Pronto na fábrica</p><p>☐ Pagamento conferido (escritório)</p></section>
      <footer className="os-sign">
        <div><div className="os-line" /><small>Retirado por</small></div>
        <div><div className="os-line" /><small>Data ___/___/______</small></div>
      </footer>
    </> : <>
      <div className="os-scan">
        {data.factory?.installQr && <figure><img src={data.factory.installQr} alt="QR code da instalação" /><figcaption>Escaneie na instalação</figcaption></figure>}
        <section className="os-block os-obs"><p className="os-label">Observações</p><div className="os-line" /><div className="os-line" /></section>
      </div>
      <footer className="os-sign">
        <div><div className="os-line" /><small>Instalado em ___/___/______</small></div>
        <div><div className="os-line" /><small>Assinatura do cliente</small></div>
      </footer>
    </>}
  </article>;
}

const visit = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** OS de manutenção ou serviço avulso em 1/4 de A4. Observações internas não saem: o cliente assina a folha. */
export function ServiceCallCard({ data }: { data: ServiceCall }) {
  const c = data.client;
  const place = [c.neighborhood, [c.city, c.state].filter(Boolean).join("/")].filter(Boolean).join(" · ");
  return <article className="os-card">
    <header className="os-head">
      <img src="/brand/marquinhos-logo.svg" alt={data.companyName} className="os-logo" />
      <div className="os-title"><b>ORDEM DE SERVIÇO</b><span className="os-num">{data.number}</span><small>Prioridade {data.priority.toLowerCase()}</small></div>
    </header>
    <section className="os-block">
      <p className="os-label">Cliente</p>
      <p className="os-strong">{c.name}</p>
      {c.phone && <p>Fone: {c.phone}</p>}
    </section>
    <section className="os-block">
      <p className="os-label">Endereço da obra</p>
      <p>{c.address || "______________________________________"}</p>
      <p>{place}{c.postal_code ? ` · CEP ${c.postal_code}` : ""}</p>
    </section>
    <section className="os-block os-grow">
      <p className="os-label">Serviço · {data.serviceType}</p>
      <p className="os-desc">{data.description}</p>
    </section>
    <section className="os-grid">
      <div><p className="os-label">Responsável</p><p className="os-strong">{data.responsible || "________________"}</p></div>
      <div><p className="os-label">Cobrança</p><p className="os-strong">{data.billing}</p></div>
      <div><p className="os-label">Aberto em</p><p className="os-strong">{br(data.openedAt)}</p></div>
      <div className="os-deadline"><p className="os-label">{data.scheduledAt ? "Visita" : "Previsto"}</p><p className="os-strong">{data.scheduledAt ? visit(data.scheduledAt) : br(data.expectedDate) || "___/___/______"}</p></div>
    </section>
    <div className="os-scan">
      {data.qr && <figure><img src={data.qr} alt="QR code do serviço" /><figcaption>Escaneie no local</figcaption></figure>}
      <section className="os-block os-obs"><p className="os-label">O que foi feito</p><div className="os-line" /><div className="os-line" /></section>
    </div>
    <footer className="os-sign">
      <div><div className="os-line" /><small>Executado em ___/___/______</small></div>
      <div><div className="os-line" /><small>Assinatura do cliente</small></div>
    </footer>
  </article>;
}

/** OS da fábrica (corte e dobra): mesmo 1/4 de A4, com o QR para conferir e marcar as etapas. */
export function FactoryCard({ data, via }: { data: Data; via?: number }) {
  const f = data.factory!;
  const c = data.client;
  const place = [c.address, c.neighborhood, c.city].filter(Boolean).join(" · ");
  return <article className="os-card">
    <header className="os-head">
      <img src="/brand/marquinhos-logo.svg" alt={data.companyName} className="os-logo" />
      <div className="os-title"><b>OS · FÁBRICA</b><span className="os-num">{data.number}</span><small>{f.pickup ? "RETIRADA na empresa" : "Para instalação"}{via ? ` · via ${via}` : ""}</small></div>
    </header>
    <section className="os-block">
      <p className="os-strong">{c.name}{c.phone ? ` · ${c.phone}` : ""}</p>
      {place && <p className="os-clamp">{place}</p>}
    </section>
    <section className="os-block os-grow os-services">
      <p className="os-label">Peças · {data.serviceType}</p>
      <OsItems items={f.items} />
    </section>
    <section className="os-block">
      <p><span className="os-label">Cor </span><b>{f.paint}</b></p>
      {f.support && <p><span className="os-label">Suporte </span><b>{f.support}</b></p>}
      <p><span className="os-label">Parafusos </span><b>{f.screws ?? "________"}</b></p>
      {f.headcaps && <p><span className="os-label">Cabeceiras </span><b>{f.headcaps}</b></p>}
      {f.extras && <p className="os-extras">{f.extras}</p>}
    </section>
    <footer className="os-qr">
      {f.qr ? <img src={f.qr} alt="QR code desta ordem de serviço" /> : <div className="os-qr-empty">Sem QR</div>}
      <div>
        <p className="os-strong">Escaneie para ver tudo e marcar as etapas</p>
        <p>Medido por: {data.measurer || "________"}</p>
        <p>Fechado em: {br(data.closedAt)} · Prazo: {data.deadlineDate ? br(data.deadlineDate) : (data.deadlineText || "A combinar")}</p>
      </div>
    </footer>
  </article>;
}

/** As duas OS de cada pedido: fábrica (quando disponível) e instalação. */
export const orderCards = (data: Data, via?: number) => [
  ...(data.factory ? [<FactoryCard key={`${data.saleId}-f-${via ?? 0}`} data={data} via={via} />] : []),
  <OsCard key={`${data.saleId}-i-${via ?? 0}`} data={data} via={via} />,
];

/** Folhas A4 com até 4 ordens cada (2 × 2), com linha de corte. */
export function OsSheets({ cards }: { cards: React.ReactNode[] }) {
  const pages: React.ReactNode[][] = [];
  for (let i = 0; i < cards.length; i += 4) pages.push(cards.slice(i, i + 4));
  return <>{pages.map((p, i) => <div className="os-a4" key={i}>{p}</div>)}</>;
}

export const OS_CSS = `
@page{size:A4 portrait;margin:0}
.os-page{min-height:100vh;background:#e9ece8;padding:16px;color:#111}
.os-toolbar{max-width:210mm;margin:0 auto 14px;display:flex;flex-direction:column;gap:10px}
.os-controls{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end}
.os-controls label{display:flex;flex-direction:column;gap:4px}
.os-fresh{background:#ecfdf5;color:#065f46;border-radius:12px;padding:10px 12px;font-size:14px;font-weight:600}
.os-warn{background:#fffbeb;color:#92400e;border-radius:12px;padding:10px 12px;font-size:13px}
.os-msg{font-size:13px;color:#555}
.os-a4{position:relative;box-sizing:border-box;width:210mm;height:297mm;padding:0 6mm;margin:0 auto 12px;background:#fff;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:148.5mm 148.5mm;box-shadow:0 2px 12px rgba(0,0,0,.12);break-after:page;page-break-after:always}
.os-a4:last-child{break-after:auto;page-break-after:auto}
.os-card{box-sizing:border-box;width:100%;min-width:0;height:148.5mm;padding:5mm 5.5mm;display:flex;flex-direction:column;gap:1.8mm;font:8.4pt/1.25 Arial,Helvetica,sans-serif;overflow:hidden;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.os-card p{margin:0}
/* Guias de corte: uma cruz tracejada no meio da folha, igual para as quatro OS. */
.os-a4::before,.os-a4::after{content:"";position:absolute;pointer-events:none}
.os-a4::before{top:0;bottom:0;left:50%;border-left:.3mm dashed #999}
.os-a4::after{left:6mm;right:6mm;top:148.5mm;border-top:.3mm dashed #999}
.os-head{display:flex;align-items:center;justify-content:space-between;gap:3mm;border-bottom:.5mm solid #111;padding-bottom:1.8mm}
.os-logo{height:11mm;width:auto;max-width:42mm;object-fit:contain}
.os-title{display:flex;flex-direction:column;align-items:flex-end;text-align:right;line-height:1.15}
.os-title b{font-size:10.5pt;letter-spacing:.02em}
.os-num{font-size:12pt;font-weight:800}
.os-title small{font-size:7pt;color:#444}
.os-label{font-size:6.6pt;text-transform:uppercase;letter-spacing:.05em;color:#555;font-weight:700}
.os-strong{font-weight:700;font-size:9pt}
.os-block{border-bottom:.2mm solid #ccc;padding-bottom:1.4mm}
.os-grow{flex:1;min-height:0;overflow:hidden}
.os-services{display:flex;flex-direction:column;min-height:11mm;padding-bottom:.3mm}
.os-fit{flex:1 1 0;min-height:0;display:flex;flex-direction:column;position:relative}
.os-items{flex:1 1 0;min-height:0;overflow:hidden;list-style:none;margin:.8mm 0 0;padding:0}
.os-items li{display:flex;gap:2mm;padding:.35mm 0;border-bottom:.1mm dotted #ddd}
.os-q{flex:0 0 13mm;font-weight:700;white-space:nowrap}
.os-p{flex:1;min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.os-more{color:#555;font-style:italic}
/* Alcança os filhos: a regra de impressão põe visibility:visible em cada elemento da folha. */
.os-card .os-off,.os-card .os-off *{visibility:hidden}
.os-fit>.os-off{position:absolute}
.os-card .os-desc{margin-top:.8mm;white-space:pre-line;overflow-wrap:anywhere;overflow:hidden;display:-webkit-box;-webkit-line-clamp:9;-webkit-box-orient:vertical}
.os-grid{display:grid;grid-template-columns:1fr 1fr;gap:1.4mm 3mm;border-bottom:.2mm solid #ccc;padding-bottom:1.4mm}
.os-deadline{background:#f1f1f1;border-radius:1mm;padding:.8mm 1.4mm;margin:-.8mm -1.4mm}
.os-deadline small{font-size:6.6pt;color:#444}
.os-line{border-bottom:.2mm solid #777;height:4.6mm}
.os-sign{display:grid;grid-template-columns:1fr 1fr;gap:4mm}
.os-sign small{font-size:6.6pt;color:#444}
.os-clamp{overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.os-extras{overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;font-weight:700}
.os-qr{display:flex;gap:3mm;align-items:center}
.os-qr img,.os-qr-empty{width:29mm;height:29mm;flex:0 0 29mm}
.os-qr-empty{display:flex;align-items:center;justify-content:center;border:.3mm dashed #999;color:#777;font-size:7pt}
.os-scan{display:flex;gap:3mm;align-items:flex-end}
.os-scan figure{margin:0;flex:0 0 24mm;text-align:center}
.os-scan figure img{width:24mm;height:24mm;display:block}
.os-scan figcaption{font-size:6.4pt;font-weight:700}
.os-scan>section{flex:1;min-width:0}
.os-pickup p{padding:.4mm 0;font-weight:700}
.os-qr p{font-size:7.4pt}
.os-qr .os-strong{font-size:8.6pt;margin-bottom:1mm}
@media print{
  html,body{background:#fff!important;margin:0!important;padding:0!important;width:auto!important;min-height:0!important}
  /* O globals.css esconde tudo na impressão (body *): sem esta linha as folhas saem em branco. */
  .os-page,.os-page *{visibility:visible}
  /* .no-print continua escondido: a regra global dele usa !important. */
  .no-print{display:none!important}
  .os-page{padding:0;background:#fff;min-height:0}
  .os-a4{box-shadow:none;margin:0}
}
@media screen and (max-width:820px){
  .os-a4{width:105mm;padding:0;height:auto;grid-template-columns:105mm;grid-template-rows:none}
  .os-a4::before{display:none}
  .os-a4::after{left:0;right:0}
}
`;
