"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CheckCircle2, CloudOff, History, Loader2, Trash2, TriangleAlert } from "lucide-react";
import type { useQuoteAutosave } from "@/lib/quote-draft";
import { DRAFT_API, listLocal, readLocal, removeLocal, removeLocalById, writeLocal, acknowledgeLocal, draftHeaders, type DraftKind } from "@/lib/quote-draft-store";
import { confirmAction } from "@/components/ui-feedback/confirm";
import { money } from "@/lib/utils";

type Autosave = ReturnType<typeof useQuoteAutosave>;
const when = (iso: string) => {
  const date = new Date(iso), time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? `hoje às ${time}` : `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${time}`;
};

/** Linha "salvo automaticamente", perto do botão de salvar. */
export function DraftStatusLine({ autosave }: { autosave: Pick<Autosave, "status" | "savedAt"> }) {
  const { status, savedAt } = autosave;
  const [Icon, text, tone] = status === "salvando" ? [Loader2, "Salvando…", "text-ink/55"]
    : status === "salvo" ? [CheckCircle2, `Salvo automaticamente ${savedAt ? when(savedAt) : ""}`, "text-emerald-700"]
    : status === "neste-computador" ? [CloudOff, "Salvo neste computador. Envia ao sistema quando a conexão voltar.", "text-amber-700"]
    : status === "conflito" ? [TriangleAlert, "Outra versão existe no sistema. Sua cópia local foi preservada; confira antes de continuar.", "text-amber-700"]
    : status === "sessao" ? [CloudOff, "Sessão alterada. Rascunho preservado neste dispositivo; entre novamente na conta original e recarregue.", "text-amber-700"]
    : status === "falhou" ? [TriangleAlert, "Não consegui salvar automaticamente. Não feche a tela antes de salvar.", "text-red-700"]
    : [CheckCircle2, "Tudo o que você mudar é salvo automaticamente.", "text-ink/55"];
  return <p role="status" className={`flex items-start gap-1.5 text-xs ${tone}`}><Icon className={`mt-px h-3.5 w-3.5 shrink-0 ${status === "salvando" ? "animate-spin" : ""}`} />{text}</p>;
}

/** Aviso no topo quando o que está na tela veio de um rascunho. */
export function DraftNoticeBanner({ autosave, editing }: { autosave: Pick<Autosave, "notice" | "remove" | "status" | "blocked" | "useServerCopy">; editing?: boolean }) {
  const { notice, remove, status, blocked, useServerCopy } = autosave;
  if(status==="conflito" || (blocked && status==="falhou")) return <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">Confira as duas versões antes de salvar.</p><p className="mt-1">O envio foi interrompido para evitar substituir outro rascunho. Revise ou copie as informações que estão nesta tela. Você pode abrir a versão do sistema em outro dispositivo ou descartar somente esta cópia local.</p><button type="button" className="button-ghost mt-3" onClick={async()=>{if(await confirmAction({message:"Descartar apenas as alterações deste dispositivo e recarregar a versão do sistema?",confirmLabel:"Usar versão do sistema"}))useServerCopy()}}>Usar versão do sistema</button></div>;
  if(status==="sessao")return <p role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Entre novamente com a conta original e recarregue esta tela para retomar o salvamento.</p>;
  if (!notice) return null;
  if (notice.type === "ja-salvo") return <div role="status" className="mb-4 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
    Esse rascunho já foi salvo como orçamento. <a className="font-semibold underline" href={`/orcamentos/${notice.quoteId}`}>Abrir o orçamento</a>
  </div>;
  const discard = async () => {
    const ok = await confirmAction({ message: editing ? "Descartar as alterações recuperadas e voltar ao orçamento salvo?" : "Descartar este rascunho e começar um orçamento em branco?", confirmLabel: "Descartar" });
    if (!ok) return;
    await remove();
    window.location.assign(window.location.pathname);
  };
  return <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
    <History className="h-4 w-4 shrink-0" />
    <span className="min-w-0 flex-1">Recuperamos o que você tinha preenchido ({when(notice.at)}).{notice.changed ? " Atenção: o orçamento foi alterado depois disso, confira antes de salvar." : ""}</span>
    <button type="button" className="font-semibold underline" onClick={() => void discard()}>{editing ? "Voltar à versão salva" : "Descartar e começar em branco"}</button>
  </div>;
}

type Row = { id: string; kind: DraftKind; quote_id: string | null; title: string; total: number; saved_at: string };
const KIND_LABEL: Record<DraftKind, string> = { calhas: "Calhas", esquadrias: "Esquadrias", triagem: "Rascunho da Lia" };
const hrefOf = (row: Row) => row.quote_id ? `/orcamentos/${row.quote_id}/editar` : `/orcamentos/${row.kind}?rascunho=${row.id}`;

