import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerEditor } from "@/components/calheiro/customer-editor";
import { Flash } from "@/components/calheiro/flash";
import { SubmitButton } from "@/components/submit-button";
import { requireCalheiro, serviceClient, signedUrls } from "@/lib/calheiro/server";
import { brl, sanitizeCustomer } from "@/lib/calheiro/pricing";
import { removeCustomerPhoto, startCustomerVersion, uploadCustomerPhoto } from "../../actions";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const { calheiro } = await requireCalheiro();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: q } = await serviceClient().from("calheiro_quotes").select("*").eq("id", id).eq("calheiro_id", calheiro.id).maybeSingle();
  if (!q) notFound();
  const customer = sanitizeCustomer(q.customer);
  const urls = await signedUrls(customer.photos ?? []);
  return <div className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="detail-kind">Nº {q.number} · você paga {brl(Number(q.cost_total))}</p><h1 className="text-2xl font-semibold">Orçamento para o cliente</h1></div>
      <div className="flex gap-2"><Link href={`/calheiro/${id}`} className="button-ghost">Voltar às peças</Link><Link href={`/calheiro/${id}/pdf`} className="button">Ver PDF</Link></div>
    </header>
    <Flash {...search} />
    <section className="card space-y-2 p-4">
      <h2 className="font-semibold">{customer.lines.length ? "Refazer as linhas a partir das peças" : "Começar a partir das peças"}</h2>
      <p className="text-sm text-black/60">Cria uma linha para cada peça com o seu preço + a margem que você escolher. Depois é só ajustar nomes e valores.</p>
      <form action={startCustomerVersion} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={id} />
        <label className="text-sm">Margem sobre o seu preço (%)<input name="margin" inputMode="decimal" defaultValue="40" className="field mt-1 w-32" /></label>
        <SubmitButton className="button-ghost">{customer.lines.length ? "Refazer linhas" : "Criar linhas"}</SubmitButton></form>
    </section>
    <CustomerEditor id={id} initial={customer} customerName={q.customer_name} customerPhone={q.customer_phone} customerAddress={q.customer_address} cost={Number(q.cost_total)} />
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold">Fotos no orçamento</h2>
      <form action={uploadCustomerPhoto} className="flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={id} />
        <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" multiple className="text-sm" /><SubmitButton className="button-ghost" pendingText="Enviando…">Adicionar foto</SubmitButton></form>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{(customer.photos ?? []).map(p => <div key={p} className="space-y-1">
        {urls[p] && <img src={urls[p]} alt="" className="aspect-square w-full rounded-lg object-cover" />}
        <form action={removeCustomerPhoto}><input type="hidden" name="id" value={id} /><input type="hidden" name="path" value={p} /><SubmitButton className="button-ghost w-full" pendingText="…">Remover</SubmitButton></form>
      </div>)}</div>
    </section>
  </div>;
}
