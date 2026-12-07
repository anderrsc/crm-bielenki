import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/submit-button";
import { ProductionAlertStatus } from "@/components/production-alert-status";
import { loadProductionAlertStatus } from "@/lib/production-alert-status";
import { addAlertPhone, addFieldWorker, addPaintColor, removeAlertPhone, togglePaintColor, updateFieldWorker } from "@/app/(crm)/factory-os-actions";

export const metadata = { title: "Equipe da fábrica — Marquinhos" };

export default async function Page({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const search = await searchParams;
  const db = await getRequestClient();
  const [workers, colors, phones, alerts] = await Promise.all([
    db.from("field_workers").select("id,name,active").order("active", { ascending: false }).order("name"),
    db.from("paint_colors").select("id,name,ral,active").order("active", { ascending: false }).order("name"),
    db.from("os_alert_phones").select("id,label,phone").order("label"),
    loadProductionAlertStatus(db).catch(()=>({kind:"hidden"} as const)),
  ]);
  return <div className="mx-auto max-w-3xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Configurações</p><h1 className="text-2xl font-semibold">Equipe e cadastros da OS</h1></div>
      <Link href="/ordens-servico/fabrica" className="button-ghost">Painel da fábrica</Link>
    </header>
    {search.erro && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{search.erro.slice(0, 300)}</p>}
    {search.ok && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{search.ok.slice(0, 200)}</p>}
    {workers.error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Falta aplicar a atualização do banco 20261202090000_os_qr_fabrica.sql.</p>}

    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Funcionários</h2>
      <p className="text-sm text-ink/60">Nomes que aparecem para tocar na página do QR. Não precisam de login. O sistema ajusta as maiúsculas e não aceita o mesmo nome duas vezes.</p>
      <form action={addFieldWorker} className="flex gap-2"><input name="name" required maxLength={60} placeholder="Nome do funcionário" className="field flex-1" /><SubmitButton className="button">Adicionar</SubmitButton></form>
      {(workers.data ?? []).map(w => <form key={w.id} action={updateFieldWorker} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={w.id} /><input name="name" defaultValue={w.name} required maxLength={60} className="field flex-1" aria-label={`Nome de ${w.name}`} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={w.active} /> Ativo</label>
        <SubmitButton className="button-ghost">Salvar</SubmitButton>
      </form>)}
    </section>

    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Cores de pintura</h2>
      <form action={addPaintColor} className="flex flex-wrap gap-2"><input name="name" required maxLength={60} placeholder="Nome da cor" className="field flex-1" /><input name="ral" inputMode="numeric" maxLength={8} placeholder="RAL (4 números)" className="field w-40" /><SubmitButton className="button">Adicionar</SubmitButton></form>
      <ul className="divide-y divide-sand">{(colors.data ?? []).map(c => <li key={c.id} className="flex items-center justify-between gap-3 py-2">
        <span className={c.active ? "font-semibold" : "text-ink/40 line-through"}>{c.name}{c.ral ? ` · RAL ${c.ral}` : ""}</span>
        <form action={togglePaintColor}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="active" value={c.active ? "0" : "1"} /><SubmitButton className="button-ghost">{c.active ? "Desativar" : "Reativar"}</SubmitButton></form>
      </li>)}</ul>
    </section>

    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Quem recebe os avisos no WhatsApp</h2>
      <p className="text-sm text-ink/60">Pedidos liberados para dobra, fabricação concluída para agendamento ou retirada, problemas reportados, serviços concluídos ou não concluídos e clientes sem resposta há 2 dias: os contatos ativos recebem os avisos pelo número da empresa.</p>
      <form action={addAlertPhone} className="flex flex-wrap gap-2"><input name="label" required maxLength={60} placeholder="Nome" className="field flex-1" /><input name="phone" required inputMode="tel" placeholder="WhatsApp com DDD" className="field w-48" /><SubmitButton className="button">Adicionar</SubmitButton></form>
      <ul className="divide-y divide-sand">{(phones.data ?? []).map(p => <li key={p.id} className="flex items-center justify-between gap-3 py-2">
        <span><b>{p.label}</b> · +{p.phone}</span>
        <form action={removeAlertPhone}><input type="hidden" name="id" value={p.id} /><SubmitButton className="button-ghost">Remover</SubmitButton></form>
      </li>)}{!phones.data?.length && <li className="py-2 text-sm text-amber-800">Nenhum número cadastrado: os avisos aparecem só dentro do sistema.</li>}</ul>
    </section>
    <ProductionAlertStatus result={alerts}/>
  </div>;
}
