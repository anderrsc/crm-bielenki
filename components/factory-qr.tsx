"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, Check, Lock, UserRound } from "lucide-react";
import { qrIssue, qrStep } from "@/app/q/[token]/actions";
import { listPending, removePending, savePending, shrinkPhoto, type PendingIssue } from "@/lib/factory-outbox";
import { DEFAULT_SCREWS, ISSUE_KINDS, brDate, checklist, conductorText, paintText, phaseName, qty, type FactoryPhase, type FactoryState } from "@/lib/factory-os";

const NAME_KEY = "os_nome";
const offline = "Sem internet. Confira o sinal e toque de novo.";

/** Nome de quem está usando este celular (fica salvo no aparelho). */
export function NamePicker({ workers, name, onPick }: { workers: string[]; name: string; onPick: (n: string) => void }) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState("");
  if (name && !open) return <div className="card flex items-center justify-between gap-3 p-4">
    <p className="flex items-center gap-2 font-semibold"><UserRound size={18} /> {name}</p>
    <button type="button" className="button-ghost" onClick={() => setOpen(true)}>Trocar nome</button>
  </div>;
  const pick = (n: string) => { const v = n.replace(/\s+/g, " ").trim(); if (v.length < 2) return; onPick(v); setOpen(false); setOther(""); };
  return <section className="card space-y-3 p-4" aria-label="Seu nome">
    <h2 className="font-semibold">Quem é você?</h2>
    {workers.length > 0 && <div className="grid grid-cols-2 gap-2">{workers.map(w => <button key={w} type="button" className="button-ghost justify-center py-3" onClick={() => pick(w)}>{w}</button>)}</div>}
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); pick(other); }}>
      <input className="field flex-1" value={other} onChange={e => setOther(e.target.value)} maxLength={60} placeholder={workers.length ? "Outro nome" : "Digite seu nome"} autoCapitalize="words" />
      <button className="button">OK</button>
    </form>
  </section>;
}

