"use client";
import { useEffect, useRef, useState } from "react";
import { approvalSummary, type ApprovalSummary } from "@/lib/approval-summary";

/** Dentro do <form> de aprovação: mostra, ao vivo, o que será gerado e o que ainda falta preencher (com link para o campo). */
export function ApprovalSummaryLive({ total, pickup }: { total: number; pickup: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState<ApprovalSummary | null>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => {
      const v = (n: string) => String((form.elements.namedItem(n) as HTMLInputElement | null)?.value ?? "");
      const sel = form.elements.namedItem("payment_method") as HTMLSelectElement | null;
      setS(approvalSummary({ total, method: sel?.selectedOptions?.[0]?.value ? sel.selectedOptions[0].text : "", entryPercent: v("entry_percent"), entryDue: v("entry_due_date"), parts: v("installments_count"), firstDue: v("first_due_date"), production: v("production_deadline"), installation: v("installation_date") }, pickup));
    };
    read();
    form.addEventListener("input", read); form.addEventListener("change", read);
    return () => { form.removeEventListener("input", read); form.removeEventListener("change", read); };
  }, [total, pickup]);
  return <div ref={ref} className="sm:col-span-2 lg:col-span-3" data-testid="approval-summary" aria-live="polite">
    {s && <>
      {s.missing.length > 0 && <div className="mb-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><p className="font-semibold">Ainda falta preencher:</p>
        <ul className="mt-1 list-disc pl-5">{s.missing.map((m) => <li key={m.id}><a className="underline" href={`#${m.id}`}>{m.label}</a></li>)}</ul></div>}
      <div className="rounded-lg bg-cream p-3 text-sm"><p className="font-semibold">Resumo do que será gerado</p>
        <ul className="mt-1 space-y-0.5">{s.lines.map((l) => <li key={l}>{l}</li>)}</ul></div>
    </>}
  </div>;
}
