"use client";
// Cartão de uma compra no computador/tablet da produção: botões grandes e confirmação em dois toques.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileDown, PackageCheck } from "lucide-react";
import { confirmArrival } from "@/app/(crm)/arrival-actions";
import { SubmitButton } from "@/components/submit-button";
import { fromText, quantityText, whenText, worksText, type Arrival } from "@/lib/arrivals";
import { shortDate } from "@/lib/utils";

const BIG = "min-h-12 justify-center text-base";

export function ArrivalCard({ arrival, today, canConfirm }: { arrival: Arrival; today: string; canConfirm: boolean }) {
  const waiting = arrival.items.filter((i) => Number(i.pending) > 0);
  const [mode, setMode] = useState<"ver" | "tudo" | "parte">("ver");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const chosen = mode === "tudo"
    ? waiting.map((i) => ({ id: i.id, quantity: Number(i.pending) }))
    : waiting.filter((i) => i.id in picked).map((i) => ({ id: i.id, quantity: Number(picked[i.id].replace(",", ".")) }));
  const valid = chosen.length > 0 && chosen.every((c) => c.quantity > 0 && c.quantity <= Number(waiting.find((i) => i.id === c.id)?.pending));
  const late = arrival.pending && !!arrival.expected_at && arrival.expected_at < today;
  const close = () => { setMode("ver"); setPicked({}); };

  return <article className={`card flex flex-col p-4 ${late ? "border-red-300" : ""}`} aria-label={`Compra ${arrival.number}`}>
    <p className={`text-lg font-semibold ${late ? "text-red-700" : arrival.pending ? "" : "text-emerald-700"}`}>{whenText(arrival, today)}</p>
    <p className="mt-1 text-base font-semibold">De: {fromText(arrival)}</p>
    <p className="text-sm text-ink/65">{worksText(arrival.works)}</p>
    <p className="text-xs text-ink/45">Compra {arrival.number}{arrival.ordered_at ? ` · pedida em ${shortDate(arrival.ordered_at)}` : ""}</p>

    <details className="mt-3" open={arrival.pending && (arrival.items.length <= 8 || mode === "parte")}>
      <summary className="cursor-pointer py-1 text-sm font-semibold">{arrival.items.length === 1 ? "1 item" : `${arrival.items.length} itens`}{arrival.pending && waiting.length !== arrival.items.length ? ` · faltam ${waiting.length}` : ""}</summary>
      <ul className="mt-1 divide-y border-t">{arrival.items.map((i) => {
        const open = Number(i.pending) > 0;
        const selected = i.id in picked;
        return <li key={i.id} className="py-2">
          <div className="flex items-start gap-3">
            {mode === "parte" && open && <input type="checkbox" className="mt-1 h-7 w-7 shrink-0" aria-label={`Chegou ${i.description}`} checked={selected}
              onChange={(e) => setPicked((p) => { const next = { ...p }; if (e.target.checked) next[i.id] = String(Number(i.pending)); else delete next[i.id]; return next; })} />}
            {!open && <Check aria-label="Já chegou" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />}
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold">{i.description}</p>
              <p className="text-xs text-ink/55">{i.code ? `Código ${i.code} · ` : ""}{open ? `falta ${quantityText(i.pending, i.unit)}${Number(i.received) > 0 ? ` (já chegou ${quantityText(i.received, i.unit)})` : ""}` : `chegou ${quantityText(i.received, i.unit)}`}</p>
            </div>
          </div>
          {mode === "parte" && selected && <label className="mt-2 flex items-center gap-2 pl-10 text-sm">Quantas chegaram
            <input className="field w-28 text-base" type="number" inputMode="decimal" min="0.001" step="0.001" max={Number(i.pending)} value={picked[i.id]}
              onChange={(e) => setPicked((p) => ({ ...p, [i.id]: e.target.value }))} aria-label={`Quantidade que chegou de ${i.description}`} />
            <span className="text-ink/55">{i.unit}</span></label>}
        </li>;
      })}</ul>
    </details>

    {arrival.last_arrival && <p className="mt-2 rounded-lg bg-cream p-2 text-xs text-ink/70">Última confirmação: {shortDate(arrival.last_arrival.at)}{arrival.last_arrival.by ? ` por ${arrival.last_arrival.by}` : ""}{arrival.last_arrival.note ? ` · ${arrival.last_arrival.note}` : ""}</p>}

    <div className="mt-auto pt-3">
      {canConfirm && waiting.length > 0 && mode === "ver" && <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={`button ${BIG}`} onClick={() => setMode("tudo")}><PackageCheck className="h-5 w-5" />Chegou tudo</button>
        <button type="button" className={`button-ghost ${BIG}`} onClick={() => setMode("parte")}>Chegou só parte</button>
      </div>}
      {canConfirm && mode !== "ver" && <form action={confirmArrival} className="rounded-xl border bg-cream/60 p-3">
        <input type="hidden" name="po_id" value={arrival.id} />
        <input type="hidden" name="items" value={JSON.stringify(chosen)} />
        <p className="text-sm font-semibold">{mode === "tudo" ? `Confirmar que chegou tudo o que faltava (${waiting.length === 1 ? "1 item" : `${waiting.length} itens`})?` : "Marque acima o que chegou e confira as quantidades."}</p>
        <label className="mt-2 block"><span className="label">Observação (falta, defeito, onde guardou)</span><input name="note" className="field text-base" maxLength={300} /></label>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {valid ? <SubmitButton className={`button ${BIG}`}>{mode === "tudo" ? "Sim, chegou tudo" : `Confirmar ${chosen.length === 1 ? "1 item" : `${chosen.length} itens`}`}</SubmitButton>
            : <button type="button" className={`button ${BIG} opacity-50`} disabled>Marque o que chegou</button>}
          <button type="button" className={`button-ghost ${BIG}`} onClick={close}>Voltar</button>
        </div>
      </form>}
      <a className="button-ghost mt-2 w-full justify-center" href={`/api/chegadas/pdf?compra=${arrival.id}`}><FileDown className="h-4 w-4" />PDF desta compra</a>
    </div>
  </article>;
}

/** O tablet fica ligado na produção: busca compras novas sozinho enquanto a tela está visível. */
export function AutoRefresh({ minutes = 3 }: { minutes?: number }) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    const timer = window.setInterval(refresh, minutes * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [router, minutes]);
  return null;
}
