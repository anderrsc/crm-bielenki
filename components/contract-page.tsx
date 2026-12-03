import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown, Paperclip } from "lucide-react";
import { deleteContractDraft, launchContractInstallments, signContract, unsignContract } from "@/app/(crm)/contract-actions";
import { ConfirmButton } from "@/components/confirm-button";
import { ContractEditor } from "@/components/contract-editor";
import { ContractTemplateEditor } from "@/components/contract-template-editor";
import { SubmitButton } from "@/components/submit-button";
import { EMPTY_TEMPLATE, methodLabel, money, paymentTotals } from "@/lib/contracts";
import { contractorText, loadCompany, loadContract, loadContractTemplate, type ContractRow, type ContractScreen } from "@/lib/contracts-server";
import { getRequestClient } from "@/lib/supabase/server";
import { shortDate, todayISO } from "@/lib/utils";

const STATUS = { rascunho: "Rascunho", assinado: "Assinado", substituido: "Substituído" } as const;

function Messages({ ok, error }: { ok?: string; error?: string }) {
  return <>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error.slice(0, 300)}</p>}
    {ok && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{ok.slice(0, 200)}</p>}
  </>;
}

function Files({ row }: { row: ContractRow }) {
  return <div className="flex flex-wrap gap-2">
    <a className="button-ghost" href={`/api/contratos/${row.id}/pdf`}><FileDown className="h-4 w-4" />Baixar PDF</a>
    {row.signed_file_path && <a className="button-ghost" href={`/api/contratos/${row.id}/assinado`}><Paperclip className="h-4 w-4" />Arquivo assinado</a>}
  </div>;
}

function SignForm({ screen, row, label }: { screen: ContractScreen; row: ContractRow; label: string }) {
  return <form action={signContract} className="grid items-end gap-3 sm:grid-cols-[180px_1fr_auto]">
    <input type="hidden" name="order_id" value={screen.orderId} /><input type="hidden" name="contract_id" value={row.id} />
    <label className="block"><span className="label">Data da assinatura</span><input type="date" name="signed_on" className="field" required defaultValue={row.signed_on ?? todayISO()} /></label>
    <label className="block"><span className="label">Contrato assinado (PDF ou foto, até 10 MB; opcional)</span><input type="file" name="file" className="field" accept="application/pdf,image/jpeg,image/png" /></label>
    <SubmitButton className="button" pendingText="Enviando…">{label}</SubmitButton>
  </form>;
}

function Finance({ screen, row }: { screen: ContractScreen; row: ContractRow }) {
  const parts = [...row.data.entry.map((p) => ({ ...p, kind: "Entrada", due: p.due ?? row.signed_on })), ...row.data.balance.map((p) => ({ ...p, kind: "Saldo" }))].filter((p) => p.amount > 0);
  const totals = paymentTotals(row.data), account = screen.account;
  const fits = !!account && Math.abs(account.total - totals.entry - totals.balance) < 0.005;
  const missing = row.data.balance.some((p) => p.amount > 0 && !p.due);
  return <section className="card p-5" aria-label="Entrada e parcelas">
    <h2 className="font-semibold">Entrada e parcelas no Financeiro</h2>
    <ul className="mt-3 space-y-1 text-sm">{parts.map((p, i) => <li key={i}>{i + 1}. {p.kind} · <b>{money(p.amount)}</b> · {methodLabel(p.method)} · {p.due ? `vence ${shortDate(p.due)}` : "sem vencimento"}</li>)}</ul>
    {account ? <p className="mt-3 text-sm text-ink/60">Conta a receber da venda: {money(account.total)} · recebido {money(account.paid)} · hoje em {account.installments} {account.installments === 1 ? "parcela" : "parcelas"}.</p>
      : <p className="mt-3 text-sm text-ink/60">A venda não tem uma única conta a receber em aberto; ajuste no Financeiro.</p>}
    {row.launched_at && <p className="mt-2 text-sm font-semibold text-emerald-800">Parcelas lançadas em {shortDate(row.launched_at)}.</p>}
    {account && !fits && <p className="mt-2 text-sm text-red-700">As parcelas do contrato somam {money(totals.entry + totals.balance)}: ajuste o contrato ou a venda antes de lançar.</p>}
    {missing && <p className="mt-2 text-sm text-red-700">Falta o vencimento previsto do saldo: faça uma versão nova com a data.</p>}
    {screen.canLaunch && fits && !missing && <form className="mt-3">
      <input type="hidden" name="order_id" value={screen.orderId} /><input type="hidden" name="contract_id" value={row.id} />
      <ConfirmButton formAction={launchContractInstallments} className="button" title="Lançar parcelas"
        message={`Lançar ${parts.length} parcelas nesta venda? O parcelamento atual é substituído. Nenhum pagamento é registrado.`}>{row.launched_at ? "Lançar de novo" : "Lançar entrada e parcelas"}</ConfirmButton>
    </form>}
    <p className="mt-3 text-xs text-ink/55">Os recebimentos continuam sendo registrados no Financeiro. A etapa “Pagamento de entrada” se conclui quando o recebido chega à entrada deste contrato.</p>
  </section>;
}

