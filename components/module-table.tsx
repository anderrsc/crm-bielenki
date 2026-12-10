import { statusLabel } from "@/lib/status-label";
import { LiveSearchForm } from "./live-search-form";
import { StatusBadge } from "./status-badge";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ArrowUpRight, Plus, Printer, Search } from "lucide-react";
import { ModuleConfig } from "@/lib/modules";
import { money, shortDate } from "@/lib/utils";

const get = (row: Record<string, unknown>, path: string) => path.split(".").reduce<unknown>((v, key) => (v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined), row);

export function ModuleTable({ config, rows, base, query, error, page = 1, hasMore = false, tabs, extraQuery = "" }: { tabs?: React.ReactNode; extraQuery?: string; config: ModuleConfig; rows: Record<string, unknown>[]; base: string; query?: string; error?: string; page?: number; hasMore?: boolean }) {
  const Icon = config.icon;
  const qs = (p: number) => `/${base}?pagina=${p}${query ? `&q=${encodeURIComponent(query)}` : ""}${extraQuery}`;
  return <div className="mx-auto max-w-[1500px]">
    <div className="mh-hero is-simple module-hero"><div className="mh-hero-main module-hero-main"><span className="module-hero-icon" aria-hidden><Icon className="h-6 w-6" /></span><div className="min-w-0"><h1 className="mh-greeting">{config.title}</h1><p className="module-hero-desc">{config.description}</p><p className="mh-hero-note module-hero-count">{rows.length} {rows.length === 1 ? "registro" : "registros"}{page > 1 ? ` · página ${page}` : ""}</p></div></div><div className="mh-hero-actions module-hero-actions">
      {base === "medicoes" && (
        <Link className="mh-pill" href="/medicoes/ficha-em-branco">
          <Printer className="h-4 w-4" /> Imprimir ficha de medidas
        </Link>
      )}
      {base==="orcamentos"&&<Link className="mh-pill" href="/orcamentos/esquadrias"><Plus className="h-4 w-4"/>Orçamento de esquadrias</Link>}{config.create && <Link className="mh-pill is-primary" href={config.create}><Plus className="h-4 w-4" /> {/^(\S*(a|ção)|ordem)(\s|$)/i.test(config.singular) ? "Nova" : "Novo"} {config.singular}</Link>}</div></div>
    {tabs}<div className="card overflow-hidden"><div className="border-b p-4"><LiveSearchForm query={query} className="relative max-w-md"><Search className="absolute left-3 top-3 h-4 w-4 text-ink/35"/><input className="field pl-10" name="q" defaultValue={query} placeholder={`Buscar ${config.singular}...`} aria-label={`Buscar ${config.singular}`} /></LiveSearchForm></div>
      {error ? <div className="m-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">Falha ao consultar os dados: {error}</div> : rows.length ? <div className="overflow-x-auto"><table className="mobile-record-table w-full min-w-[850px] text-left text-sm"><thead className="bg-cream/70 text-[11px] text-ink/45"><tr>{config.columns.map(c => <th className="px-5 py-3 font-semibold" key={c.key}>{c.label}</th>)}<th /></tr></thead><tbody className="divide-y">{rows.map((row, index) => <tr className="transition hover:bg-cream/35" key={String(row.id ?? index)}>{config.columns.map(c => { const value = get(row, c.key); return <td data-label={c.label} className="max-w-xs px-5 py-4" key={c.key}>{c.kind === "money" ? <b>{money(value as number)}</b> : c.kind === "date" ? shortDate(value as string) : c.kind === "status" ? <StatusBadge value={String(value ?? "-")} /> : c.kind === "number" ? <span className={Number(value) < 0 ? "font-semibold text-red-700" : "text-ink/65"}>{value == null ? "-" : Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</span> : <span className={c.key.includes("name") || c.key.includes("number") ? "font-semibold" : "text-ink/65"}>{String(value ?? "-")}</span>}</td>})}<td className="px-5"><Link aria-label="Abrir" href={`/${base}/${row.id}`}><ArrowUpRight className="h-4 w-4 text-ink/35" /></Link></td></tr>)}</tbody></table></div> : <div className="flex min-h-64 flex-col items-center justify-center p-8 text-center"><div className="rounded-full bg-cream p-4"><Icon className="h-6 w-6 text-forest" /></div><h3 className="mt-4 font-semibold">Nenhum registro encontrado</h3><p className="mt-1 max-w-sm text-sm text-ink/45">Os registros salvos no Supabase aparecerão aqui. Ajuste a busca ou crie o primeiro {config.singular}.</p></div>}
      {(page > 1 || hasMore) && <div className="flex items-center justify-between border-t px-5 py-3 text-sm"><Link href={page > 1 ? qs(page - 1) : "#"} className={`flex items-center gap-1.5 font-semibold ${page <= 1 ? "pointer-events-none text-ink/25" : "text-forest hover:underline"}`}><ArrowLeft className="h-4 w-4"/>Anterior</Link><span className="text-ink/45">Página {page}</span><Link href={hasMore ? qs(page + 1) : "#"} className={`flex items-center gap-1.5 font-semibold ${!hasMore ? "pointer-events-none text-ink/25" : "text-forest hover:underline"}`}>Próxima<ArrowRight className="h-4 w-4"/></Link></div>}
    </div>
  </div>;
}

function Status({ value }: { value: string }) { const normalized = value.toLowerCase(); const color = normalized.includes("atras") || normalized.includes("venc") || normalized.includes("bloq") ? "bg-red-50 text-red-700" : normalized.includes("pago") || normalized.includes("concl") || normalized.includes("recebido completo") || normalized.includes("ativo") ? "bg-emerald-50 text-emerald-700" : normalized.includes("parcial") ? "bg-orange-50 text-orange-700" : "bg-amber-50 text-amber-800"; return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${color}`}>{statusLabel(value)}</span> }
