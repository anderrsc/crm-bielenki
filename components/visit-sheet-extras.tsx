/* eslint-disable @next/next/no-img-element */
"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { OsMediaUpload } from "./os-media-upload";
import { createClient } from "@/lib/supabase/client";
import { confirmAction } from "@/components/ui-feedback/confirm";
import type { SheetExtras, SheetItem } from "@/lib/visit-sheet-data";

const OPTIONS = [["itens", "Itens do orçamento (sem valores)"], ["fotos", "Fotos"], ["videos", "Vídeos"], ["qr", "QR code"]] as const;
type Option = (typeof OPTIONS)[number][0];
type Saved = { opts: Record<Option, boolean>; manual: SheetItem[]; photos: Record<string, boolean>; v?: number };
const VERSION = 2;
// Padrão: a folha sai limpa (só o QR); itens, fotos e vídeos ficam no QR e só vão impressos se alguém marcar.
const EMPTY: Saved = { opts: { itens: false, fotos: false, videos: false, qr: true }, manual: [], photos: {}, v: VERSION };

/** O que a pessoa marcou e digitou fica guardado neste aparelho: fechar a tela não perde nada. */
export function useSheetChoices(key: string) {
  const [saved, setSaved] = useState<Saved>(EMPTY);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      const old = raw ? JSON.parse(raw) : null;
      // Escolhas gravadas antes da folha limpa (fotos marcadas por padrão) voltam ao padrão; itens digitados à mão ficam.
      setSaved(!old ? EMPTY : old.v === VERSION ? { ...EMPTY, ...old } : { ...EMPTY, manual: Array.isArray(old.manual) ? old.manual : [] });
    } catch { setSaved(EMPTY); }
    setReady(true);
  }, [key]);
  const update = (change: (current: Saved) => Saved) => setSaved(current => {
    const next = change(current);
    if (ready) try { window.localStorage.setItem(key, JSON.stringify(next)); } catch {}
    return next;
  });
  return [saved, update] as const;
}
type Choices = ReturnType<typeof useSheetChoices>;

