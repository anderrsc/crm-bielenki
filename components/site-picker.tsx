"use client";

import { useEffect, useState } from "react";
import { Building2 } from "lucide-react";

export type PickerSite = {
  id: string; client_id: string; name: string; address: string | null; neighborhood: string | null;
  city: string | null; location_url: string | null;
};

function setField(form: HTMLFormElement, name: string, value: string) {
  const el = form.elements.namedItem(name);
  if (!(el instanceof HTMLInputElement)) return;
  // Setter nativo + evento: o React e a memória do formulário percebem a mudança.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Escolhe uma das obras do cliente e copia o endereço para os campos do local do atendimento. */
export function SitePicker({ sites, clientId }: { sites: PickerSite[]; clientId?: string }) {
  const [client, setClient] = useState(clientId ?? "");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const form = anchor?.closest("form");
    const select = form?.elements.namedItem("client_id");
    if (!(select instanceof HTMLSelectElement)) return;
    const sync = () => setClient(select.value);
    sync();
    select.addEventListener("change", sync);
    return () => select.removeEventListener("change", sync);
  }, [anchor]);

  const mine = sites.filter(s => s.client_id === client);
  return <div ref={setAnchor} className="sm:col-span-2">
    {mine.length > 0 && <label className="block"><span className="label flex items-center gap-1"><Building2 className="h-3.5 w-3.5" /> Obra do cliente</span>
      <select className="field" defaultValue="" onChange={event => {
        const site = mine.find(s => s.id === event.target.value);
        const form = event.target.closest("form");
        if (!site || !form) return;
        setField(form, "address", site.address ?? "");
        setField(form, "neighborhood", site.neighborhood ?? "");
        setField(form, "city", site.city ?? "");
        setField(form, "location_url", site.location_url ?? "");
      }}>
        <option value="">Escolha para preencher o endereço…</option>
        {mine.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>}
  </div>;
}
