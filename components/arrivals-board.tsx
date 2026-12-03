import { FileDown } from "lucide-react";
import { ArrivalCard, AutoRefresh } from "@/components/arrival-card";
import { getRequestClient } from "@/lib/supabase/server";
import { groupArrivals, matchesArrival, type Arrival } from "@/lib/arrivals";
import { todayISO } from "@/lib/utils";

export function ArrivalsList({ arrivals, today, search, canConfirm }: { arrivals: Arrival[]; today: string; search: string; canConfirm: boolean }) {
  const found = arrivals.filter((a) => matchesArrival(a, search));
  return <>
    <form action="/producao/chegadas" className="mb-5 flex flex-wrap gap-2">
      <input name="q" className="field flex-1 text-base" aria-label="Buscar material" defaultValue={search} placeholder="Fornecedor, cliente, obra ou material" />
      <button className="button">Buscar</button>
    </form>
    {!found.length && <p className="card p-8 text-center text-sm text-ink/55">{arrivals.length ? "Nada encontrado com essa busca." : "Nenhum material a chegar. As compras lançadas aparecem aqui."}</p>}
    <div className="space-y-7">{groupArrivals(found, today).map((g) => <section key={g.key} aria-label={g.title}>
      <h2 className={`mb-3 text-lg font-semibold ${g.key === "atrasado" ? "text-red-700" : ""}`}>{g.title} <span className="text-ink/45">({g.arrivals.length})</span></h2>
      <div className="grid items-stretch gap-3 lg:grid-cols-2 2xl:grid-cols-3">{g.arrivals.map((a) =>
        // A chave muda quando chega algo: a seleção do cartão recomeça.
        <ArrivalCard key={`${a.id}:${a.items.map((i) => i.pending).join(",")}`} arrival={a} today={today} canConfirm={canConfirm} />)}</div>
    </section>)}</div>
  </>;
}

export async function ArrivalsPage({ search = "", ok, error }: { search?: string; ok?: string; error?: string }) {
  let arrivals: Arrival[] = []; let canConfirm = false; let failed = false;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const db = await getRequestClient();
    const [list, rights] = await Promise.all([db.rpc("arriving_materials"), db.rpc("has_table_access", { resource: "stock_movements", action: "update" })]);
    failed = !!list.error;
    arrivals = (list.data ?? []) as Arrival[];
    canConfirm = rights.data === true;
  }
  return <div className="mx-auto w-full">
    <AutoRefresh />
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold text-forest">Produção</p><h1 className="mt-2 text-3xl font-semibold">Materiais a chegar</h1>
        <p className="mt-1 text-sm text-ink/55">O que vem, de onde e quando. Confirme quando descarregar.</p></div>
      <a className="button" href="/api/chegadas/pdf"><FileDown className="h-4 w-4" />PDF de tudo que vai chegar</a>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error.slice(0, 200)}</p>}
    {ok && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{ok.slice(0, 120)}</p>}
    {failed ? <p role="alert" className="card p-6 text-sm text-red-700">Não foi possível carregar os materiais. Verifique a conexão e o acesso deste usuário.</p>
      : <ArrivalsList arrivals={arrivals} today={todayISO()} search={search} canConfirm={canConfirm} />}
  </div>;
}
