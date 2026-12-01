import Link from "next/link";
import { getRequestClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/submit-button";
import { confirmSatisfaction, dismissOsMessage, preparePaymentMessage, sendOsMessage, sendSelectedOsMessages } from "@/app/(crm)/pos-instalacao-actions";
import { MESSAGE_KINDS } from "@/lib/os-messages";
import { money } from "@/lib/utils";

export const metadata = { title: "Pós-instalação — Marquinhos" };

type Message = { id: string; kind: string; status: string; client_name: string; reference: string; phone: string | null; body: string; error: string | null; created_at: string };
type Closing = { id: string; order_id: string | null; service_id: string | null; sale_id: string | null; stage: string; reference: string; client_name: string; installed_at: string; confirmed_by: string | null; without_reply: boolean; finished_at: string | null; balance: number };
const when = (v: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v));
const days = (v: string) => Math.floor((Date.now() - Date.parse(v)) / 86_400_000);
const openLink = (c: Closing) => (c.order_id ? `/ordens-servico/fabrica/${c.order_id}` : `/servicos/${c.service_id}`);

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const search = await searchParams;
  const db = await getRequestClient();
  const [board, messages, accounts] = await Promise.all([
    db.rpc("os_closing_board"),
    db.from("os_messages").select("id,kind,status,client_name,reference,phone,body,error,created_at").in("status", ["pendente", "falhou", "enviando"]).order("created_at").limit(60),
    db.from("receiving_accounts").select("id,name,pix_key").eq("active", true).order("name"),
  ]);
  if (board.error) return <p role="alert" className="card mx-auto max-w-xl p-6">{/os_closing_board|function/.test(board.error.message) && !/gerência/.test(board.error.message) ? "Falta aplicar a atualização do banco 20261204090000_os_qr_mensagens.sql." : "Esta tela é da gerência."}</p>;
  const rows = (board.data ?? []) as Closing[];
  const pending = (messages.data ?? []) as Message[];
  const waiting = rows.filter(r => r.stage === "aguardando_confirmacao"), paying = rows.filter(r => r.stage === "aguardando_pagamento"), finished = rows.filter(r => r.stage === "concluido");
  const pix = (accounts.data ?? []).filter(a => a.pix_key);

  return <div className="mx-auto max-w-4xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Operação</p><h1 className="text-2xl font-semibold">Pós-instalação</h1>
        <p className="mt-1 text-sm text-ink/60">Nenhuma mensagem vai ao cliente sem a sua aprovação.</p></div>
      <div className="flex gap-2"><Link href="/ordens-servico/fabrica" className="button-ghost">Painel da fábrica</Link><Link href="/ordens-servico" className="button-ghost">Ordens de serviço</Link></div>
    </header>
    {search.erro && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{search.erro.slice(0, 300)}</p>}
    {search.ok && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{search.ok.slice(0, 200)}</p>}

    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Mensagens para aprovar ({pending.length})</h2>
        {pending.length > 1 && <form id="lote" action={sendSelectedOsMessages}><SubmitButton className="button" pendingText="Enviando…">Enviar as marcadas</SubmitButton></form>}</div>
      {pending.map(m => <div key={m.id} className="space-y-2 rounded-xl border border-sand p-3">
        <label className="flex items-start gap-2">{pending.length > 1 && m.status !== "enviando" && <input type="checkbox" name="ids" value={m.id} form="lote" className="mt-1" aria-label={`Marcar mensagem de ${m.client_name}`} />}
          <span><b>{m.client_name}</b> · {m.reference} · {MESSAGE_KINDS[m.kind]}<span className="block text-xs text-ink/60">{m.phone ?? "Sem telefone no cadastro"} · criada {when(m.created_at)}</span></span></label>
        {m.error && <p className="text-sm font-semibold text-red-700">{m.error}</p>}
        {m.status === "enviando" ? <p className="text-sm text-amber-800">Enviando… se continuar assim por mais de 10 minutos, confira a conversa antes de reenviar.</p> : null}
        <form action={sendOsMessage} className="space-y-2"><input type="hidden" name="id" value={m.id} />
          <textarea name="body" defaultValue={m.body} required maxLength={2000} rows={8} className="field w-full text-sm" aria-label={`Texto para ${m.client_name}`} />
          <SubmitButton className="button" pendingText="Enviando…">Enviar ao cliente</SubmitButton></form>
        <form action={dismissOsMessage}><input type="hidden" name="id" value={m.id} /><SubmitButton className="button-ghost">Não enviar</SubmitButton></form>
      </div>)}
      {!pending.length && <p className="text-sm text-ink/60">Nada para aprovar.</p>}
    </section>

    <section className="card space-y-3 p-5"><h2 className="font-semibold">Aguardando o cliente confirmar ({waiting.length})</h2>
      {waiting.map(c => <div key={c.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 ${days(c.installed_at) >= 2 ? "border-amber-300 bg-amber-50/50" : "border-sand"}`}>
        <p><Link href={openLink(c)} className="font-semibold underline">{c.client_name}</Link> · {c.reference}<span className="block text-xs text-ink/60">Concluído {when(c.installed_at)}{days(c.installed_at) >= 2 ? ` · ${days(c.installed_at)} dias sem confirmação` : ""} · saldo {money(c.balance)}</span></p>
        <div className="flex flex-wrap gap-2">
          <form action={confirmSatisfaction}><input type="hidden" name="closing_id" value={c.id} /><SubmitButton className="button">Cliente confirmou</SubmitButton></form>
          <form action={confirmSatisfaction}><input type="hidden" name="closing_id" value={c.id} /><input type="hidden" name="without_reply" value="1" /><SubmitButton className="button-ghost">Sem resposta: seguir para pagamento</SubmitButton></form>
        </div></div>)}
      {!waiting.length && <p className="text-sm text-ink/60">Ninguém aguardando.</p>}
    </section>

    <section className="card space-y-3 p-5"><h2 className="font-semibold">Aguardando pagamento ({paying.length})</h2>
      <p className="text-sm text-ink/60">Ao dar baixa do saldo no Financeiro, o pedido é concluído sozinho.</p>
      {paying.map(c => <div key={c.id} className="flex flex-wrap items-end justify-between gap-2 rounded-xl border border-sand p-3">
        <p><Link href={openLink(c)} className="font-semibold underline">{c.client_name}</Link> · {c.reference}<span className="block text-sm font-semibold">Saldo: {money(c.balance)}</span>{c.without_reply && <span className="block text-xs text-ink/60">Seguiu sem resposta do cliente</span>}</p>
        <div className="flex flex-wrap items-end gap-2">
          {c.balance > 0 && <form action={preparePaymentMessage} className="flex flex-wrap items-end gap-2"><input type="hidden" name="closing_id" value={c.id} />
            <label><span className="label">Pix para receber</span><select name="account_id" className="field p-2 text-sm" defaultValue={pix[0]?.id ?? ""}>{pix.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}<option value="">Sem chave Pix</option></select></label>
            <SubmitButton className="button-ghost">Preparar mensagem</SubmitButton></form>}
          {c.sale_id && <Link className="button-ghost" href={`/vendas/${c.sale_id}`}>Dar baixa na venda</Link>}
        </div></div>)}
      {!paying.length && <p className="text-sm text-ink/60">Nenhum pagamento pendente.</p>}
    </section>

    {finished.length > 0 && <details className="card p-5"><summary className="cursor-pointer font-semibold">Concluídos nos últimos 15 dias ({finished.length})</summary>
      <ul className="mt-2 divide-y divide-sand text-sm">{finished.map(c => <li key={c.id} className="py-2"><Link href={openLink(c)} className="underline">{c.client_name}</Link> · {c.reference} · {c.finished_at ? when(c.finished_at) : ""}</li>)}</ul></details>}
  </div>;
}
