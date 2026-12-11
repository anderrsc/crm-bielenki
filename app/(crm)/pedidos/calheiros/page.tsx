import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/submit-button";
import { Flash, STATUS_LABEL } from "@/components/calheiro/flash";
import { brl } from "@/lib/calheiro/pricing";
import { setCalheiroOrderStage } from "@/app/(crm)/calheiro-admin-actions";

export const metadata = { title: "Pedidos dos calheiros — Marquinhos" };
const STAGES = ["fechado", "em_producao", "pronto", "retirado", "cancelado"];

export default async function Page({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string; todos?: string }> }) {
  const search = await searchParams;
  const db = await getRequestClient();
  let query = db.from("calheiro_quotes").select("id,number,title,customer_name,status,cost_total,cost_total_pix,closed_at,calheiro:calheiros(name,business_name,phone)").order("closed_at", { ascending: false }).limit(200);
  if (!search.todos) query = query.in("status", ["fechado", "em_producao", "pronto"]);
  const { data, error } = await query;
  return <div className="mx-auto max-w-4xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Pedidos</p><h1 className="text-2xl font-semibold">Pedidos dos calheiros</h1><p className="text-sm text-ink/60">Fechados no portal do calheiro, para retirada na empresa.</p></div>
      <div className="flex gap-2"><Link href={search.todos ? "/pedidos/calheiros" : "/pedidos/calheiros?todos=1"} className="button-ghost">{search.todos ? "Só em aberto" : "Ver todos"}</Link><Link href="/configuracoes/calheiros" className="button-ghost">Calheiros</Link></div>
    </header>
    <Flash erro={search.erro} ok={search.ok} />
    {error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Falta aplicar a atualização do banco 20261214090000_portal_calheiros.sql.</p>}
    {!error && !data?.length && <p className="card p-5 text-sm text-ink/60">Nenhum pedido {search.todos ? "" : "em aberto"}.</p>}
    <ul className="space-y-2">{(data ?? []).map(q => {
      const c = q.calheiro as unknown as { name: string; business_name: string | null; phone: string | null } | null;
      return <li key={q.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <span><b>{c?.business_name || c?.name}</b> · Pedido {q.number}{q.title ? ` · ${q.title}` : ""}
          <span className="block text-xs text-ink/60">{q.closed_at ? new Date(q.closed_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : ""}{c?.phone ? ` · ${c.phone}` : ""} · {brl(Number(q.cost_total))} (Pix {brl(Number(q.cost_total_pix))})</span></span>
        <span className="flex flex-wrap items-center gap-2">
          <Link href={`/pedidos/calheiros/${q.id}`} className="button-ghost">Ordem de produção</Link>
          <form action={setCalheiroOrderStage} className="flex gap-1"><input type="hidden" name="id" value={q.id} />
            <select name="status" defaultValue={q.status} className="field" aria-label="Etapa">{STAGES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
            <SubmitButton className="button-ghost">OK</SubmitButton></form>
        </span>
      </li>;
    })}</ul>
  </div>;
}
