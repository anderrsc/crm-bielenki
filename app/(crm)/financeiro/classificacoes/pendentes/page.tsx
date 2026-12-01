import Link from "next/link";
import { applySuggestedCategories } from "@/app/(crm)/financial-classification-actions";
import { SubmitButton } from "@/components/submit-button";
import { loadFinancialClassifications } from "@/lib/financial-classification";
import { getRequestClient } from "@/lib/supabase/server";
import { money, shortDate } from "@/lib/utils";

type Suggestion = { id: string; description: string; entry_type: "pagar" | "receber"; total: number; competence: string; party: string | null; category_id: string | null };

export default async function UncategorizedEntriesPage({ searchParams }: { searchParams: Promise<{ erro?: string; salvas?: string }> }) {
  const search = await searchParams;
  const db = await getRequestClient();
  const [{ data: allowed }, suggestions, definitions] = await Promise.all([
    db.rpc("has_table_access", { resource: "financial_entries", action: "update" }),
    db.rpc("financial_category_suggestions"),
    loadFinancialClassifications(db).catch(() => null),
  ]);
  if (suggestions.error || !definitions) return <p role="alert">Não foi possível carregar as contas sem categoria. Atualize a página.</p>;
  const rows = (suggestions.data ?? []) as Suggestion[];
  const canApply = allowed === true;
  const names = new Map(definitions.categories.map(c => [c.id, c.name]));
  // Resumo do que a sugestão faria, para conferir antes de gravar.
  const summary = new Map<string, { count: number; cents: number }>();
  for (const r of rows) {
    const key = r.category_id ? names.get(r.category_id) ?? "Categoria sugerida" : `Sem sugestão (${r.entry_type === "pagar" ? "despesas" : "receitas"}): escolha`;
    const item = summary.get(key) ?? { count: 0, cents: 0 };
    summary.set(key, { count: item.count + 1, cents: item.cents + Math.round(Number(r.total) * 100) });
  }
  return <div className="mx-auto max-w-5xl space-y-5">
    <Link href="/financeiro/classificacoes" className="text-sm font-semibold text-forest underline">Voltar às categorias</Link>
    <h1 className="text-3xl font-semibold">Contas sem categoria</h1>
    <p className="text-sm text-ink/65">Nada é gravado até você confirmar. Confira a categoria sugerida de cada conta, troque o que precisar e deixe em branco o que quiser decidir depois. Só a categoria muda: valores, vencimentos e pagamentos ficam como estão.</p>
    {search.erro && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{search.erro.slice(0, 250)}</p>}
    {search.salvas && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-800">{Number(search.salvas) || 0} conta(s) classificada(s).</p>}
    {rows.length === 0 ? <p className="card p-5">Nenhuma conta sem categoria.</p> : <>
      <section className="card p-5">
        <h2 className="font-semibold">Resumo da sugestão</h2>
        <ul className="mt-2 space-y-1 text-sm">{[...summary].map(([name, s]) => <li key={name} className="flex justify-between gap-3"><span>{name} · {s.count} conta(s)</span><strong>{money(s.cents / 100)}</strong></li>)}</ul>
        {rows.length === 500 && <p className="mt-2 text-xs text-ink/60">Mostrando as primeiras 500. Depois de aplicar, as próximas aparecem aqui.</p>}
      </section>
      <form action={applySuggestedCategories} className="space-y-3">
        {rows.map(r => <div key={r.id} className="card grid items-end gap-3 p-4 sm:grid-cols-[2fr_1.5fr]">
          <div><Link href={`/financeiro/lancamento/${r.id}`} className="font-semibold hover:underline">{r.description}</Link><p className="text-xs text-ink/60">{r.entry_type === "pagar" ? "Despesa" : "Receita"} · {money(r.total)} · {shortDate(r.competence)}{r.party ? ` · ${r.party}` : ""}</p></div>
          <label><span className="sr-only">Categoria de {r.description}</span><select name={`categoria_${r.id}`} className="field" defaultValue={r.category_id ?? ""} disabled={!canApply}><option value="">Deixar sem categoria</option>{definitions.categories.filter(c => c.active && c.entry_type === r.entry_type).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        </div>)}
        {canApply ? <div className="card space-y-3 p-4">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirmed" required />Conferi as categorias e quero gravá-las nas contas.</label>
          <SubmitButton className="button">Aplicar categorias</SubmitButton>
        </div> : <p className="text-sm">Você tem acesso de consulta. Não pode alterar as contas.</p>}
      </form>
    </>}
  </div>;
}
