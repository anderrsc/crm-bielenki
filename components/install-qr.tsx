"use client";
/* eslint-disable @next/next/no-img-element */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, MapPin, MessageCircle, Navigation, Phone, Send } from "lucide-react";
import { installIssue, installStep, installUploads } from "@/app/q/i/[token]/actions";
import { createClient } from "@/lib/supabase/client";
import { listPending, removePending, savePending, shrinkPhoto, type Pending } from "@/lib/factory-outbox";
import { DEFAULT_SCREWS, ISSUE_KINDS, brDate, conductorText, paintText, phaseName, qty } from "@/lib/factory-os";
import { FAIL_REASONS, PRIORITIES, contactLinks, installChecklist, when, type InstallPhase, type InstallState } from "@/lib/install-os";
import { CheckForm, Info, NamePicker, Step } from "@/components/factory-qr";

const NAME_KEY = "os_nome";
const MAX_VIDEO = 50 * 1024 * 1024;
type FailReason = (typeof FAIL_REASONS)[number];
type PendingFinish = Pending & { type: "passo"; phase: number; worker: string; step: "concluido" | "nao_concluido"; reason: FailReason | null; note: string; files: Blob[] };
type PendingProblem = Pending & { type: "problema"; worker: string; kind: string; description: string; photos: Blob[] };
type Item = PendingFinish | PendingProblem;

async function deliver(item: Item): Promise<{ error: string | null; retry?: boolean }> {
  if (item.type === "problema") {
    const form = new FormData();
    for (const [k, v] of Object.entries({ token: item.token, worker: item.worker, kind: item.kind, description: item.description, key: item.key })) form.set(k, v);
    item.photos.forEach((p, i) => form.append("photos", new File([p], `foto-${i}.jpg`, { type: "image/jpeg" })));
    return installIssue(form);
  }
  let media: string[] = [];
  if (item.files.length) {
    const signed = await installUploads({ token: item.token, key: item.key, types: item.files.map(f => f.type) });
    if (!signed.uploads) return signed;
    const storage = createClient().storage.from("os-media");
    for (const [i, upload] of signed.uploads.entries()) {
      const { error } = await storage.uploadToSignedUrl(upload.path, upload.token, item.files[i], { contentType: item.files[i].type });
      if (error) return { error: "A foto ou o vídeo não subiu. Vamos tentar de novo.", retry: true };
    }
    media = signed.uploads.map(u => u.path);
  }
  return installStep({ token: item.token, worker: item.worker, key: item.key, phase: item.phase, step: item.step, reason: item.reason, note: item.note || null, media });
}

