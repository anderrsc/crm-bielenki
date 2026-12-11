import { CalheiroQuoteEditor } from "@/components/calheiro/quote-editor";
import { loadCompanyPricing, requireCalheiro } from "@/lib/calheiro/server";
import { calheiroOptions } from "@/lib/calheiro/pricing";
import { Flash } from "@/components/calheiro/flash";

export default async function Page({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const search = await searchParams;
  const { calheiro, discount, pix } = await requireCalheiro();
  const { prices } = await loadCompanyPricing(calheiro.company_id);
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Novo orçamento</h1>
    <Flash {...search} />
    <CalheiroQuoteEditor options={calheiroOptions(prices)} discount={discount} pix={pix} />
  </div>;
}