export function ContractView({ screen, ok, error }: { screen: ContractScreen; ok?: string; error?: string }) {
  const draft = screen.contracts.find((c) => c.status === "rascunho"), signed = screen.contracts.find((c) => c.status === "assinado");
  const older = screen.contracts.filter((c) => c.status === "substituido");
  const editor = (label?: string) => <ContractEditor key={`${draft?.id ?? "novo"}-${draft?.updated_at ?? ""}`} orderId={screen.orderId} initial={screen.initial}
    saleItems={screen.saleItems} saleTotal={screen.saleTotal} templateBlocks={screen.template?.blocks ?? null} saveLabel={label} />;
  return <div className="mx-auto w-full max-w-5xl space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold text-forest">{screen.orderNumber}</p><h1 className="mt-2 text-3xl font-semibold">Contrato</h1><p className="mt-1 text-sm text-ink/55">{screen.client} · venda de {money(screen.saleTotal)}</p></div>
      <div className="flex flex-wrap gap-2"><Link className="button-ghost" href={`/pedidos/${screen.orderId}`}>Voltar ao pedido</Link><Link className="button-ghost" href="/contratos/modelo">Modelo do contrato</Link></div>
    </div>
    <Messages ok={ok} error={error} />
    {!screen.template?.blocks.length && <p className="card p-5 text-sm">Ainda não há modelo de contrato. <Link className="font-semibold underline" href="/contratos/modelo">Cadastre o modelo</Link> para as cláusulas entrarem sozinhas.</p>}

    {signed && <section className="card space-y-4 p-5" aria-label="Contrato assinado">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Versão {signed.version} assinada em {shortDate(signed.signed_on)}</h2><Files row={signed} /></div>
      <p className="text-sm text-ink/60">{money(signed.total)} · entrada de {money(signed.entry_amount)}{signed.signed_file_name ? ` · ${signed.signed_file_name}` : " · sem arquivo anexado"}</p>
      <details><summary className="cursor-pointer text-sm font-semibold text-ink/70">{signed.signed_file_path ? "Trocar o arquivo ou a data" : "Anexar o arquivo assinado"}</summary><div className="mt-3"><SignForm screen={screen} row={signed} label="Guardar" /></div></details>
      {!draft && <form><input type="hidden" name="order_id" value={screen.orderId} /><input type="hidden" name="contract_id" value={signed.id} />
        <ConfirmButton formAction={unsignContract} className="button-ghost text-red-700" message="Desfazer a assinatura? O contrato volta a rascunho e o arquivo sai desta versão.">Desfazer assinatura</ConfirmButton></form>}
    </section>}
    {signed && <Finance screen={screen} row={signed} />}

    {draft && <section className="card space-y-4 p-5" aria-label="Rascunho">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Rascunho da versão {draft.version}</h2><Files row={draft} /></div>
      <p className="text-sm text-ink/60">O PDF sai com o que está salvo. Depois de assinado, anexe aqui.</p>
      <SignForm screen={screen} row={draft} label="Marcar como assinado" />
      <p className="text-xs text-ink/55">Salve o rascunho antes: mudanças não salvas abaixo não entram na assinatura.</p>
      <form><input type="hidden" name="order_id" value={screen.orderId} /><input type="hidden" name="contract_id" value={draft.id} />
        <ConfirmButton formAction={deleteContractDraft} className="button-ghost text-red-700" message="Apagar este rascunho?">Apagar rascunho</ConfirmButton></form>
    </section>}

    {screen.cancelled ? <p className="card p-5 text-sm text-ink/60">Pedido cancelado: o contrato não pode ser alterado.</p>
      : signed && !draft ? <details className="card p-5"><summary className="cursor-pointer font-semibold">Fazer uma versão nova</summary>
        <p className="my-3 text-sm text-ink/55">A versão assinada continua valendo até a nova ser assinada.</p>{editor("Salvar versão nova")}</details>
        : editor()}

    {older.length > 0 && <details className="card p-5"><summary className="cursor-pointer text-sm font-semibold">Versões anteriores ({older.length})</summary>
      <ul className="mt-3 space-y-3 text-sm">{older.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3"><span>Versão {c.version} · {STATUS[c.status]} · {money(c.total)}</span><Files row={c} /></li>)}</ul>
    </details>}
  </div>;
}

export async function ContractPage({ orderId, ok, error }: { orderId: string; ok?: string; error?: string }) {
  const screen = await loadContract(await getRequestClient(), orderId);
  if (!screen) notFound();
  return <ContractView screen={screen} ok={ok} error={error} />;
}

export async function ContractTemplatePage({ ok, error }: { ok?: string; error?: string }) {
  const db = await getRequestClient();
  const [template, company] = await Promise.all([loadContractTemplate(db), loadCompany(db)]);
  const initial = { ...EMPTY_TEMPLATE, ...(template ?? { contractor: contractorText(company) }) };
  return <div className="mx-auto w-full max-w-4xl space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold text-forest">Contratos</p><h1 className="mt-2 text-3xl font-semibold">Modelo do contrato</h1><p className="mt-1 text-sm text-ink/55">As cláusulas que todo contrato novo traz. Mudar aqui não altera contratos já salvos.</p></div>
      <Link className="button-ghost" href="/obras">Quadro de obras</Link>
    </div>
    <Messages ok={ok} error={error} />
    <ContractTemplateEditor key={JSON.stringify(template?.blocks?.length ?? 0) + (ok ?? "")} initial={initial} />
  </div>;
}
