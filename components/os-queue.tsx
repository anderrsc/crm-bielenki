"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Printer, RotateCcw, Trash2 } from "lucide-react";
import { setOsPrint, setOsRemoved } from "@/app/(crm)/service-order-actions";
import { confirmAction } from "@/components/ui-feedback/confirm";

export type OsRow = { orderId: string; saleId: string; number: string; client: string; place: string; service: string; installer: string | null; closedAt: string; deadline: string | null; printedAt: string | null; unconfirmed: boolean; queued: boolean;
  /** Preenchido nas manutenções e serviços avulsos (aí `orderId` e `saleId` ficam vazios). */
  serviceId?: string; scheduled?: boolean };

const br = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10).split("-").reverse().join("/") : v ?? "");
const when = (v: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v));
const keyOf = (r: OsRow) => r.serviceId ?? r.saleId;
// O servidor de impressão limita cada categoria a 40 IDs. Não truncar lotes silenciosamente.
const canPrintBatch=(rows:OsRow[])=>rows.filter(r=>!r.serviceId).length<=40&&rows.filter(r=>r.serviceId).length<=40;
const printHref = (rows: OsRow[]) => {
  const sales = rows.filter(r => !r.serviceId).map(r => r.saleId), services = rows.flatMap(r => r.serviceId ?? []);
  return `/ordens-servico/imprimir?${[sales.length && `vendas=${sales.join(",")}`, services.length && `servicos=${services.join(",")}`].filter(Boolean).join("&")}`;
};

