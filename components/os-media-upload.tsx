"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp", "application/pdf": "pdf" };

/** Escritório anexa fotos e vídeos; vão direto para o armazenamento (as regras do banco conferem quem é). */
export function OsMediaUpload({ companyId, orderId, serviceId, clientId }: { companyId: string; orderId?: string; serviceId?: string; clientId?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  async function upload(files: File[]) {
    setError(""); setDone("");
    const bad = files.find(f => !EXT[f.type] || f.size > 50 * 1024 * 1024);
    if (bad) { setError(`${bad.name}: use foto, vídeo (MP4/MOV) ou PDF de até 50 MB.`); return; }
    const db = createClient();
    let sentCount = 0;
    for (const [i, file] of files.entries()) {
      setBusy(`Enviando ${i + 1} de ${files.length}…`);
      const path = `${companyId}/${orderId ?? serviceId ?? clientId}/escritorio/${crypto.randomUUID()}.${EXT[file.type]}`;
      const sent = await db.storage.from("os-media").upload(path, file, { contentType: file.type });
      const saved = sent.error ? sent : await db.from("os_media").insert({ order_id: orderId ?? null, service_id: serviceId ?? null, ...(clientId ? { client_id: clientId } : {}), file_path: path, original_name: file.name.slice(0, 200), content_type: file.type });
      if (saved.error) {
        if (!sent.error) await db.storage.from("os-media").remove([path]);
        setError(`${file.name}: não foi possível enviar. Confira a sua permissão e a internet.`); break;
      }
      sentCount++;
    }
    if (sentCount > 0) setDone(sentCount === 1 ? "1 arquivo enviado. Já está no QR." : `${sentCount} arquivos enviados. Já estão no QR.`);
    setBusy(""); if (input.current) input.current.value = ""; router.refresh();
  }
  return <div>
    <label className="block"><span className="label">{clientId ? "Adicionar fotos, vídeos ou PDF do cliente" : "Adicionar fotos, vídeos ou PDF (aparecem no QR)"}</span>
      <input ref={input} type="file" accept="image/*,video/*,application/pdf" multiple disabled={Boolean(busy)} className="field w-full" onChange={e => void upload(Array.from(e.target.files ?? []))} /></label>
    {busy && <p role="status" className="mt-1 text-sm">{busy}</p>}
    {done && !busy && <p role="status" className="mt-1 text-sm font-semibold text-green-800">{done}</p>}
    {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
  </div>;
}
