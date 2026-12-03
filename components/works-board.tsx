import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { SITUATIONS, WAITING_LABEL, progressOf, type SituationKey } from "@/lib/work-trail";
import { loadOpenWorks, type WorkSummary } from "@/lib/work-trail-server";
import { shortDate, todayISO } from "@/lib/utils";

const COLOR: Record<SituationKey, string> = {
  pronta_medir: "bg-blue-600", aguardando_alvenaria: "bg-amber-600", aguardando_material: "bg-orange-600", aguardando_vidro: "bg-cyan-700",
  pronta_produzir: "bg-gray-600", em_producao: "bg-violet-600", pronta_instalar: "bg-green-600", instalacao_agendada: "bg-emerald-700",
  instalada: "bg-teal-600", pos_venda: "bg-emerald-600",
};
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function matchesWork(work: WorkSummary, term: string) {
  const wanted = plain(term.trim());
  return !wanted || plain([work.client, work.orderNumber, work.place, work.wvetroNumber ?? "", ...work.wvetroPrevious].join(" ")).includes(wanted);
}

export function WorksList({ works, search, situation }: { works: WorkSummary[]; search: string; situation: string }) {
  const found = works.filter((w) => matchesWork(w, search));
  const href = (key: string) => {
    const query = new URLSearchParams(Object.entries({ situacao: key, q: search }).filter(([, v]) => v)).toString();
    return query ? `/obras?${query}` : "/obras";
  };
  const groups = SITUATIONS.map((s) => ({ ...s, works: found.filter((w) => w.situation === s.key) }));
  const shown = groups.filter((g) => (situation ? g.key === situation : g.works.length > 0));
  return <>
    <form action="/obras" className="mb-4 flex flex-wrap gap-2">
      {situation && <input type="hidden" name="situacao" value={situation} />}
      <input name="q" className="field flex-1" aria-label="Buscar obra" defaultValue={search} placeholder="Cliente, pedido ou número WVetro" />
      <button className="button">Buscar</button>
    </form>
    <nav aria-label="Situação das obras" className="mb-5 flex flex-wrap gap-2">
      <Link href={href("")} aria-current={!situation ? "page" : undefined} className={!situation ? "button" : "button-ghost"}>Todas ({found.length})</Link>
      {groups.map((g) => <Link key={g.key} href={href(g.key)} aria-current={situation === g.key ? "page" : undefined} className={situation === g.key ? "button" : "button-ghost"}>{g.title} ({g.works.length})</Link>)}
    </nav>
    {shown.every((g) => !g.works.length) && <p className="card p-8 text-center text-sm text-ink/55">{works.length ? "Nenhuma obra com esse filtro." : "Nenhuma obra em aberto. Os pedidos fechados de esquadrias, fachadas e portões aparecem aqui."}</p>}
    <div className="space-y-6">{shown.filter((g) => g.works.length).map((g) => <section key={g.key} aria-label={g.title}>
      <h2 className="mb-3 flex items-center gap-2 font-semibold"><span aria-hidden className={`h-3 w-3 rounded-full ${COLOR[g.key]}`} />{g.title} <span className="text-ink/45">({g.works.length})</span></h2>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{g.works.map((w) => <WorkCard key={w.id} work={w} />)}</div>
    </section>)}</div>
  </>;
}

function WorkCard({ work }: { work: WorkSummary }) {
  const progress = progressOf(work.stages);
  const waiting = work.stages.filter((s) => s.status === "bloqueado");
  return <Link href={`/pedidos/${work.id}#checklist-operacional`} className="card block p-4 hover:border-forest">
    <p className="font-semibold">{work.client}</p>
    <p className="text-xs text-ink/55">{[work.wvetroNumber ? `Obra ${work.wvetroNumber}` : null, work.orderNumber, work.type, work.place].filter(Boolean).join(" · ")}</p>
    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sand"><div className="h-full bg-emerald-600" style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div>
    <p className="mt-2 text-sm">{progress.done}/{progress.total}{progress.next ? ` · próxima: ${progress.next.title}` : ""}</p>
    {waiting.map((s) => {
      const late = !!s.waiting_until && s.waiting_until < todayISO();
      return <p key={s.stage_key} className={`mt-2 rounded-lg p-2 text-xs font-semibold ${late ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-900"}`}>
        Aguardando {WAITING_LABEL[s.waiting_reason ?? ""] ?? "liberação"}{s.waiting_until ? ` · ${late ? "previsão vencida em" : "previsão"} ${shortDate(s.waiting_until)}` : ""}
      </p>;
    })}
  </Link>;
}

export async function WorksBoard({ search = "", situation = "" }: { search?: string; situation?: string }) {
  const { works, error } = process.env.NEXT_PUBLIC_SUPABASE_URL ? await loadOpenWorks(await getRequestClient()) : { works: [], error: false };
  const known = SITUATIONS.some((s) => s.key === situation) ? situation : "";
  return <div className="mx-auto w-full">
    <div className="mb-5"><p className="text-xs font-semibold text-forest">Operação</p><h1 className="mt-2 text-3xl font-semibold">Obras de esquadrias</h1>
      <p className="mt-1 text-sm text-ink/55">Esquadrias, fachadas e portões em aberto, pela situação de cada um.</p></div>
    {error ? <p role="alert" className="card p-6 text-sm text-red-700">Não foi possível carregar as obras. Verifique a conexão e as migrações.</p>
      : <WorksList works={works} search={search} situation={known} />}
  </div>;
}

/** Resumo das obras no alto da Agenda: cada número abre o quadro já filtrado. */
export async function WorksStrip() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  const { works } = await loadOpenWorks(await getRequestClient()).catch(() => ({ works: [] as WorkSummary[] }));
  if (!works.length) return null;
  return <section aria-label="Obras de esquadrias" className="card mb-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Obras de esquadrias</h2><Link href="/obras" className="text-sm font-semibold underline">Ver quadro</Link></div>
    <div className="mt-3 flex flex-wrap gap-2">{SITUATIONS.map((s) => ({ ...s, n: works.filter((w) => w.situation === s.key).length })).filter((s) => s.n).map((s) =>
      <Link key={s.key} href={`/obras?situacao=${s.key}`} className="button-ghost"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${COLOR[s.key]}`} />{s.title} <b>{s.n}</b></Link>)}</div>
  </section>;
}
