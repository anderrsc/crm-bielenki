"use client";
// Respostas prontas dentro de Textos padrão: a mesma lista do botão ⚡ do Atendimento.
import { useEffect, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { deleteQuickReply, listQuickReplies, saveQuickReply, type QuickReply } from "@/app/(crm)/quick-replies-actions";
import { confirmAction } from "@/components/ui-feedback/confirm";

export function QuickRepliesEditor() {
  const [replies, setReplies] = useState<QuickReply[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    listQuickReplies().then((r) => (r.ok ? setReplies(r.replies) : setError(r.error))).catch(() => setError("Não consegui carregar as respostas."));
  }, []);
  return <div className="space-y-3">
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!replies && !error && <p className="text-sm text-ink/55">Carregando…</p>}
    {replies?.map((reply) => <Reply key={reply.id} reply={reply}
      onSaved={(saved) => setReplies((list) => (list ?? []).map((x) => x.id === saved.id ? saved : x))}
      onRemoved={() => setReplies((list) => (list ?? []).filter((x) => x.id !== reply.id))} />)}
    {adding
      ? <Reply onSaved={(saved) => { setReplies((list) => [...(list ?? []), saved]); setAdding(false); }} onRemoved={() => setAdding(false)} />
      : replies && <button type="button" className="button-ghost w-full justify-center" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Nova resposta</button>}
  </div>;
}

function Reply({ reply, onSaved, onRemoved }: { reply?: QuickReply; onSaved: (reply: QuickReply) => void; onRemoved: () => void }) {
  const [shortcut, setShortcut] = useState(reply?.shortcut ?? "");
  const [body, setBody] = useState(reply?.body ?? "");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const changed = shortcut !== (reply?.shortcut ?? "") || body !== (reply?.body ?? "");
  async function save() {
    setBusy(true);
    const r = await saveQuickReply({ id: reply?.id, shortcut, body });
    setBusy(false);
    if (!r.ok) return setStatus(r.error);
    setShortcut(r.reply.shortcut); setBody(r.reply.body); setStatus("Salvo."); onSaved(r.reply);
  }
  async function remove() {
    if (!reply) return onRemoved();
    if (!(await confirmAction({ message: `Apagar a resposta /${reply.shortcut}?`, confirmLabel: "Apagar" }))) return;
    const r = await deleteQuickReply(reply.id);
    if (!r.ok) return setStatus(r.error);
    onRemoved();
  }
  const name = reply ? `/${reply.shortcut}` : "nova resposta";
  return <div className="space-y-2 rounded-xl border border-sand/80 p-3">
    <input className="field" aria-label={`Atalho de ${name}`} placeholder="atalho (ex.: pix)" maxLength={30} value={shortcut} onChange={(e) => { setShortcut(e.target.value); setStatus(""); }} />
    <textarea className="field" aria-label={`Mensagem de ${name}`} placeholder="Mensagem. Use {nome} para o nome do cliente." rows={4} maxLength={2000} value={body} onChange={(e) => { setBody(e.target.value); setStatus(""); }} />
    <div className="flex items-center gap-2">
      <p role="status" className="mr-auto text-xs text-ink/55">{status}</p>
      <button type="button" className="button-ghost" onClick={() => void remove()} aria-label={reply ? `Apagar ${name}` : "Cancelar"}>{reply ? <Trash2 className="h-4 w-4" /> : "Cancelar"}</button>
      <button type="button" className="button" disabled={busy || !changed} onClick={() => void save()}><Save className="h-4 w-4" />Salvar</button>
    </div>
  </div>;
}
