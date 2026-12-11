import { Flash } from "@/components/calheiro/flash";
import { SubmitButton } from "@/components/submit-button";
import { requireCalheiro, signedUrls } from "@/lib/calheiro/server";
import { saveCalheiroProfile } from "../actions";

export default async function Page({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const search = await searchParams;
  const { calheiro } = await requireCalheiro();
  const urls = await signedUrls([calheiro.logo_path]);
  const logo = calheiro.logo_path ? urls[calheiro.logo_path] : null;
  return <div className="mx-auto max-w-xl space-y-4">
    <h1 className="text-2xl font-semibold">Meus dados</h1>
    <p className="text-sm text-black/60">Aparecem no orçamento que você manda para o seu cliente.</p>
    <Flash {...search} />
    <form action={saveCalheiroProfile} className="card space-y-3 p-5">
      <label className="block text-sm">Nome da sua empresa<input name="business_name" defaultValue={calheiro.business_name ?? ""} maxLength={160} placeholder={calheiro.name} className="field mt-1 w-full" /></label>
      <label className="block text-sm">Telefone / WhatsApp<input name="phone" defaultValue={calheiro.phone ?? ""} maxLength={40} inputMode="tel" className="field mt-1 w-full" /></label>
      <label className="block text-sm">CPF ou CNPJ (opcional)<input name="document" defaultValue={calheiro.document ?? ""} maxLength={30} className="field mt-1 w-full" /></label>
      <div className="space-y-2 text-sm"><span className="block">Logo</span>
        {logo && <img src={logo} alt="Logo atual" className="h-20 w-auto rounded border border-black/10 bg-white object-contain p-1" />}
        <input type="file" name="logo" accept="image/jpeg,image/png,image/webp" />
        {logo && <label className="flex items-center gap-2"><input type="checkbox" name="remove_logo" value="1" /> Tirar o logo</label>}</div>
      <SubmitButton className="button">Salvar</SubmitButton>
    </form>
  </div>;
}
