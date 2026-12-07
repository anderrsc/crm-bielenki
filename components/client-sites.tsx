import { Building2, Pencil, Plus } from "lucide-react";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { ClientAddressFields } from "@/components/client-address-fields";
import { deleteClientSite, saveClientSite } from "@/app/(crm)/site-actions";

export type ClientSite = {
  id: string; name: string; address: string | null; neighborhood: string | null; city: string | null;
  state: string | null; postal_code: string | null; location_url: string | null;
};

/** Texto de uma obra em uma linha (agenda, serviço, medição). */
export function siteLine(s: Pick<ClientSite, "address" | "neighborhood" | "city" | "state">) {
  return [s.address, s.neighborhood, [s.city, s.state].filter(Boolean).join(" / ")].filter(Boolean).join(" · ");
}

function SiteForm({ clientId, site }: { clientId: string; site?: ClientSite }) {
  return <form action={saveClientSite} className="grid gap-3 sm:grid-cols-2">
    <input type="hidden" name="client_id" value={clientId} />
    {site && <input type="hidden" name="id" value={site.id} />}
    <label><span className="label">Nome da obra (ou do cliente final)</span>
      <input className="field" name="name" required maxLength={120} defaultValue={site?.name ?? ""} placeholder="Ex.: Residencial Aurora, Casa do Sr. João" /></label>
    <label><span className="label">Link da localização <span className="font-normal text-ink/55">(opcional)</span></span>
      <input className="field" name="location_url" inputMode="url" maxLength={500} defaultValue={site?.location_url ?? ""} placeholder="https://maps.app.goo.gl/…" /></label>
    <ClientAddressFields initial={site} />
    <div className="sm:col-span-2"><SubmitButton className="button">{site ? "Salvar obra" : "Adicionar obra"}</SubmitButton></div>
  </form>;
}

/** Obras e outros endereços do cliente: construtores atendem mais de um endereço. */
export function ClientSites({ clientId, sites }: { clientId: string; sites: ClientSite[] }) {
  return <section id="obras" className="card mt-5 scroll-mt-28 overflow-hidden">
    <div className="border-b p-5">
      <h2 className="flex items-center gap-2 font-semibold"><Building2 className="h-4 w-4" /> Obras e outros endereços</h2>
      <p className="text-xs text-ink/50">O endereço do cadastro é o principal. Cadastre aqui as demais obras deste cliente e escolha a obra ao criar serviço ou medição.</p>
    </div>
    {sites.length > 0 && <ul className="divide-y">{sites.map(s => <li key={s.id} className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><p className="font-semibold">{s.name}</p><p className="text-sm text-ink/65">{siteLine(s) || "Sem endereço informado"}</p>
          {s.location_url && <a href={s.location_url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-forest underline">Abrir localização</a>}</div>
        <form><input type="hidden" name="client_id" value={clientId} /><input type="hidden" name="id" value={s.id} />
          <ConfirmButton formAction={deleteClientSite} message="Apagar esta obra do cadastro? Serviços e medições já criados mantêm o endereço que receberam." className="button-ghost text-red-700">Apagar</ConfirmButton></form>
      </div>
      <details className="mt-3"><summary className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-forest"><Pencil className="h-3.5 w-3.5" /> Editar</summary>
        <div className="mt-3"><SiteForm clientId={clientId} site={s} /></div></details>
    </li>)}</ul>}
    <details className="p-4" open={sites.length === 0}><summary className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-forest"><Plus className="h-4 w-4" /> Adicionar obra</summary>
      <div className="mt-3"><SiteForm clientId={clientId} /></div></details>
  </section>;
}
