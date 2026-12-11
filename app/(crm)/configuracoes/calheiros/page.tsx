import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/submit-button";
import { Flash } from "@/components/calheiro/flash";
import { createCalheiro, saveCalheiroPercents, updateCalheiro } from "@/app/(crm)/calheiro-admin-actions";

export const metadata = { title: "Calheiros — Marquinhos" };

export default async function Page({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const search = await searchParams;
  const db = await getRequestClient();
  const { data: { user } } = await db.auth.getUser();
  const { data: profile } = await db.from("profiles").select("company_id, companies(calheiro_discount_percent, calheiro_pix_percent)").eq("id", user?.id ?? "").maybeSingle();
  const company = profile?.companies as unknown as { calheiro_discount_percent?: number; calheiro_pix_percent?: number } | null;
  const { data: calheiros, error } = await db.from("calheiros").select("id,name,business_name,email,phone,discount_percent,status,created_at").order("status").order("name");
  const discount = Number(company?.calheiro_discount_percent ?? 25), pix = Number(company?.calheiro_pix_percent ?? 5);
  return <div className="mx-auto max-w-3xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Configurações</p><h1 className="text-2xl font-semibold">Calheiros (portal de orçamento)</h1>
        <p className="text-sm text-ink/60">Calheiro entra em <b>/login</b> com o e-mail e a senha daqui. Ele só vê os orçamentos dele e a tabela com desconto. Nada mais do CRM.</p></div>
      <Link href="/pedidos/calheiros" className="button-ghost">Pedidos dos calheiros</Link>
    </header>
    <Flash {...search} />
    {error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Falta aplicar a atualização do banco 20261214090000_portal_calheiros.sql.</p>}

    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Desconto do calheiro</h2>
      <form action={saveCalheiroPercents} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Retirada (% sobre a tabela)<input name="discount" inputMode="decimal" defaultValue={String(discount).replace(".", ",")} className="field mt-1 w-32" /></label>
        <label className="text-sm">Pix/dinheiro (% a mais)<input name="pix" inputMode="decimal" defaultValue={String(pix).replace(".", ",")} className="field mt-1 w-32" /></label>
        <SubmitButton className="button">Salvar</SubmitButton>
      </form>
      <p className="text-xs text-ink/60">Ex.: R$ 100 na tabela → R$ {(100 * (1 - discount / 100)).toFixed(2).replace(".", ",")} na retirada → R$ {(100 * (1 - discount / 100) * (1 - pix / 100)).toFixed(2).replace(".", ",")} no Pix.</p>
    </section>

    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Novo calheiro</h2>
      <form action={createCalheiro} className="grid gap-2 sm:grid-cols-2">
        <input name="name" required maxLength={120} placeholder="Nome" className="field" />
        <input name="business_name" maxLength={160} placeholder="Nome da empresa dele (opcional)" className="field" />
        <input name="email" type="email" required placeholder="E-mail (login)" className="field" />
        <input name="password" required minLength={6} placeholder="Senha (mín. 6)" className="field" />
        <input name="phone" inputMode="tel" placeholder="WhatsApp" className="field" />
        <input name="discount_percent" inputMode="decimal" placeholder={`Desconto próprio (vazio = ${discount}%)`} className="field" />
        <SubmitButton className="button sm:col-span-2">Criar acesso</SubmitButton>
      </form>
    </section>

    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Calheiros cadastrados</h2>
      {!calheiros?.length && <p className="text-sm text-ink/60">Nenhum ainda.</p>}
      {(calheiros ?? []).map(c => <form key={c.id} action={updateCalheiro} className="grid gap-2 border-b border-sand pb-3 sm:grid-cols-[1.4fr_1fr_110px_110px_auto]">
        <input type="hidden" name="id" value={c.id} />
        <div><input name="name" defaultValue={c.name} maxLength={120} className="field w-full" aria-label="Nome" /><span className="text-xs text-ink/50">{c.email}{c.business_name ? ` · ${c.business_name}` : ""}</span></div>
        <input name="phone" defaultValue={c.phone ?? ""} placeholder="WhatsApp" className="field" aria-label="WhatsApp" />
        <input name="discount_percent" defaultValue={c.discount_percent == null ? "" : String(c.discount_percent).replace(".", ",")} placeholder={`${discount}%`} className="field" aria-label="Desconto próprio" />
        <select name="status" defaultValue={c.status} className="field" aria-label="Situação"><option value="ativo">Ativo</option><option value="inativo">Bloqueado</option></select>
        <div className="flex gap-2"><input name="password" placeholder="Nova senha" minLength={6} className="field w-28" aria-label="Nova senha" /><SubmitButton className="button-ghost">Salvar</SubmitButton></div>
      </form>)}
    </section>
  </div>;
}