/** Lista com seleção: imprime as marcadas, 4 por folha A4 (cada pedido ocupa 2: fábrica e instalação). */
export function OsQueue({ rows, filtro }: { rows: OsRow[]; filtro: string }) {
  const router = useRouter();
  const orders = rows.filter(r => !r.serviceId);
  const firstFour = (orders.length ? orders : rows).slice(0, 4).map(keyOf);
  const [sel, setSel] = useState<string[]>([])  // QA-005: abre sem nada marcado; apagar exige marcar à mão;
  const [msg, setMsg] = useState("");
  const [failed,setFailed]=useState(false);
  const [pending, start] = useTransition();
  const toggle = (id: string) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const ordered = rows.filter(r => sel.includes(keyOf(r)));
  const sheets = Math.ceil(ordered.reduce((n, r) => n + (r.serviceId ? 1 : 2), 0) / 4);

  function step(list: OsRow[], s: "impressa" | "fila", ok: (n: number) => string) {
    if(pending||!list.length)return;
    start(async () => {
      try {
        const r = await setOsPrint(list.flatMap(o => o.orderId || []), s, list.flatMap(o => o.serviceId ?? []));
        const complete=!r.error&&r.count===list.length;
        setFailed(!complete);
        setMsg(complete?ok(r.count):`Resultado parcial: ${r.count} de ${list.length} ordem(ns) atualizada(s). ${r.error??"Alguns registros não foram atualizados."} Confira a fila antes de repetir.`);
        setSel([]);router.refresh();
      } catch {setFailed(true);setMsg("Resultado não confirmado. Atualize a fila antes de repetir.");setSel([]);router.refresh();}
    });
  }
  // Só volta para a fila o que já tinha saído dela.
  const backToQueue = () => step(ordered.filter(o => o.printedAt), "fila", n => `${n} ordem(ns) voltaram para a fila.`);
  const unconfirmed = rows.filter(r => r.unconfirmed);
  const trash = filtro === "apagadas";
  const selectedUnconfirmed=ordered.filter(r=>r.unconfirmed&&!r.printedAt);
  async function confirmPrinted(list:OsRow[]){
    if(pending||!list.length||trash)return;
    const names=list.slice(0,5).map(r=>`${r.client} (${r.number})`).join(", ")+(list.length>5?` e mais ${list.length-5}`:"");
    if(!(await confirmAction({title:"Confirmar impressão",confirmLabel:"Confirmar",message:`Confirme somente as ordens que realmente saíram da impressora: ${names}. Total: ${list.length}.`})))return;
    step(list,"impressa",n=>`Impressão confirmada: ${n} ordem(ns) saíram da fila.`);
  }

  const asking = useRef(false);
  async function remove(list: OsRow[], removed: boolean) {
    if (asking.current || pending || !list.length) return; // clique duplo: uma pergunta só
    asking.current = true;
    try { await removeConfirmed(list, removed); } finally { asking.current = false; }
  }
  async function removeConfirmed(list: OsRow[], removed: boolean) {
    // A fila já vem com 4 marcadas: os nomes na pergunta evitam apagar sem perceber.
    const names = list.slice(0, 5).map(r => `${r.client} (${r.number})`).join(", ") + (list.length > 5 ? ` e mais ${list.length - 5}` : "");
    if (removed && !(await confirmAction({
      title: "Apagar ordem de serviço", confirmLabel: "Apagar",
      message: `Apagar da lista ${list.length === 1 ? "1 ordem de serviço:" : `${list.length} ordens de serviço:`} ${names}? O pedido, a venda e o serviço continuam no CRM, e dá para recuperar na aba Apagadas.`,
    }))) return;
    start(async () => {
      const r = await setOsRemoved(list.flatMap(o => o.orderId || []), list.flatMap(o => o.serviceId ?? []), removed);
      setFailed(!!r.error||r.count!==list.length);
      setMsg(r.error ? `${r.count} de ${list.length} ordem(ns) atualizada(s). ${r.error}` : r.count!==list.length?`${r.count} de ${list.length} ordem(ns) atualizada(s). Confira a fila.` : (removed ? `${r.count} ordem(ns) apagada(s) da lista.` : `${r.count} ordem(ns) recuperada(s).`));
      if (!r.error) setSel(s => s.filter(id => !list.some(o => keyOf(o) === id)));
      router.refresh();
    });
  }
  const notice = msg && <p role={failed?"alert":"status"} className={`rounded-xl p-3 text-sm ${failed?"bg-amber-50 text-amber-900":"bg-emerald-50 text-emerald-800"}`}>{msg}</p>;

  if (!rows.length) return <section className="space-y-3">{notice}<div className="card p-8 text-center text-sm text-ink/60">{trash ? "Nenhuma ordem de serviço apagada." : filtro === "fila" ? "Nenhuma ordem de serviço na fila. Quando um pedido for fechado ou um serviço for aberto, ele aparece aqui." : "Nenhuma ordem de serviço encontrada."}</div></section>;

  return <section className="space-y-3">
    {!trash && unconfirmed.length > 0 && <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">
      <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={18} /> {unconfirmed.length} ordem(ns) mandada(s) para impressão sem confirmação</p>
      <p className="mt-1">Confira se saíram da impressora. Enquanto não confirmar, elas continuam aqui e no painel.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="button" disabled={pending} onClick={() => void confirmPrinted(unconfirmed)}><CheckCircle2 size={16} /> Saíram todas impressas — confirmar</button>
        <button type="button" className="button-ghost" disabled={pending} onClick={()=>setSel(unconfirmed.map(keyOf))}>Selecionar não confirmadas</button>
        {canPrintBatch(unconfirmed)?<Link className="button-ghost" href={printHref(unconfirmed)}><Printer size={16} /> Não saíram — imprimir de novo</Link>:<span className="text-xs">Selecione até 40 pedidos e 40 serviços por impressão.</span>}
      </div>
    </div>}
    <div className="card sticky top-2 z-10 flex flex-wrap items-center gap-2 p-3">
      <span className="text-sm font-semibold">{ordered.length} selecionada(s){ordered.length>0 && !trash ? ` · ${sheets} folha(s) A4` : ""}</span>
      <button type="button" className="button-ghost" disabled={pending} onClick={() => setSel(firstFour)}>Marcar as 4 primeiras{orders.length && orders.length < rows.length ? " de pedidos" : ""}</button>
      {ordered.length > 0 && <button type="button" className="button-ghost" disabled={pending} onClick={() => setSel([])}>Limpar</button>}
      <button type="button" className="button-ghost" disabled={pending} onClick={()=>setSel(rows.map(keyOf))}>Selecionar todas desta lista ({rows.length})</button>
      <span className="ml-auto flex flex-wrap gap-2">
        {trash ? <button type="button" className="button" disabled={pending || !ordered.length} onClick={() => remove(ordered, false)}><RotateCcw size={16} /> Recuperar selecionadas</button> : <>
          {ordered.length > 0 && <button type="button" className="button-ghost text-red-700" disabled={pending} onClick={() => remove(ordered, true)}><Trash2 size={16} /> Apagar selecionadas</button>}
          {selectedUnconfirmed.length>0 && <button type="button" className="button-ghost" disabled={pending} onClick={()=>void confirmPrinted(selectedUnconfirmed)}><CheckCircle2 size={16}/>Confirmar selecionadas ({selectedUnconfirmed.length})</button>}
          {ordered.some(o => o.printedAt) && <button type="button" className="button-ghost" disabled={pending} onClick={backToQueue}><RotateCcw size={16} /> Voltar para a fila</button>}
          {ordered.length > 0 && canPrintBatch(ordered) && !pending
            ? <Link className="button" href={printHref(ordered)}><Printer size={16} /> Imprimir selecionadas</Link>
            : <span className="button pointer-events-none opacity-50"><Printer size={16} /> Imprimir selecionadas</span>}
        </>}
      </span>
      {!trash&&!canPrintBatch(ordered)&&<p role="status" className="w-full text-xs text-amber-800">Para imprimir sem perder ordens, selecione até 40 pedidos e 40 serviços por lote.</p>}
    </div>
    {notice}
    <ul className="card divide-y">
      {rows.map(r => <li key={keyOf(r)} className={`flex items-start gap-3 p-4${r.unconfirmed ? " bg-red-50/60" : ""}`}>
        <input type="checkbox" className="mt-1 h-5 w-5" checked={sel.includes(keyOf(r))} disabled={pending} onChange={() => toggle(keyOf(r))} aria-label={`Selecionar ${r.number}`} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2"><b>{r.client}</b><span className="text-xs text-ink/55">{r.number}</span>
            {r.serviceId && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">Manutenção / serviço</span>}
            {r.printedAt ?<span className="rounded-full bg-ink/5 px-2 py-0.5 text-xs">Impressa {when(r.printedAt)}</span> : r.unconfirmed ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Impressão não confirmada</span> : r.queued ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Na fila</span> : null}</p>
          <p className="mt-1 line-clamp-2 text-sm text-ink/70">{r.service}{r.place ? ` · ${r.place}` : ""}</p>
          <p className="mt-1 text-xs text-ink/55">{r.serviceId
            ? <>Aberto {br(r.closedAt)} · {r.deadline ? `${r.scheduled ? "Visita" : "Previsto"} ${br(r.deadline)}` : "Sem data"} · Responsável: {r.installer || "não definido"}</>
            : <>Fechado {br(r.closedAt)} · Prazo {br(r.deadline) || "a combinar"} · Instalador: {r.installer || "não definido"}</>}</p>
        </div>
        <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
          {trash ? <button type="button" className="button-ghost" disabled={pending} aria-label={`Recuperar ${r.number}`} onClick={() => remove([r], false)}><RotateCcw size={16} /> Recuperar</button> : <>
            <Link href={r.serviceId ? printHref([r]) : `/vendas/${r.saleId}/os`} className="button-ghost">Ver OS</Link>
            <button type="button" className="button-ghost text-red-700" disabled={pending} aria-label={`Apagar ${r.number}`} onClick={() => remove([r], true)}><Trash2 size={16} /> Apagar</button>
          </>}
        </div>
      </li>)}
    </ul>
  </section>;
}