export function SheetOptions({ extras, choices: [saved, update], clientId }: { extras: SheetExtras; choices: Choices; clientId: string }) {
  const router = useRouter();
  const photos = extras.media.filter(m => m.kind === "foto");
  return <section className="no-print card mb-5 space-y-4 p-4">
    {extras.warning && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{extras.warning}</p>}
    <fieldset><legend className="label">O que sai na ficha</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">{OPTIONS.map(([id, label]) => <label key={id} className="inline-flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={saved.opts[id]} onChange={e => { const checked = e.target.checked; update(s => ({ ...s, opts: { ...s.opts, [id]: checked } })); }} />{label}</label>)}</div>
    </fieldset>
    {extras.quotes.length > 0
      ? <label className="block max-w-sm"><span className="label">Orçamento usado na ficha</span>
        <select className="field" value={extras.quoteId ?? ""} onChange={e => router.replace(`/clientes/${clientId}/ficha-visita?${new URLSearchParams({ ...(extras.saleId ? { venda: extras.saleId } : {}), orcamento: e.target.value })}`)}>
          {!extras.quoteId && <option value="">Escolha um orçamento</option>}
          {extras.quotes.map(q => <option key={q.id} value={q.id}>{q.label}</option>)}
        </select></label>
      : <p className="text-sm text-ink/60">Este cliente ainda não tem orçamento. Use “Adicionar item” na ficha.</p>}
    {photos.length > 0 && saved.opts.fotos && <div><p className="label">Toque na foto para incluir ou tirar</p>
      <div className="flex flex-wrap gap-2">{photos.map(m => { const on = saved.photos[m.id] ?? m.selected; return <button key={m.id} type="button" aria-pressed={on} aria-label={m.name} title={m.name} onClick={() => update(s => ({ ...s, photos: { ...s.photos, [m.id]: !on } }))} className={`h-20 w-20 overflow-hidden rounded-lg border-2 ${on ? "border-brand-strong" : "border-sand opacity-40"}`}>
        {m.url ? <img src={m.url} alt="" className="h-full w-full object-cover" /> : <span className="text-xs">{m.name}</span>}</button>; })}</div></div>}
    {extras.recordUrl && <p className="text-sm text-ink/60">O QR abre sem login e pede só o nome. Vale 90 dias. <button type="button" className="font-semibold underline" onClick={() => { void confirmAction({ message: "Cancelar o QR? As folhas já impressas param de abrir e um QR novo é criado.", confirmLabel: "Cancelar o QR" }).then(async ok => { if (!ok) return; await createClient().rpc("sheet_qr_revoke", { p_client_id: clientId, p_sale_id: extras.saleId }); router.refresh(); }); }}>Cancelar o QR</button></p>}
    {extras.media.length > 0 && <div><p className="label">Anexados ({extras.media.length}) — ficam no QR; marque Fotos ou Vídeos acima para também sair no papel</p>
      <div className="flex flex-wrap gap-2">{extras.media.map(m => <span key={m.id} title={m.name} className="h-16 w-16 overflow-hidden rounded-lg border border-sand text-xs leading-tight">
        {m.kind === "foto" && m.url ? <img src={m.url} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center bg-sand/50 p-1 text-center">{m.kind === "video" ? "Vídeo" : m.kind === "pdf" ? "PDF" : m.name}</span>}</span>)}</div></div>}
    {extras.canAttach
      ? <div>{extras.orderId ? <OsMediaUpload companyId={extras.companyId} orderId={extras.orderId} /> : <OsMediaUpload companyId={extras.companyId} clientId={clientId} />}</div>
      : <p className="text-sm text-ink/60">Somente o escritório anexa fotos e vídeos.</p>}
  </section>;
}

export function SheetItems({ extras, choices: [saved, update] }: { extras: SheetExtras; choices: Choices }) {
  const rows = [...extras.items, ...saved.manual];
  const edit = (key: string, field: "name" | "quantity", value: string) => update(s => ({ ...s, manual: s.manual.map(m => m.key === key ? { ...m, [field]: value } : m) }));
  const input = (label: string, value: string, change: (v: string) => void) => <>
    <input aria-label={label} className="measure-item-input print:hidden" placeholder={label} value={value} onChange={e => change(e.target.value)} />
    <span className="hidden whitespace-pre-wrap print:inline">{value}</span></>;
  return <section className={`measure-items${rows.length ? "" : " no-print"}`}>
    {rows.length > 0 && <table><thead><tr><th>ITEM</th><th>DESCRIÇÃO</th><th>QTD.</th></tr></thead>
      <tbody>{rows.map((row, i) => { const manual = i >= extras.items.length; return <tr key={row.key}>
        <td>{String(i + 1).padStart(2, "0")}</td>
        <td>{manual ? input("Descrição e medidas", row.name, v => edit(row.key, "name", v)) : <><b>{row.name}</b>{row.details.length > 0 && <span className="block">{row.details.join(" · ")}</span>}</>}</td>
        <td>{manual ? <div className="flex items-center gap-1">{input("Qtd.", row.quantity, v => edit(row.key, "quantity", v))}<button type="button" className="no-print" aria-label="Remover item" onClick={() => update(s => ({ ...s, manual: s.manual.filter(m => m.key !== row.key) }))}><Trash2 size={14} /></button></div> : row.quantity}</td>
      </tr>; })}</tbody></table>}
    <button type="button" className="no-print button-ghost mt-2" onClick={() => update(s => ({ ...s, manual: [...s.manual, { key: `m${Date.now()}`, name: "", details: [], quantity: "1" }] }))}><Plus size={14} /> Adicionar item</button>
  </section>;
}

export function SheetMediaBlock({ extras, choices: [saved] }: { extras: SheetExtras; choices: Choices }) {
  const photos = saved.opts.fotos ? extras.media.filter(m => m.kind === "foto" && m.url && (saved.photos[m.id] ?? m.selected)) : [];
  const videos = saved.opts.videos ? extras.media.filter(m => m.kind === "video" && m.qr) : [];
  if (!photos.length && !videos.length) return null;
  return <section className="measure-media">
    {photos.length > 0 && <><p className="measure-card-label">FOTOS</p><div className="measure-photos">{photos.map(m => <figure key={m.id}><img src={m.url!} alt={m.name} /></figure>)}</div></>}
    {videos.length > 0 && <><p className="measure-card-label">VÍDEOS · aponte a câmera para assistir</p><div className="measure-videos">{videos.map(m => <figure key={m.id}><img src={m.qr} alt={`QR code do vídeo ${m.name}`} /><figcaption>{m.name}</figcaption></figure>)}</div></>}
  </section>;
}