/** Lista do que ficou preenchido e ainda não foi salvo como orçamento. */
export function UnfinishedQuotes({ userId, kind, exclude, className = "" }: { userId: string; kind?: DraftKind; exclude?: string; className?: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const open = useRef(exclude);
  open.current = exclude;
  const load = useCallback(async () => {
    let server: Row[] | null = null;
    try {
      const response = await fetch(DRAFT_API, { cache: "no-store", headers:draftHeaders(userId) });
      if (response.ok) server = (await response.json()).drafts ?? null;
    } catch { /* sem internet: mostra os deste computador */ }
    const merged = new Map<string, Row>((server ?? []).map((row) => [row.id, row]));
    for (const local of listLocal(userId)) {
      if (local.id === open.current) continue; // o que está aberto na tela cuida de si mesmo
      const remote = merged.get(local.id);
      if (local.synced) {
        // Já tinha chegado ao sistema e sumiu da lista: foi salvo ou descartado.
        if (server && !remote && server.length < 100) removeLocal(userId, local.id);
        else if (!server) merged.set(local.id, local);
        continue;
      }
      if(local.conflict || (remote && Date.parse(local.saved_at)<=Date.parse(remote.saved_at))) {
        if(!local.conflict && remote && Date.parse(local.saved_at)<Date.parse(remote.saved_at))writeLocal(userId,{...local,conflict:true});
        merged.set(local.id,{...local,title:local.title||remote?.title||""});
        continue;
      }
      if (!remote || Date.parse(local.saved_at) > Date.parse(remote.saved_at)) {
        merged.set(local.id, { ...local, title: local.title || remote?.title || "" });
        if (server) void sendLocal(userId, local.id);
      }
    }
    setRows([...merged.values()].sort((a, b) => b.saved_at.localeCompare(a.saved_at)));
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  const visible = rows.filter((row) => row.id !== exclude && (!kind || (!row.quote_id && row.kind === kind)));
  if (!visible.length) return null;
  const discard = async (row: Row) => {
    if (!(await confirmAction({ message: `Descartar o rascunho de ${row.title || "cliente não informado"}?`, confirmLabel: "Descartar" }))) return;
    removeLocal(userId, row.id);
    try { await fetch(`${DRAFT_API}?id=${row.id}`, { method: "DELETE", headers:draftHeaders(userId) }); } catch { /* volta na próxima carga */ }
    setRows((current) => current.filter((item) => item.id !== row.id));
  };
  return <section aria-label="Orçamentos não finalizados" className={`card border-amber-200 p-4 ${className}`}>
    <h2 className="text-sm font-semibold">Orçamentos não finalizados ({visible.length})</h2>
    <p className="mt-1 text-xs text-ink/55">Salvos automaticamente. Continue de onde parou.</p>
    <ul className="mt-2 max-h-72 divide-y overflow-y-auto">
      {visible.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
        <span className="min-w-0 flex-1"><b className="block truncate">{row.title || "Cliente não informado"}</b>
          <small className="text-ink/55">{KIND_LABEL[row.kind]}{row.quote_id && row.kind !== "triagem" ? " · alteração não salva" : ""} · {money(Number(row.total))} · {when(row.saved_at)}</small></span>
        {/* Carga completa de propósito: abre a tela limpa, já com este rascunho. */}
        <a className="button px-3 py-1.5 text-xs" href={hrefOf(row)}>Continuar</a>
        <button type="button" className="button-ghost p-2 text-red-700" aria-label={`Descartar rascunho de ${row.title || "cliente não informado"}`} onClick={() => void discard(row)}><Trash2 className="h-4 w-4" /></button>
      </li>)}
    </ul>
  </section>;
}

/** Rascunho que ficou só neste computador (queda de internet) sobe para o sistema. */
async function sendLocal(userId: string, id: string) {
  const local = readLocal(userId,id);
  if (!local || local.conflict) return;
  const { v: _v, synced: _s, ...body } = local;
  try {
    const response = await fetch(DRAFT_API, { method: "PUT", headers: draftHeaders(userId), body: JSON.stringify(body) });
    if (!response.ok) return;
    const result = await response.json();
    if (["ok","old","saved"].includes(result.status)) acknowledgeLocal(userId,local,result.status);
  } catch { /* tenta na próxima */ }
}

/** Depois que o orçamento é salvo de verdade, apaga a cópia deste computador. */
export function SavedDraftCleanup() {
  const params = useSearchParams(), pathname = usePathname();
  const id = params.get("rascunho-salvo");
  useEffect(() => {
    if (!id) return;
    removeLocalById(id);
    const url = new URL(window.location.href);
    url.searchParams.delete("rascunho-salvo");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [id, pathname]);
  return null;
}
