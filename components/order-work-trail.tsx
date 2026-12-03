import Link from "next/link";
import { saveWvetroNumbers } from "@/app/(crm)/work-trail-actions";
import { SubmitButton } from "@/components/submit-button";
import { Timeline } from "@/components/timeline";
import { WorkTrail } from "@/components/work-trail";
import { SITUATIONS, progressOf, situationOf, trailWarnings } from "@/lib/work-trail";
import type { WorkTrailData } from "@/lib/work-trail-server";
import { shortDate } from "@/lib/utils";

/** Trilha da obra na tela do pedido (fica no lugar do checklist). */
export function OrderWorkTrail({ data }: { data: WorkTrailData }) {
  const back = `/pedidos/${data.orderId}`;
  const progress = progressOf(data.stages);
  const situation = SITUATIONS.find((s) => s.key === situationOf(data.stages))?.title;
  const warnings = trailWarnings(data.stages, { paid: data.paid, missingMaterial: data.missingMaterial });
  // Muda quando os dados mudam: a seleção e a janela recomeçam depois de salvar.
  const version = data.stages.map((s) => `${s.status}${s.skipped}${s.waiting_until ?? ""}${s.waiting_reason ?? ""}`).join("|");

  return <section id="checklist-operacional" className="card mt-5 scroll-mt-28">
    <div className="border-b p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-semibold">Trilha da obra</h2>
          <p className="text-xs text-ink/55">{progress.done} de {progress.total} etapas resolvidas{progress.next ? ` · próxima: ${progress.next.title}` : ""}{progress.next && situation ? ` · ${situation}` : ""}</p></div>
        <div className="flex flex-wrap gap-2">{data.canContract && <Link href={`/pedidos/${data.orderId}/contrato`} className="button">Contrato</Link>}<Link href="/obras" className="button-ghost">Quadro de obras</Link></div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-sand" role="progressbar" aria-label="Andamento da obra" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
        <div className="h-full bg-emerald-600" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
      </div>
      <p className="mt-3 text-sm">Número WVetro: <b>{data.wvetroNumber ?? "não informado"}</b>{data.wvetroPrevious.length ? <span className="text-ink/55"> · anteriores: {data.wvetroPrevious.join(", ")}</span> : null}</p>
      {data.canEditNumber && <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-ink/70">Alterar número</summary>
        <form action={saveWvetroNumbers} className="mt-3 grid gap-3 sm:grid-cols-3">
          <input type="hidden" name="order_id" value={data.orderId} /><input type="hidden" name="_back" value={back} />
          <label><span className="label">Número atual</span><input name="number" className="field" inputMode="numeric" maxLength={30} defaultValue={data.wvetroNumber ?? ""} /></label>
          <label className="sm:col-span-2"><span className="label">Números anteriores desta obra (separe por vírgula)</span><input name="previous" className="field" maxLength={300} defaultValue={data.wvetroPrevious.join(", ")} placeholder="Ex.: 1931, 1906" /></label>
          <SubmitButton className="button sm:col-span-3">Salvar número</SubmitButton>
        </form>
      </details>}
      {warnings.map((w) => <p key={w} role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{w}</p>)}
      {!data.canUpdate && <p className="mt-3 text-sm text-ink/55">Seu acesso permite consultar as etapas, mas não alterá-las.</p>}
    </div>
    <WorkTrail key={version} orderId={data.orderId} back={back} stages={data.stages} canUpdate={data.canUpdate} />
    {data.history.length > 0 && <details className="border-t p-5"><summary className="cursor-pointer text-sm font-semibold">Histórico da trilha ({data.history.length})</summary>
      <Timeline events={data.history} />
    </details>}
    {data.previous.length > 0 && <details className="border-t p-5"><summary className="cursor-pointer text-sm font-semibold">Checklist anterior à trilha ({data.previous.filter((i) => i.status === "concluido").length} de {data.previous.length} concluídos)</summary>
      <ul className="mt-3 space-y-1 text-sm">{data.previous.map((i, n) => <li key={n} className={i.status === "concluido" ? "" : "text-ink/45"}>{i.status === "concluido" ? "✓" : "○"} {i.titulo}{i.concluido_em ? ` · ${shortDate(i.concluido_em)}` : ""}</li>)}</ul>
    </details>}
  </section>;
}
