// Configurações › Dados de teste (CRM-001): só administrador. Teste fica fora de totais, listas e kanban.
import Link from "next/link";
import { setShowTests, markAsTest } from "@/app/(crm)/test-data-actions";
import { getRequestClient } from "@/lib/supabase/server";

export async function TestDataPage({ ok, error }: { ok?: string; error?: string }) {
  const db = await getRequestClient();
  const { data: { user } } = await db.auth.getUser();
  const { data: me } = user ? await db.from("profiles").select("show_test_data").eq("id", user.id).single() : { data: null };
  const showing = !!me?.show_test_data;
  return <div className="mx-auto max-w-3xl space-y-6">
    <Link href="/configuracoes" className="text-sm font-semibold text-ink/55">← Configurações</Link>
    <div><h1 className="text-3xl font-semibold">Dados de teste</h1>
      <p className="mt-1 text-sm text-ink/60">Registros marcados como teste ficam fora do painel, do financeiro, do quadro de produção, dos relatórios e das buscas. O que nasce de um teste (venda, pedido, OP, contas) também é teste. Só administrador vê e muda isto.</p></div>
    {ok && <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800" role="status">{ok}</p>}
    {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p>}
    <section className="rounded-xl border p-4"><h2 className="font-semibold">Mostrar testes para mim</h2>
      <p className="mt-1 text-sm text-ink/60">Hoje os testes estão <b>{showing ? "visíveis" : "escondidos"}</b> para você. Quando visíveis, eles aparecem misturados nas telas e entram nos totais que você vê.</p>
      <form action={setShowTests} className="mt-3"><input type="hidden" name="valor" value={showing ? "0" : "1"}/><button className="button">{showing ? "Esconder testes" : "Mostrar testes"}</button></form></section>
    <section className="rounded-xl border p-4"><h2 className="font-semibold">Marcar como teste</h2>
      <p className="mt-1 text-sm text-ink/60">Marca o registro e tudo que veio dele (orçamento, venda, pedido, OP e contas a receber).</p>
      <form action={markAsTest} className="mt-3 grid gap-3 sm:grid-cols-[10rem_1fr_auto]">
        <select name="tipo" className="field" aria-label="Tipo de registro"><option value="quote">Orçamento</option><option value="client">Cliente</option></select>
        <input name="codigo" className="field" required placeholder="ORC-2026-00280 ou nome exato do cliente" aria-label="Número do orçamento ou nome do cliente"/>
        <select name="valor" className="field" aria-label="Ação"><option value="1">Marcar como teste</option><option value="0">Voltar a real</option></select>
        <button className="button sm:col-span-3">Aplicar</button></form></section>
  </div>;
}
