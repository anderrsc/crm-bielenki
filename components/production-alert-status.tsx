import Link from "next/link";
import { AlertCircle, ArrowRight } from "lucide-react";
import type { AlertStatusResult } from "@/lib/production-alert-status";
import { shortDate } from "@/lib/utils";

export function ProductionAlertStatus({result}:{result:AlertStatusResult}) {
  if(result.kind==="hidden")return null;
  if(result.kind==="unavailable")return <section className="card space-y-2 p-5" aria-label="Avisos da produção"><h2 className="font-semibold">Situação dos avisos de produção</h2><p role="status" className="text-sm text-ink/60">Não foi possível consultar a fila. Verifique a conexão e a atualização do banco.</p></section>;
  const {counts,acceptedWeek,rows}=result.value;
  const needReview=counts.unknown+counts.failed;
  const metrics=[
    {label:"Na fila",value:counts.pending+counts.sending},
    {label:"Sem confirmação",value:counts.unknown},
    {label:"Falharam",value:counts.failed},
    {label:"Aceitos (7 dias)",value:acceptedWeek},
  ];
  return <section className="card space-y-4 p-5" aria-label="Avisos da produção">
    <div><h2 className="font-semibold">Situação dos avisos de produção</h2><p className="mt-1 text-sm text-ink/60">Cada registro representa um envio para um destinatário, não a quantidade de pedidos.</p></div>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{metrics.map(m=><div className="rounded-lg border border-sand p-3" key={m.label}><dt className="text-xs text-ink/60">{m.label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{m.value}</dd></div>)}</dl>
    {needReview>0?<div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><AlertCircle size={18} className="shrink-0"/><p>Confira o WhatsApp antes de repetir avisos sem confirmação. O provedor pode ter aceitado a mensagem mesmo sem devolver resposta.</p></div>:<p className="text-sm text-ink/60">Nenhum aviso requer conferência neste momento.</p>}
    {rows.length>0&&<div><h3 className="text-sm font-semibold">Ocorrências recentes</h3><ul className="mt-2 divide-y divide-sand">{rows.map(r=><li key={r.id}><Link href={`/pedidos/${r.orderId}`} className="flex min-h-14 items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="font-semibold text-sm">{r.orderNumber??"Pedido"}</p><p className="text-xs text-ink/60">{r.event==="ready_fold"?"Pronto para dobrar":"Fabricação concluída"} · Fase {r.phase} · {shortDate(r.createdAt)}</p><p className="mt-1 text-xs text-ink/60">{r.attempts} tentativa(s)</p></div><span className="text-xs font-semibold text-amber-800">{r.state==="unknown"?"Sem confirmação":"Falhou"}</span><ArrowRight size={15} className="shrink-0 text-ink/40"/></Link></li>)}</ul></div>}
    {needReview>rows.length&&<p className="text-xs text-ink/60">A lista mostra até 15 ocorrências recentes de pedidos acessíveis; as contagens consideram a fila da empresa.</p>}
    <p className="text-xs text-ink/60">Aceito pelo provedor não significa entregue ou lido. Esta tela não reenvia mensagens.</p>
  </section>;
}
