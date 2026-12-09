/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useState } from "react";
import { openSheet, type PublicSheet } from "@/app/q/f/[token]/actions";

const NAME_KEY = "ficha-qr-nome";

export function SheetQr({ token }: { token: string }) {
  const [name, setName] = useState("");
  const [sheet, setSheet] = useState<PublicSheet | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { try { setName(window.localStorage.getItem(NAME_KEY) ?? ""); } catch {} }, []);
  // O QR de um vídeo leva direto até ele depois do nome.
  useEffect(() => { if (sheet && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView?.(); }, [sheet]);

  async function enter(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await openSheet(token, name);
      if (result.sheet) { setSheet(result.sheet); try { window.localStorage.setItem(NAME_KEY, name.trim()); } catch {} }
      else setError(result.error ?? "Não foi possível abrir.");
    } catch { setError("Sem internet. Tente de novo."); }
    setBusy(false);
  }

  if (!sheet) return <main className="mx-auto max-w-md p-6">
    <form onSubmit={enter} className="card space-y-3 p-6">
      <h1 className="text-lg font-semibold">Marquinhos Calhas e Esquadrias</h1>
      <label className="block"><span className="label">Seu nome</span><input className="field text-base" value={name} maxLength={60} autoComplete="name" onChange={e => setName(e.target.value)} /></label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button className="button w-full" disabled={busy || name.trim().length < 2}>{busy ? "Abrindo…" : "Ver a ficha"}</button>
    </form>
  </main>;

  const { client } = sheet;
  const address = [client.address, client.neighborhood, client.city, client.state].filter(Boolean).join(" - ");
  const photos = sheet.media.filter(m => m.kind === "foto"), videos = sheet.media.filter(m => m.kind === "video"), pdfs = sheet.media.filter(m => m.kind === "pdf");
  return <main className="mx-auto max-w-2xl space-y-4 p-4">
    <section className="card p-5">
      <p className="detail-kind">{sheet.measure ? `Folha de medida · ${sheet.measure.number}` : sheet.saleNumber ? `Ficha de conferência · ${sheet.saleNumber}` : "Ficha de visita"}</p>
      <h1 className="text-xl font-semibold">{client.name}</h1>
      {client.phone && <a className="block underline" href={`tel:${client.phone.replace(/[^\d+]/g, "")}`}>{client.phone}</a>}
      {address && <a className="block underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`}>{address}</a>}
    </section>
    {sheet.measure && <section className="card space-y-1 p-5 text-sm">
      {([["Dia e horário", sheet.measure.when], ["Medidor", sheet.measure.responsible], ["Serviço", sheet.measure.service], ["Pedido", sheet.measure.orderNumber]] as const).map(([label, value]) => value ? <p key={label}><b>{label}:</b> {value}</p> : null)}
      {sheet.measure.notes && <p className="whitespace-pre-wrap"><b>Observações:</b> {sheet.measure.notes}</p>}
      <a className="button-ghost mt-3" href={`/medicoes/${sheet.measure.id}`}>Abrir no sistema (precisa de login)</a>
    </section>}
    {sheet.items.length > 0 && <section className="card p-5"><h2 className="font-semibold">Itens</h2>
      <ul className="mt-2 divide-y divide-sand">{sheet.items.map(item => <li key={item.key} className="flex justify-between gap-3 py-2 text-sm">
        <div><b>{item.name}</b>{item.details.length > 0 && <span className="block">{item.details.join(" · ")}</span>}</div><span className="shrink-0 font-semibold">{item.quantity}</span></li>)}</ul></section>}
    {pdfs.length > 0 && <section className="card space-y-2 p-5"><h2 className="font-semibold">Documentos (PDF)</h2>
      {pdfs.map(d => <a key={d.id} className="button-ghost w-full justify-start" href={d.url} target="_blank" rel="noreferrer">Abrir PDF · {d.name}</a>)}</section>}
    {videos.length > 0 && <section className="card space-y-3 p-5"><h2 className="font-semibold">Vídeos</h2>
      {videos.map(v => <figure key={v.id} id={`v-${v.id}`}><video src={v.url} controls playsInline preload="metadata" className="w-full rounded-xl" /><figcaption className="text-xs text-ink/60">{v.name}</figcaption></figure>)}</section>}
    {photos.length > 0 && <section className="card p-5"><h2 className="font-semibold">Fotos</h2>
      <div className="mt-2 grid grid-cols-2 gap-2">{photos.map(p => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={p.name} className="h-40 w-full rounded-xl object-cover" /></a>)}</div></section>}
  </main>;
}
