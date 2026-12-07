import { Building2 } from "lucide-react";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { setRecordSite } from "@/app/(crm)/site-actions";

/** Obra do orçamento ou do pedido: aparece na proposta e nas OS no lugar do endereço do cadastro. */
export function RecordSite({ table, id, clientId, siteId, sites }: {
  table: "quotes" | "orders"; id: string; clientId: string; siteId: string | null; sites: { id: string; name: string }[];
}) {
  return <section className="no-print card mt-5 p-5">
    <h2 className="flex items-center gap-2 font-semibold"><Building2 className="h-4 w-4" /> Obra</h2>
    {sites.length === 0
      ? <p className="mt-1 text-sm text-ink/60">Este cliente não tem outras obras cadastradas; vale o endereço do cadastro. <Link className="font-semibold text-forest underline" href={`/clientes/${clientId}#obras`}>Cadastrar obra</Link></p>
      : <form action={setRecordSite} className="mt-2 flex flex-wrap items-end gap-3">
        <input type="hidden" name="table" value={table} /><input type="hidden" name="id" value={id} />
        <label className="min-w-64 flex-1"><span className="label">Endereço usado {table === "quotes" ? "na proposta e no pedido" : "nas OS, na Agenda e nas medições novas"}</span>
          <select name="client_site_id" className="field" defaultValue={siteId ?? ""}>
            <option value="">Endereço do cadastro do cliente</option>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
        <SubmitButton className="button">Salvar obra</SubmitButton>
      </form>}
  </section>;
}