export function InstallQr({ token, state }: { token: string; state: InstallState }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [queued, setQueued] = useState<Item[]>([]);
  const sending = useRef(false);

  useEffect(() => { try { setName(localStorage.getItem(NAME_KEY) ?? ""); } catch { /* navegador sem armazenamento */ } }, []);
  const pick = (n: string) => { setName(n); try { localStorage.setItem(NAME_KEY, n); } catch { /* segue sem salvar */ } };
  const needName = () => { setMessage({ ok: false, text: "Escolha o seu nome no topo da página." }); window.scrollTo({ top: 0 }); };

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (const item of await listPending<Item>(token)) {
        const result = await deliver(item);
        if (result.retry) { setMessage({ ok: false, text: result.error ?? "Sem internet. O envio fica guardado." }); break; }
        await removePending(item.key);
        setMessage(result.error ? { ok: false, text: result.error } : { ok: true, text: item.type === "problema" ? "Problema enviado. O escritório foi avisado." : "Registrado. O escritório foi avisado." });
        if (!result.error) router.refresh();
      }
    } catch { /* sem rede: tenta de novo quando voltar */ } finally {
      sending.current = false;
      setQueued(await listPending<Item>(token).catch(() => []));
    }
  }, [token, router]);
  useEffect(() => {
    void flush();
    const retry = () => void flush();
    window.addEventListener("online", retry);
    const timer = window.setInterval(retry, 30000);
    return () => { window.removeEventListener("online", retry); window.clearInterval(timer); };
  }, [flush]);

  const store = async (item: Item) => { await savePending(item); setQueued(await listPending<Item>(token)); setMessage({ ok: true, text: "Guardado no celular. Enviando…" }); void flush(); };

  function send(phase: number, step: "conferido" | "agendar" | "saindo", extra: { checks?: string[]; at?: string } = {}) {
    if (!name) { needName(); return; }
    setMessage(null);
    start(async () => {
      try {
        const r = await installStep({ token, phase, step, worker: name, key: crypto.randomUUID(), checks: extra.checks ?? [], at: extra.at ?? null });
        if (r.error) setMessage({ ok: false, text: r.error });
        else { setMessage({ ok: true, text: "Registrado." }); router.refresh(); }
      } catch { setMessage({ ok: false, text: "Sem internet. Confira o sinal e toque de novo." }); }
    });
  }

  const { client, factory } = state;
  const links = contactLinks(client);
  const split = state.phases.length > 1;
  const open = state.issues.filter(i => !i.resolved);
  const pickup = factory?.sheet.pickup;

  return <main className="mx-auto max-w-xl space-y-4 p-4 pb-28">
    <header><p className="text-xs font-semibold text-ink/50">{state.type === "pedido" ? "OS de instalação" : "OS de manutenção e serviços"}</p>
      <h1 className="text-2xl font-semibold">{state.number} · {client.name}</h1>
      {state.priority !== "normal" && state.priority !== "baixa" && <p className="mt-2 inline-block rounded-full bg-red-600 px-3 py-1 text-sm font-semibold text-white">Prioridade {PRIORITIES[state.priority]?.toLowerCase()}</p>}</header>
    <NamePicker workers={state.workers} name={name} onPick={pick} />
    {message && <p role="status" className={`rounded-xl p-3 text-sm font-semibold ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{message.text}</p>}
    {queued.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{queued.length} envio(s) guardado(s) no celular. Serão enviados quando a internet voltar: mantenha esta página aberta ou escaneie de novo depois.</p>}
    {open.length > 0 && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800"><b>Problemas em aberto</b>
      <ul className="mt-1 list-disc pl-5">{open.map(i => <li key={i.id}>{ISSUE_KINDS[i.kind]}{i.description ? `: ${i.description}` : ""} ({i.worker})</li>)}</ul></div>}

    <section className="card space-y-3 p-4">
      <p className="flex gap-2 font-semibold"><MapPin size={18} className="shrink-0" /> {client.address || "Endereço não informado"}</p>
      <div className="grid grid-cols-2 gap-2">
        {links.maps && <a className="button justify-center py-3" href={links.maps} target="_blank" rel="noreferrer"><Navigation size={16} /> Google Maps</a>}
        {links.waze && <a className="button-ghost justify-center py-3" href={links.waze} target="_blank" rel="noreferrer"><Navigation size={16} /> Waze</a>}
      </div>
      {client.phone && <p className="font-semibold">{client.phone}</p>}
      <div className="grid grid-cols-3 gap-2">
        {links.whatsapp && <a className="button justify-center py-3" href={links.whatsapp} target="_blank" rel="noreferrer"><MessageCircle size={16} /> WhatsApp</a>}
        {links.call && <a className="button-ghost justify-center py-3" href={links.call}><Phone size={16} /> Ligar</a>}
        {links.sms && <a className="button-ghost justify-center py-3" href={links.sms}><Send size={16} /> SMS</a>}
      </div>
    </section>

    <section className="card p-4">
      {factory ? <>
        <dl className="grid grid-cols-2 gap-3">
          <Info label="Fechado em" value={brDate(factory.order.closed_at)} />
          <Info label="Medido por" value={factory.order.measurer ?? "—"} />
          <Info label="Prazo" value={factory.order.deadline ?? "A combinar"} />
          <Info label="Cor / pintura" value={paintText(factory.sheet, factory.needs_paint)} />
          {factory.has_beiral && <Info label="Suporte (gancho)" value={factory.sheet.support_type ?? "Não informado"} />}
          <Info label="Parafusos" value={factory.sheet.screws ?? DEFAULT_SCREWS} />
          <Info label="Cabeceiras" value={factory.sheet.headcaps ?? "—"} />
          <Info label="Chaminé" value={factory.sheet.chimney ?? "—"} />
        </dl>
        {factory.sheet.conductors.length > 0 && <div className="mt-3"><p className="text-xs font-semibold text-ink/50">Condutores</p><ul className="list-disc pl-5 font-semibold">{factory.sheet.conductors.map((c, i) => <li key={i}>{conductorText(c)}</li>)}</ul></div>}
        {factory.sheet.special_notes && <div className="mt-3 rounded-xl bg-cream p-3"><p className="text-xs font-semibold text-ink/50">Levar ou fazer a mais</p><p className="whitespace-pre-line font-semibold">{factory.sheet.special_notes}</p></div>}
      </> : <><p className="text-xs font-semibold text-ink/50">O que fazer</p><p className="whitespace-pre-line font-semibold">{state.description}</p></>}
    </section>

    {state.media.length > 0 && <section className="card p-4"><h2 className="mb-2 font-semibold">Fotos, vídeos e PDFs</h2>
      <div className="grid grid-cols-2 gap-2">{state.media.map(m => !m.url ? null : m.type === "application/pdf"
        ? <a key={m.id} href={m.url} target="_blank" rel="noreferrer" className="button-ghost col-span-2 justify-start">Abrir PDF · {m.name}</a>
        : m.type.startsWith("video/")
        ? <video key={m.id} src={m.url} controls preload="metadata" className="col-span-2 w-full rounded-xl" />
        : <a key={m.id} href={m.url} target="_blank" rel="noreferrer"><img src={m.url} alt={m.name} className="h-40 w-full rounded-xl object-cover" /></a>)}</div></section>}

    {pickup && <p className="card p-4 font-semibold">Este pedido é para retirada na empresa. Não há instalação.</p>}

    {state.phases.map(phase => <div key={phase.phase} className="space-y-3">
      {split && <h2 className="pt-2 text-lg font-semibold">{phaseName(phase.phase, true)}</h2>}
      {factory && <section className="card p-4"><h3 className="mb-2 font-semibold">Peças</h3>
        <ul className="divide-y divide-sand">{factory.items.filter(i => i.phase === phase.phase).map((i, k) => <li key={k} className="flex gap-3 py-2"><b className="w-20 shrink-0">{qty(i.quantity)} {i.unit}</b>
          <span><span className="block font-semibold">{i.product}</span>{i.description && <span className="text-sm text-ink/70">{i.description.replaceAll("|", "·")}</span>}</span></li>)}</ul></section>}
      {!pickup && <PhaseSteps phase={phase} state={state} disabled={pending} waiting={queued.some(q => q.type === "passo" && q.phase === phase.phase)} send={send}
        finish={async (step, reason, note, files) => { if (!name) { needName(); return false; } await store({ type: "passo", key: crypto.randomUUID(), token, phase: phase.phase, worker: name, step, reason, note, files }); return true; }}
        fail={text => setMessage({ ok: false, text })} />}
    </div>)}

    <ProblemForm name={name} onNeedName={needName} onFail={text => setMessage({ ok: false, text })}
      onReady={(kind, description, photos) => store({ type: "problema", key: crypto.randomUUID(), token, worker: name, kind, description, photos })} />
  </main>;
}

/** Fotos reduzidas; vídeos vão como estão, até 50 MB. */
async function prepare(files: File[]) {
  if (files.length > 6) throw new Error("Escolha no máximo 6 fotos ou vídeos.");
  return Promise.all(files.map(async f => {
    if (f.type.startsWith("video/")) { if (f.size > MAX_VIDEO) throw new Error("Vídeo muito grande: grave um mais curto (até 50 MB)."); return f as Blob; }
    return shrinkPhoto(f).catch(() => { throw new Error("Não consegui abrir uma das fotos. Tire outra."); });
  }));
}

type Finish = (step: "concluido" | "nao_concluido", reason: FailReason | null, note: string, files: Blob[]) => Promise<boolean>;

function PhaseSteps({ phase, state, disabled, waiting, send, finish, fail }: { phase: InstallPhase; state: InstallState; disabled: boolean; waiting: boolean; send: (phase: number, step: "conferido" | "agendar" | "saindo", extra?: { checks?: string[]; at?: string }) => void; finish: Finish; fail: (text: string) => void }) {
  const [date, setDate] = useState("");
  const [eta, setEta] = useState("");
  const n = phase.phase;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  if (!phase.ready) return <p className="card p-4 text-sm font-semibold text-ink/70">A fábrica ainda está preparando estas peças. A conferência e o agendamento liberam quando ficar pronto.</p>;
  if (phase.done) return <section className="card border-emerald-200 bg-emerald-50 p-4"><p className="font-semibold text-emerald-800">✓ Serviço concluído por {phase.done_by}</p></section>;
  return <>
    {phase.failed && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><b>Última visita não concluída:</b> {phase.fail_reason}{phase.fail_note ? ` — ${phase.fail_note}` : ""} ({phase.failed_by})</p>}
    <Step title="1. Conferência antes de sair" done={phase.checked} by={phase.checked_by}>
      <CheckForm lines={installChecklist(state, n)} label="Concluir conferência" disabled={disabled} onSend={checks => send(n, "conferido", { checks })} />
    </Step>
    <section className="card space-y-3 p-4">
      <h3 className="font-semibold">2. Ir agora ou agendar</h3>
      {phase.scheduled_for && <p className="text-sm font-semibold">Agendado para {when(phase.scheduled_for)} por {phase.scheduled_by}</p>}
      {phase.started ? <p className="text-sm font-semibold text-emerald-800">Equipe a caminho ({phase.started_by}){phase.eta ? ` · chegada prevista ${when(phase.eta)}` : ""}</p> : <>
        <label className="block"><span className="label">Chego por volta de (opcional)</span><input type="time" className="field w-full" value={eta} onChange={e => setEta(e.target.value)} /></label>
        <button type="button" className="button w-full justify-center py-3" disabled={disabled || !phase.checked} onClick={() => send(n, "saindo", { at: eta ? `${today}T${eta}:00-03:00` : undefined })}>Estou indo agora</button>
        {!phase.checked && <p className="text-center text-xs text-ink/50">Faça a conferência para liberar “Estou indo agora”.</p>}
      </>}
      <label className="block"><span className="label">{phase.scheduled_for ? "Mudar para outro dia e horário" : "Agendar para depois"}</span><input type="datetime-local" className="field w-full" min={`${today}T00:00`} value={date} onChange={e => setDate(e.target.value)} /></label>
      <button type="button" className="button-ghost w-full justify-center py-3" disabled={disabled || !date} onClick={() => send(n, "agendar", { at: `${date}:00-03:00` })}>Agendar</button>
    </section>
    {waiting ? <p className="card p-4 text-sm font-semibold text-amber-900">O resultado desta visita está guardado e sendo enviado.</p> : <FinishForm checked={phase.checked} finish={finish} fail={fail} />}
  </>;
}

function FinishForm({ checked, finish, fail }: { checked: boolean; finish: Finish; fail: (text: string) => void }) {
  const [mode, setMode] = useState<"concluido" | "nao_concluido" | null>(null);
  const [reason, setReason] = useState<FailReason | null>(null);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (mode === "concluido" && !files.some(f => f.type.startsWith("image/"))) return fail("Tire pelo menos uma foto do serviço pronto.");
    if (mode === "nao_concluido" && (!reason || (reason === "Outro" && !note.trim()))) return fail("Escolha o motivo (em “Outro”, escreva qual foi).");
    setBusy(true);
    try { if (await finish(mode!, mode === "nao_concluido" ? reason : null, note.trim(), await prepare(files))) { setMode(null); setFiles([]); setNote(""); setReason(null); } }
    catch (e) { fail(e instanceof Error && e.message ? e.message : "Não consegui guardar o envio."); }
    finally { setBusy(false); }
  }
  return <section className="card space-y-3 p-4">
    <h3 className="font-semibold">3. Como terminou?</h3>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" aria-pressed={mode === "concluido"} className={`${mode === "concluido" ? "button" : "button-ghost"} justify-center py-3`} disabled={!checked} onClick={() => setMode("concluido")}>✓ Concluído</button>
      <button type="button" aria-pressed={mode === "nao_concluido"} className={`${mode === "nao_concluido" ? "button" : "button-ghost"} justify-center py-3`} onClick={() => setMode("nao_concluido")}>Não concluído</button>
    </div>
    {!checked && <p className="text-xs text-ink/50">Faça a conferência para marcar como concluído.</p>}
    {mode && <>
      {mode === "nao_concluido" && <div className="grid grid-cols-2 gap-2">{FAIL_REASONS.map(r => <button key={r} type="button" aria-pressed={reason === r} className={`${reason === r ? "button" : "button-ghost"} justify-center`} onClick={() => setReason(r)}>{r}</button>)}</div>}
      <label className="block"><span className="label">{mode === "concluido" ? "Foto do serviço pronto (obrigatória) e vídeo, se quiser" : "Foto ou vídeo (opcional)"}</span>
        <input type="file" accept="image/*,video/*" multiple className="field w-full" onChange={e => setFiles(Array.from(e.target.files ?? []))} /></label>
      <label className="block"><span className="label">{mode === "nao_concluido" && reason === "Outro" ? "Qual foi o motivo?" : "Observação (opcional)"}</span><textarea className="field min-h-20 w-full" maxLength={800} value={note} onChange={e => setNote(e.target.value)} /></label>
      <button type="button" className="button w-full justify-center py-3" disabled={busy} onClick={submit}>{busy ? "Preparando…" : mode === "concluido" ? "Confirmar conclusão" : "Registrar não concluído"}</button>
    </>}
  </section>;
}

function ProblemForm({ name, onNeedName, onFail, onReady }: { name: string; onNeedName: () => void; onFail: (text: string) => void; onReady: (kind: string, description: string, photos: Blob[]) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name) return onNeedName();
    if (!kind || (kind === "outro" && !description.trim())) return onFail("Escolha o tipo e escreva o que aconteceu.");
    try { await onReady(kind, description.trim(), await Promise.all(files.slice(0, 4).map(f => shrinkPhoto(f)))); setOpen(false); setKind(""); setDescription(""); setFiles([]); }
    catch { onFail("Não consegui guardar a foto. Tente outra foto ou envie sem foto."); }
  }
  if (!open) return <div className="fixed inset-x-0 bottom-0 border-t border-sand bg-surface p-3">
    <button type="button" className="mx-auto flex w-full max-w-xl items-center justify-center gap-2 rounded-2xl bg-red-600 p-4 font-semibold text-white" onClick={() => setOpen(true)}><AlertTriangle size={18} /> Reportar problema</button>
  </div>;
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-3" role="dialog" aria-modal="true" aria-label="Reportar problema">
    <form onSubmit={submit} className="card mx-auto max-w-xl space-y-3 p-4">
      <h2 className="text-lg font-semibold">Reportar problema</h2>
      <div className="grid grid-cols-2 gap-2">{Object.entries(ISSUE_KINDS).map(([k, label]) => <button key={k} type="button" aria-pressed={kind === k} className={`${kind === k ? "button" : "button-ghost"} justify-center py-3`} onClick={() => setKind(k)}>{label}</button>)}</div>
      <label className="block"><span className="label">O que aconteceu?</span><textarea className="field min-h-24 w-full" maxLength={800} value={description} onChange={e => setDescription(e.target.value)} /></label>
      <label className="block"><span className="label">Fotos (opcional, até 4)</span><input type="file" accept="image/*" multiple className="field w-full" onChange={e => setFiles(Array.from(e.target.files ?? []))} /></label>
      <button className="button w-full justify-center py-3">Enviar aviso</button>
      <button type="button" className="button-ghost w-full justify-center" onClick={() => setOpen(false)}>Cancelar</button>
    </form>
  </div>;
}
