// Painel de aprovação (CRM-006): lista o que falta e recolhe pagamento, prazos e datas antes de aprovar.
import { CheckCircle2, AlertCircle } from "lucide-react";
import { approveQuote, saveApprovalDraft } from "@/app/(crm)/actions";
import { ConfirmButton } from "@/components/confirm-button";
import { getRequestClient } from "@/lib/supabase/server";
import { FormMemory } from "@/components/form-memory";
import { ApprovalSummaryLive } from "@/components/approval-summary";

type Issue = { campo: string; mensagem: string };
type Terms = {
  payment_method: string | null; entry_percent: number | null; entry_due_date: string | null; installments_count: number | null;
  client_id: string | null; client_site_id: string | null;
  sale_types: { requires_installation: boolean | null; requires_production: boolean | null } | null;
  first_due_date: string | null; production_deadline: string | null; installation_date: string | null; sent_at: string | null; total: number | null;
};
const METHODS: Array<[string, string]> = [["pix", "Pix"], ["cartao", "Cartão"], ["cheque", "Cheque"], ["dinheiro", "Dinheiro"], ["transferencia", "Transferência"]];
// Pendência → id do campo que o link leva.
// Pendências que se resolvem fora deste painel (cliente e itens do orçamento): sem link.
const NO_FIELD = new Set(["cliente", "itens"]);
const FIELD_ID: Record<string, string> = { telefone: "aprov-telefone", endereco: "aprov-endereco" };

export async function QuoteApprovalPanel({ quoteId }: { quoteId: string }) {
  const db = await getRequestClient();
  const [{ data: issuesRaw, error: issuesError }, { data: terms, error: termsError }] = await Promise.all([
    db.rpc("quote_approval_issues", { p_quote_id: quoteId }),
    db.from("quotes").select("payment_method,entry_percent,entry_due_date,installments_count,first_due_date,production_deadline,installation_date,sent_at,total,client_id,client_site_id,sale_types(requires_installation,requires_production)").eq("id", quoteId).single(),
  ]);
  // Se o banco não respondeu, nunca diz "tudo certo": avisa e não oferece aprovar às cegas.
  const unavailable = !!issuesError || !!termsError || !Array.isArray(issuesRaw);
  const issues = (Array.isArray(issuesRaw) ? issuesRaw : []) as Issue[];
  const t = (terms ?? {}) as Terms;
  // Venda para retirar na empresa: sem instalação. O banco já não cobra endereço nem data de instalação.
  const pickup = t.sale_types?.requires_installation === false;
  const missing = new Set(issues.map((i) => i.campo));
  const href = (campo: string) => `#${FIELD_ID[campo] ?? `aprov-${campo}`}`;
  return <section id="aprovacao" className="no-print mb-4 rounded-xl border border-ink/10 p-4">
    <h2 className="text-lg font-semibold">Aprovação do orçamento</h2>
    {unavailable
      ? <p className="mt-2 flex items-center gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert"><AlertCircle className="h-4 w-4"/>Não consegui conferir os dados deste orçamento agora. Atualize a página; se continuar, avise o suporte.</p>
      : issues.length > 0
      ? <div className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status"><p className="flex items-center gap-2 font-semibold"><AlertCircle className="h-4 w-4"/>Falta para aprovar:</p>
          <ul className="mt-1 list-disc pl-5">{issues.map((i) => <li key={i.campo + i.mensagem}>{!NO_FIELD.has(i.campo) ? <a className="underline" href={href(i.campo)}>{i.mensagem}</a> : i.mensagem}</li>)}</ul></div>
      : <p className="mt-2 flex items-center gap-2 text-sm text-green-800"><CheckCircle2 className="h-4 w-4"/>Tudo certo para aprovar.</p>}
    {!unavailable && <form className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <FormMemory id={`aprovacao-${quoteId}`}/>
      <input type="hidden" name="quote_id" value={quoteId}/>
      <input type="hidden" name="client_id" value={t.client_id ?? ""}/>
      <input type="hidden" name="client_site_id" value={t.client_site_id ?? ""}/>
      {missing.has("endereco") && <label id="aprov-endereco" className="text-sm sm:col-span-2">Endereço da obra (rua e número)
        <input name="address" maxLength={200} className="field mt-1 w-full" placeholder="Ex.: Rua das Flores, 120 - Centro"/></label>}
      {missing.has("telefone") && <label id="aprov-telefone" className="text-sm">Telefone do cliente (com DDD)
        <input name="phone" inputMode="tel" maxLength={20} className="field mt-1 w-full" placeholder="(47) 99999-0000"/></label>}
      <label id="aprov-payment_method" className="text-sm">Forma de pagamento (escolha uma)
        <select key={t.payment_method ?? "nenhuma"} name="payment_method" className="field mt-1 w-full" defaultValue={t.payment_method ?? ""}><option value="">Escolher…</option>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label id="aprov-entry_percent" className="text-sm">Entrada (% do total)
        <input name="entry_percent" type="number" min={0} max={100} step="0.01" className="field mt-1 w-full" defaultValue={t.entry_percent ?? ""} placeholder="0 se não houver"/></label>
      <label id="aprov-entry_due_date" className="text-sm">Vencimento da entrada
        <input name="entry_due_date" type="date" className="field mt-1 w-full" defaultValue={t.entry_due_date ?? ""}/></label>
      <label id="aprov-installments_count" className="text-sm">Parcelas do saldo
        <input name="installments_count" type="number" min={0} max={60} className="field mt-1 w-full" defaultValue={t.installments_count ?? ""}/></label>
      <label id="aprov-first_due_date" className="text-sm">Vencimento da 1ª parcela (as demais, de mês em mês)
        <input name="first_due_date" type="date" className="field mt-1 w-full" defaultValue={t.first_due_date ?? ""}/></label>
      <label id="aprov-production_deadline" className="text-sm">{pickup ? "Data de retirada (prazo de produção)" : "Prazo de produção"}
        <input name="production_deadline" type="date" className="field mt-1 w-full" defaultValue={t.production_deadline ?? ""}/></label>
      {!pickup && <label id="aprov-installation_date" className="text-sm">Data prevista de instalação
        <input name="installation_date" type="date" className="field mt-1 w-full" defaultValue={t.installation_date ?? ""}/></label>}
      {!t.sent_at && <label className="flex items-start gap-2 text-sm sm:col-span-2 lg:col-span-3"><input type="checkbox" name="external_confirmed" value="1" className="mt-1"/>
        <span>Este orçamento ainda não foi enviado. Confirmo que o cliente aprovou <b>fora do sistema</b> (isso fica registrado no histórico).</span></label>}
      <ApprovalSummaryLive total={Number(t.total ?? 0)} pickup={pickup}/>
      <div className="sm:col-span-2 lg:col-span-3">
        <ConfirmButton formAction={approveQuote} className="button" message="Aprovar gera venda, pedido, produção e as parcelas combinadas. Confirmar aprovação?"><CheckCircle2 className="h-4 w-4"/> Salvar e aprovar orçamento</ConfirmButton>
        <button type="submit" formAction={saveApprovalDraft} className="button-ghost ml-2">Salvar sem aprovar</button></div>
    </form>}
  </section>;
}
