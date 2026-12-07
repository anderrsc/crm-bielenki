"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { DRAFT_API, readLocal, removeLocal, writeLocal, acknowledgeLocal, draftHeaders, canonicalDraftData, type DraftKind, type LocalDraft } from "./quote-draft-store";

export type DraftStatus = "limpo" | "salvando" | "salvo" | "neste-computador" | "falhou" | "conflito" | "sessao";
export type DraftNotice = null | { type: "recuperado"; at: string; changed: boolean } | { type: "ja-salvo"; quoteId: string };

const SEND_DELAY = 1200;
const RETRY_DELAY = 8000;

type Options<T> = {
  userId: string;
  kind: DraftKind;
  /** Orçamento já existente em edição; novo orçamento não tem. */
  quoteId?: string;
  /** Versão do orçamento salvo que serviu de base (updated_at). */
  baseVersion?: string | null;
  data: T;
  title: string;
  total: number;
  restore: (data: Partial<T>) => void;
};

/**
 * Salva o orçamento a cada alteração: na hora neste computador e, logo depois, no sistema.
 * Ao reabrir (queda de energia, aba fechada, publicação nova) devolve tudo como estava.
 */
export function useQuoteAutosave<T extends object>(options: Options<T>) {
  const { kind, quoteId, data } = options;
  const userId = options.userId || "local";
  const latest = useRef(options);
  latest.current = options;

  const [draftId, setDraftId] = useState("");
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<DraftStatus>("limpo");
  const [savedAt, setSavedAt] = useState("");
  const [notice, setNotice] = useState<DraftNotice>(null);

  const serialized = canonicalDraftData(data);
  const original = useRef(serialized);
  const known = useRef(serialized);
  const id = useRef("");
  const pending = useRef<LocalDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef(false);
  const conflict = useRef(false);
  const wrongSession = useRef(false);
  const stopped = useRef(false);
  const submitted = useRef(false);
  const edited = useRef(false);
  const localOk = useRef(true);
  const gone = useRef(false);

  const send = useCallback(async (leaving = false) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const draft = pending.current;
    if (!draft || stopped.current || conflict.current || wrongSession.current || sending.current) return;
    sending.current = true;
    const { v: _v, synced: _s, ...body } = draft;
    const text = JSON.stringify(body);
    let result: { status?: string; quote_id?: string } | null = null;
    let expiredSession = false;
    try {
      // keepalive deixa o envio terminar mesmo com a aba fechando (limite do navegador: 64 KB).
      const response = await fetch(DRAFT_API, { method: "PUT", headers: draftHeaders(userId), body: text, keepalive: leaving && text.length < 60_000 });
      if (response.ok) result = await response.json();
      else if (response.status === 401 || response.status === 403) expiredSession = true;
    } catch { /* sem internet: fica neste computador e tenta de novo */ }
    sending.current = false;
    if (stopped.current) return;
    if (expiredSession) {
      wrongSession.current = true;
      setStatus(localOk.current ? "sessao" : "falhou");
      return;
    }
    if (result?.status === "old") {
      // Uma resposta antiga pode corresponder ao mesmo conteúdo, por exemplo
      // quando outra aba concluiu a sincronização. Verificar antes de bloquear.
      sending.current=true;
      try {
        const check=await fetch(`${DRAFT_API}?id=${draft.id}`,{cache:"no-store",headers:draftHeaders(userId)});
        if(check.ok){
          const {draft:remote}=await check.json();
          if(!stopped.current&&pending.current===draft&&remote&&!remote.saved_quote_id&&canonicalDraftData(remote.data)===canonicalDraftData(draft.data)){
            pending.current=null;
            if(acknowledgeLocal(userId,draft,"ok"))setStatus("salvo");else setStatus("neste-computador");
            sending.current=false;return;
          }
        }
      }catch { /* Não presumir equivalência quando a consulta falha. */ }
      sending.current=false;
      if(stopped.current)return;
      // O servidor tem outra versão. Não mostrar "salvo" nem enviar uma nova
      // revisão automaticamente antes de o funcionário conferir.
      conflict.current = true;
      const current = pending.current;
      if (current) {
        localOk.current = writeLocal(userId,{...current,synced:false,conflict:true});
        pending.current = {...current,synced:false,conflict:true};
      }
      setStatus(localOk.current ? "conflito" : "falhou");
      return;
    }
    if (result?.status === "saved" && result.quote_id) {
      if (!submitted.current && !draft.quote_id) setNotice({ type: "ja-salvo", quoteId: result.quote_id });
      if (pending.current === draft) pending.current = null;
      return;
    }
    if (result?.status === "ok") {
      if (pending.current === draft) {
        pending.current = null;
        // Outra tela pode já ter gravado algo mais novo neste computador: não passa por cima.
        acknowledgeLocal(userId, draft, "ok");
        setStatus("salvo");
      } else if (!timer.current) timer.current = setTimeout(() => void send(), SEND_DELAY);
      return;
    }
    setStatus(localOk.current ? "neste-computador" : "falhou");
    if (!gone.current && !timer.current) timer.current = setTimeout(() => { timer.current = null; void send(); }, RETRY_DELAY);
  }, [userId]);

  // Ao abrir: recupera o rascunho deste computador e confere se o sistema tem um mais novo.
  useEffect(() => {
    let alive = true;
    stopped.current = false;
    conflict.current = false;
    wrongSession.current = false;
    const wanted = quoteId ?? new URLSearchParams(window.location.search).get("rascunho") ?? "";
    const current = /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : crypto.randomUUID();
    id.current = current;
    setDraftId(current);
    const apply = (draft: Pick<LocalDraft, "data" | "saved_at" | "base_version">) => {
      known.current = canonicalDraftData(draft.data);
      latest.current.restore(draft.data as Partial<T>);
      setSavedAt(draft.saved_at);
      const base = latest.current.baseVersion;
      setNotice({ type: "recuperado", at: draft.saved_at, changed: Boolean(quoteId && base && draft.base_version && base !== draft.base_version) });
    };
    const local = readLocal(userId, current);
    if (local) {
      apply(local);
      conflict.current = !!local.conflict;
      setStatus(local.conflict ? "conflito" : local.synced ? "salvo" : "neste-computador");
      if (!local.synced) pending.current = local;
    }
    setReady(true);
    if (!quoteId && !wanted) return;
    void (async () => {
      try {
        const response = await fetch(`${DRAFT_API}?id=${current}`, { cache: "no-store", headers:draftHeaders(userId) });
        if (!response.ok) {
          if (response.status===401 || response.status===403) { wrongSession.current=true; if(pending.current)setStatus("sessao"); }
          else if (pending.current) void send();
          return;
        }
        const { draft } = await response.json();
        if (!alive || edited.current) return;
        if (conflict.current) return;
        const newerHere = local && draft && Date.parse(local.saved_at) > Date.parse(draft.saved_at);
        if (draft?.saved_quote_id && !(quoteId && newerHere)) {
          // Já virou orçamento (a limpeza deste computador não chegou a acontecer).
          pending.current = null;
          removeLocal(userId, current);
          known.current = original.current;
          latest.current.restore(JSON.parse(original.current));
          setStatus("limpo"); setSavedAt("");
          if (quoteId) { setNotice(null); return; }
          setNotice({ type: "ja-salvo", quoteId: draft.saved_quote_id });
          id.current = crypto.randomUUID();
          setDraftId(id.current);
          setDraftUrl(null);
        } else if (draft && !draft.saved_quote_id && local && !local.synced && Date.parse(draft.saved_at) >= Date.parse(local.saved_at) && canonicalDraftData(draft.data)!==canonicalDraftData(local.data)) {
          conflict.current=true;
          const copy={...local,synced:false,conflict:true};
          pending.current=copy;
          localOk.current=writeLocal(userId,copy);
          setStatus(localOk.current?"conflito":"falhou");
        } else if (draft && !draft.saved_quote_id && (!local || Date.parse(draft.saved_at) > Date.parse(local.saved_at))) {
          pending.current = null;
          apply(draft);
          setStatus("salvo");
          writeLocal(userId, { v: 1, id: current, kind, quote_id: quoteId ?? null, title: draft.title ?? "", total: Number(draft.total ?? 0), data: draft.data, base_version: draft.base_version, saved_at: draft.saved_at, synced: true });
        } else if (pending.current) void send();
      } catch { /* sem internet: segue com a cópia deste computador */ if(alive&&pending.current&&!conflict.current)void send(); }
    })();
    return () => { alive = false; };
  }, [userId, quoteId, kind, send]);

  // A cada alteração.
  useEffect(() => {
    if (!ready || stopped.current || serialized === known.current) return;
    known.current = serialized;
    edited.current = true;
    submitted.current = false;
    const now = new Date().toISOString();
    const draft: LocalDraft = {
      v: 1, id: id.current, kind, quote_id: quoteId ?? null,
      title: latest.current.title, total: Math.max(0, Math.round((latest.current.total || 0) * 100) / 100),
      data: JSON.parse(serialized), base_version: latest.current.baseVersion ?? null, saved_at: now, synced: false, conflict:conflict.current,
    };
    localOk.current = writeLocal(userId, draft);
    pending.current = draft;
    setSavedAt(now);
    setStatus(conflict.current ? (localOk.current?"conflito":"falhou") : wrongSession.current ? (localOk.current?"sessao":"falhou") : "salvando");
    if (!quoteId) setDraftUrl(id.current);
    if (!conflict.current && !wrongSession.current && !timer.current) timer.current = setTimeout(() => { timer.current = null; void send(); }, SEND_DELAY);
  }, [ready, serialized, userId, kind, quoteId, send]);

  // Fechando, trocando de aba, saindo da proposta ou voltando a internet: envia o que faltar.
  useEffect(() => {
    gone.current = false;
    const leave = () => { if (!submitted.current) void send(true); };
    const hidden = () => { if (document.visibilityState === "hidden") leave(); };
    const online = () => void send();
    window.addEventListener("pagehide", leave);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidden);
      gone.current = true;
      leave();
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    };
  }, [send]);

  const stop = useCallback(() => {
    stopped.current = true;
    pending.current = null;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
  }, []);

  /** Apaga o rascunho daqui e do sistema. */
  const remove = useCallback(async () => {
    stop();
    const current = id.current;
    removeLocal(userId, current);
    try { await fetch(`${DRAFT_API}?id=${current}`, { method: "DELETE", keepalive: true, headers:draftHeaders(userId) }); } catch { /* some da lista na próxima limpeza */ }
  }, [stop, userId]);

  /** Chamar no envio do formulário: o envio ao sistema fica por conta do "Salvar". */
  const onSubmit = useCallback((event?: {preventDefault:()=>void}) => {
    if(conflict.current || wrongSession.current){event?.preventDefault();return;}
    void send();
    submitted.current = true;
  }, [send]);

  const useServerCopy=useCallback(()=>{
    stop();removeLocal(userId,id.current);
    window.location.reload();
  },[stop,userId]);

  return { draftId, savedAt, status, notice, onSubmit, remove, useServerCopy, blocked: conflict.current || wrongSession.current };
}

function setDraftUrl(id: string | null) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("rascunho") === id) return;
  if (id) url.searchParams.set("rascunho", id); else url.searchParams.delete("rascunho");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}
