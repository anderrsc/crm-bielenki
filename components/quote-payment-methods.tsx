"use client";
// CRM-007: a forma de pagamento é uma escolha só. Grava em quotes.payment_method, a mesma que a aprovação confere.
import { useEffect, useState, useTransition } from "react";
import { updateQuotePaymentMethod } from "@/app/(crm)/actions";

export const QUOTE_PAYMENT_OPTIONS = ["pix", "cartao", "cheque", "dinheiro", "transferencia"] as const;

export function QuotePaymentMethods({ quoteId, selected, labels }: { quoteId: string; selected: string | null; labels: Record<string, string> }) {
  const [pending, startTransition] = useTransition();
  // A escolha aparece marcada na hora; quando a página volta do servidor, vale o que ficou gravado.
  const [current, setCurrent] = useState(selected);
  useEffect(() => setCurrent(selected), [selected]);

  function choose(method: string) {
    setCurrent(method);
    const formData = new FormData();
    formData.set("quote_id", quoteId);
    formData.set("payment_method", method);
    startTransition(() => updateQuotePaymentMethod(formData));
  }

  return (
    <div className="quote-pay-icons" role="radiogroup" aria-label="Forma de pagamento (escolha uma)">
      {QUOTE_PAYMENT_OPTIONS.map((method) => {
        const isChecked = current === method;
        return (
          <label key={method} className={`quote-pay-item${isChecked ? "" : " no-print"}`} data-checked={isChecked}>
            <input
              type="radio"
              name={`pagamento-${quoteId}`}
              className="no-print"
              checked={isChecked}
              disabled={pending}
              onChange={() => choose(method)}
            />
            <span>{labels[method] || method}</span>
          </label>
        );
      })}
      {!current && <span className="quote-pay-item quote-pay-empty">—</span>}
    </div>
  );
}
