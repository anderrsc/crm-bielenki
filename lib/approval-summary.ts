// QA-010: resumo do que a aprovação vai gerar, calculado dos mesmos campos e da mesma normalização que o servidor usa.
import { normalizeApprovalTerms } from "@/lib/approval-terms";

export type ApprovalFields = { total: number; method: string; entryPercent: string; entryDue: string; parts: string; firstDue: string; production: string; installation: string };
export type ApprovalSummary = { lines: string[]; missing: { id: string; label: string }[] };

const num = (v: string) => { const n = Number(String(v).replace(",", ".")); return v.trim() !== "" && Number.isFinite(n) ? n : null; };
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (iso: string) => iso.split("-").reverse().join("/");

export function approvalSummary(f: ApprovalFields, pickup: boolean): ApprovalSummary {
  const lines: string[] = [];
  const missing: { id: string; label: string }[] = [];
  const t = normalizeApprovalTerms(num(f.entryPercent), num(f.parts));
  const cents = Math.round(f.total * 100);
  lines.push(`Total: ${brl(f.total)}${f.method ? ` · ${f.method}` : ""}`);
  if (!f.method) missing.push({ id: "aprov-payment_method", label: "Escolha a forma de pagamento" });
  if (t.entry === null) missing.push({ id: "aprov-entry_percent", label: "Informe a entrada (use 0 se não houver)" });
  else {
    const entryCents = Math.round((cents * t.entry) / 100);
    const rest = cents - entryCents;
    if (t.entry >= 100) lines.push(`À vista: ${brl(entryCents / 100)}${f.entryDue ? `, vence ${day(f.entryDue)}` : ""}`);
    else {
      if (t.entry > 0) lines.push(`Entrada de ${t.entry}%: ${brl(entryCents / 100)}${f.entryDue ? `, vence ${day(f.entryDue)}` : ""}`);
      const parts = t.parts ?? 1;
      lines.push(`Saldo ${brl(rest / 100)} em ${parts}x de ${brl(Math.round(rest / parts) / 100)}${f.firstDue ? `, a partir de ${day(f.firstDue)}` : ""}`);
      if (!f.firstDue) missing.push({ id: "aprov-first_due_date", label: "Informe o vencimento da 1ª parcela" });
    }
    if (t.entry > 0 && !f.entryDue) missing.push({ id: "aprov-entry_due_date", label: "Informe o vencimento da entrada" });
  }
  if (f.production) lines.push(`${pickup ? "Retirada" : "Produção"}: ${day(f.production)}`);
  else missing.push({ id: "aprov-production_deadline", label: pickup ? "Informe a data de retirada" : "Informe o prazo de produção" });
  if (!pickup) { if (f.installation) lines.push(`Instalação prevista: ${day(f.installation)}`); }
  lines.push(pickup ? "Gera: venda, pedido, produção e financeiro" : "Gera: venda, pedido, produção, instalação e financeiro");
  return { lines, missing };
}