export function Info({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs font-semibold text-ink/50">{label}</dt><dd className="font-semibold">{value}</dd></div>;
}

export function Step({ title, done, by, locked, children }: { title: string; done: boolean; by?: string | null; locked?: string; children?: React.ReactNode }) {
  return <section className={`card p-4 ${done ? "border-emerald-200 bg-emerald-50/50" : ""}`}>
    <h3 className="flex items-center gap-2 font-semibold">
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${done ? "bg-emerald-600 text-white" : "bg-cream text-ink/40"}`}>{done ? <Check size={16} /> : locked ? <Lock size={14} /> : "•"}</span>
      {title}
    </h3>
    {done && by && <p className="mt-1 pl-9 text-sm text-emerald-800">Por {by}</p>}
    {!done && locked && <p className="mt-1 pl-9 text-sm text-ink/55">{locked}</p>}
    {!done && !locked && <div className="mt-3">{children}</div>}
  </section>;
}

export function CheckForm({ lines, label, disabled, onSend }: { lines: { key: string; label: string; value: string }[]; label: string; disabled: boolean; onSend: (keys: string[]) => void }) {
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const all = lines.every(l => marked[l.key]);
  return <div className="space-y-2">
    {lines.map(l => <label key={l.key} className="flex cursor-pointer items-start gap-3 rounded-xl border border-sand p-3">
      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0" checked={Boolean(marked[l.key])} onChange={e => setMarked(m => ({ ...m, [l.key]: e.target.checked }))} />
      <span><b className="block">{l.label}</b><span className="text-sm text-ink/70">{l.value}</span></span>
    </label>)}
    <button type="button" className="button w-full justify-center py-3" disabled={disabled || !all} onClick={() => onSend(lines.map(l => l.key))}>{label}</button>
    {!all && <p className="text-center text-xs text-ink/50">Marque todos os itens para liberar o botão.</p>}
  </div>;
}

export function FactoryQr({ token, state, changed }: { token: string; state: FactoryState; changed: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [queued, setQueued] = useState(0);
  const sending = useRef(false);

  useEffect(() => { try { setName(localStorage.getItem(NAME_KEY) ?? ""); } catch { /* navegador sem armazenamento */ } }, []);
  const pick = (n: string) => { setName(n); try { localStorage.setItem(NAME_KEY, n); } catch { /* segue sem salvar */ } };

  /** Envia os problemas guardados; o que falhar por rede continua no celular. */
  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (const issue of await listPending(token)) {
        const form = new FormData();
        for (const [k, v] of Object.entries({ token, phase: issue.phase, worker: issue.worker, kind: issue.kind, description: issue.description, key: issue.key })) form.set(k, String(v));
        issue.photos.forEach((p, i) => form.append("photos", new File([p], `foto-${i}.jpg`, { type: "image/jpeg" })));
        const result = await qrIssue(form);
        if (result.retry) break;
        await removePending(issue.key);
        setMessage(result.error ? { ok: false, text: result.error } : { ok: true, text: "Problema enviado. O escritório foi avisado." });
        if (!result.error) router.refresh();
      }
    } catch { /* sem rede: tenta de novo quando voltar */ } finally {
      sending.current = false;
      setQueued((await listPending(token).catch(() => [])).length);
    }
  }, [token, router]);
  useEffect(() => {
    void flush();
    const retry = () => void flush();
    window.addEventListener("online", retry);
    const timer = window.setInterval(retry, 30000);
    return () => { window.removeEventListener("online", retry); window.clearInterval(timer); };
  }, [flush]);

  function send(phase: number, step: "dobrado" | "pintura_enviada" | "pintura_voltou" | "finalizar", checks: string[] = [], paintDue?: string) {
    if (!name) { setMessage({ ok: false, text: "Escolha o seu nome no topo da página." }); window.scrollTo({ top: 0 }); return; }
    setMessage(null);
    start(async () => {
      try {
        const r = await qrStep({ token, phase, step, worker: name, checks, paintDue: paintDue ?? null });
        if (r.error) setMessage({ ok: false, text: r.error });
        else { setMessage({ ok: true, text: "Registrado." }); router.refresh(); }
      } catch { setMessage({ ok: false, text: offline }); }
    });
  }

  const { order, client, sheet } = state;
  const split = sheet.split_phases;
  const painted = state.phases.some(p => p.needs_paint);
  const open = state.issues.filter(i => !i.resolved_at);

  return <main className="mx-auto max-w-xl space-y-4 p-4 pb-28">
    <header><p className="text-xs font-semibold text-ink/50">OS da fábrica · corte e dobra</p>
      <h1 className="text-2xl font-semibold">{order.number} · {client.name}</h1></header>
    <NamePicker workers={state.workers} name={name} onPick={pick} />
    {message && <p role="status" className={`rounded-xl p-3 text-sm font-semibold ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{message.text}</p>}
    {queued > 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{queued} aviso(s) guardado(s) no celular. Serão enviados quando a internet voltar: mantenha esta página aberta ou escaneie de novo depois.</p>}
    {changed && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">O escritório alterou esta OS depois de autorizar o corte. Confira os dados abaixo.</p>}
    {state.missing.length > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">O escritório ainda precisa informar: {state.missing.join(", ")}.</p>}
    {open.length > 0 && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800"><b>Problemas em aberto</b>
      <ul className="mt-1 list-disc pl-5">{open.map(i => <li key={i.id}>{ISSUE_KINDS[i.kind]}{i.description ? `: ${i.description}` : ""} ({i.worker})</li>)}</ul></div>}

    <section className="card p-4"><dl className="grid grid-cols-2 gap-3">
      <Info label="Entrega" value={sheet.pickup ? "Retirada na empresa" : "Instalação"} />
      <Info label="Cor / pintura" value={paintText(sheet, painted)} />
      {state.has_beiral && <Info label="Suporte" value={sheet.support_type ?? "Não informado"} />}
      <Info label="Parafusos" value={sheet.screws ?? DEFAULT_SCREWS} />
      <Info label="Cabeceiras" value={sheet.headcaps ?? "—"} />
      <Info label="Chaminé" value={sheet.chimney ?? "—"} />
    </dl>
      {sheet.conductors.length > 0 && <div className="mt-3"><p className="text-xs font-semibold text-ink/50">Condutores</p><ul className="list-disc pl-5 font-semibold">{sheet.conductors.map((c, i) => <li key={i}>{conductorText(c)}</li>)}</ul></div>}
      {sheet.special_notes && <div className="mt-3 rounded-xl bg-cream p-3"><p className="text-xs font-semibold text-ink/50">Atenção</p><p className="whitespace-pre-line font-semibold">{sheet.special_notes}</p></div>}
      <details className="mt-3"><summary className="cursor-pointer text-sm font-semibold">Dados do cliente e do pedido</summary>
        <dl className="mt-2 grid gap-2 text-sm"><Info label="Cliente" value={client.name} /><Info label="Telefone" value={client.phone ?? "—"} /><Info label="Endereço" value={client.address || "—"} />
          <Info label="Medido por" value={order.measurer ?? "—"} /><Info label="Fechado em" value={brDate(order.closed_at)} /><Info label="Prazo" value={order.deadline ?? "A combinar"} /></dl></details>
    </section>

    {state.phases.map(phase => {
      const items = state.items.filter(i => i.phase === phase.phase);
      return <div key={phase.phase} className="space-y-3">
        {split && <h2 className="pt-2 text-lg font-semibold">{phaseName(phase.phase, split)}</h2>}
        <section className="card p-4"><h3 className="mb-2 font-semibold">Peças</h3>
          <ul className="divide-y divide-sand">{items.map((i, k) => <li key={k} className="flex gap-3 py-2"><b className="w-20 shrink-0">{qty(i.quantity)} {i.unit}</b>
            <span><span className="block font-semibold">{i.product}</span>{i.description && <span className="text-sm text-ink/70">{i.description.replaceAll("|", "·")}</span>}</span></li>)}
            {!items.length && <li className="py-2 text-sm text-ink/60">Itens conforme o pedido.</li>}</ul></section>
        <PhaseSteps phase={phase} state={state} disabled={pending} send={send} />
      </div>;
    })}

    <IssueForm token={token} phases={split ? [1, 2] : [1]} name={name} onNeedName={() => { setMessage({ ok: false, text: "Escolha o seu nome no topo da página." }); window.scrollTo({ top: 0 }); }}
      onSaved={() => { setMessage({ ok: true, text: "Aviso guardado. Enviando…" }); void flush(); }} onFail={text => setMessage({ ok: false, text })} />
  </main>;
}

function PhaseSteps({ phase, state, disabled, send }: { phase: FactoryPhase; state: FactoryState; disabled: boolean; send: (phase: number, step: "dobrado" | "pintura_enviada" | "pintura_voltou" | "finalizar", checks?: string[], paintDue?: string) => void }) {
  const [due, setDue] = useState(phase.paint_due ?? "");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const n = phase.phase;
  return <>
    <Step title="1. Corte autorizado pelo escritório" done={Boolean(phase.cut_at)} by={phase.cut_by}>
      <p className="text-sm text-ink/70">Aguardando o escritório autorizar.</p>
      <a className="button-ghost mt-2 w-full justify-center" href={`/ordens-servico/fabrica/${state.order.id}`}>Sou do escritório: entrar e autorizar</a>
    </Step>
    <Step title="2. Peças dobradas e conferidas" done={Boolean(phase.checked_at)} by={phase.checked_by} locked={phase.cut_at ? undefined : "Libera depois da autorização do corte."}>
      <CheckForm lines={checklist(state, phase, "dobrado")} label="Confirmar peças conferidas" disabled={disabled} onSend={keys => send(n, "dobrado", keys)} />
    </Step>
    {phase.needs_paint && <Step title="3. Pintura" done={Boolean(phase.paint_back_at)} by={phase.paint_back_by} locked={phase.checked_at ? undefined : "Libera depois da conferência das peças."}>
      {phase.paint_sent_at && <p className="mb-3 text-sm font-semibold">Na pintura (enviado por {phase.paint_sent_by}). Previsão de volta: {brDate(phase.paint_due)}</p>}
      <label className="block"><span className="label">Data prevista para voltar</span><input type="date" className="field w-full" min={today} value={due} onChange={e => setDue(e.target.value)} /></label>
      <button type="button" className={`${phase.paint_sent_at ? "button-ghost" : "button"} mt-2 w-full justify-center py-3`} disabled={disabled || !due} onClick={() => send(n, "pintura_enviada", [], due)}>{phase.paint_sent_at ? "Atualizar previsão" : "Foi para a pintura"}</button>
      {phase.paint_sent_at && <button type="button" className="button mt-2 w-full justify-center py-3" disabled={disabled} onClick={() => send(n, "pintura_voltou")}>Voltou da pintura</button>}
    </Step>}
    <Step title={`${phase.needs_paint ? 4 : 3}. Finalizar etapas internas`} done={Boolean(phase.finished_at)} by={phase.finished_by}
      locked={!phase.checked_at ? "Libera depois da conferência das peças." : phase.needs_paint && !phase.paint_back_at ? "Libera quando voltar da pintura." : undefined}>
      <CheckForm lines={checklist(state, phase, "finalizar")} label="Finalizado: pronto na fábrica" disabled={disabled} onSend={keys => send(n, "finalizar", keys)} />
    </Step>
  </>;
}

function IssueForm({ token, phases, name, onNeedName, onSaved, onFail }: { token: string; phases: number[]; name: string; onNeedName: () => void; onSaved: () => void; onFail: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("");
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState(1);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name) { onNeedName(); return; }
    if (!kind || (kind === "outro" && !description.trim())) { onFail("Escolha o tipo e escreva o que aconteceu."); return; }
    setBusy(true);
    try {
      const photos = await Promise.all(files.slice(0, 4).map(f => shrinkPhoto(f)));
      const issue: PendingIssue = { key: crypto.randomUUID(), token, phase, worker: name, kind, description: description.trim(), photos };
      await savePending(issue);
      setOpen(false); setKind(""); setDescription(""); setFiles([]);
      onSaved();
    } catch { onFail("Não consegui guardar a foto. Tente outra foto ou envie sem foto."); }
    finally { setBusy(false); }
  }

  if (!open) return <div className="fixed inset-x-0 bottom-0 border-t border-sand bg-surface p-3">
    <button type="button" className="mx-auto flex w-full max-w-xl items-center justify-center gap-2 rounded-2xl bg-red-600 p-4 font-semibold text-white" onClick={() => setOpen(true)}><AlertTriangle size={18} /> Reportar problema</button>
  </div>;
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-3" role="dialog" aria-modal="true" aria-label="Reportar problema">
    <form onSubmit={submit} className="card mx-auto max-w-xl space-y-3 p-4">
      <h2 className="text-lg font-semibold">Reportar problema</h2>
      <div className="grid grid-cols-2 gap-2">{Object.entries(ISSUE_KINDS).map(([k, label]) => <button key={k} type="button" aria-pressed={kind === k} className={`${kind === k ? "button" : "button-ghost"} justify-center py-3`} onClick={() => setKind(k)}>{label}</button>)}</div>
      {phases.length > 1 && <label className="block"><span className="label">Fase</span><select className="field w-full" value={phase} onChange={e => setPhase(Number(e.target.value))}>{phases.map(p => <option key={p} value={p}>{phaseName(p, true)}</option>)}</select></label>}
      <label className="block"><span className="label">O que aconteceu?</span><textarea className="field min-h-24 w-full" maxLength={800} value={description} onChange={e => setDescription(e.target.value)} /></label>
      <label className="block"><span className="label">Fotos (opcional, até 4)</span><input type="file" accept="image/*" multiple className="field w-full" onChange={e => setFiles(Array.from(e.target.files ?? []))} /></label>
      <button className="button w-full justify-center py-3" disabled={busy}>{busy ? "Preparando…" : "Enviar aviso"}</button>
      <button type="button" className="button-ghost w-full justify-center" onClick={() => setOpen(false)}>Cancelar</button>
    </form>
  </div>;
}
