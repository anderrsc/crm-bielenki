// Grupos de etapa do pedido para o Dashboard. A etapa é a da lista de Pedidos (coluna `etapa` de v_order_overview):
// cada pedido ativo está em exatamente uma etapa e, portanto, em exatamente um grupo. O cartão e a lista usam esta mesma tabela.
export type EtapaGroup = { key: string; label: string; patterns: string[] };

/** Padrões terminados em "*" valem como "começa com". */
export const ETAPA_GROUPS: EtapaGroup[] = [
  { key: "aberto", label: "Em aberto / aguardando material", patterns: ["Em aberto", "Aguardando material"] },
  { key: "medidas", label: "Medidas", patterns: ["Definir conferência de medidas", "Aguardando conferência de medidas", "Medidas aguardando validação", "Orçamento a revisar"] },
  { key: "corte", label: "Aguardando corte", patterns: ["Aguardando liberação para corte"] },
  { key: "producao", label: "Em produção", patterns: ["Produção: *"] },
  { key: "concluida", label: "Produção concluída", patterns: ["Produção concluída"] },
  { key: "instalacao", label: "Instalação / retirada", patterns: ["Pronto para instalar", "Pronto para retirada", "Instalação agendada", "Retirada marcada", "Em instalação", "Em retirada"] },
  { key: "instalado", label: "Instalado / retirado", patterns: ["Instalado", "Retirado"] },
];
export const OTHER_GROUP: EtapaGroup = { key: "outras", label: "Outras etapas", patterns: [] };

const matches = (etapa: string, pattern: string) => pattern.endsWith("*") ? etapa.startsWith(pattern.slice(0, -1)) : etapa === pattern;
export function groupOfEtapa(etapa: string | null | undefined): EtapaGroup {
  const e = (etapa ?? "").trim();
  return ETAPA_GROUPS.find(g => g.patterns.some(p => matches(e, p))) ?? OTHER_GROUP;
}

/** Soma por grupo; a soma dos grupos é sempre o total (o que não cabe em nenhum cai em "Outras etapas"). */
export function countByGroup(rows: Array<{ etapa: string | null; quantidade: number }>) {
  const counts = new Map<string, number>([...ETAPA_GROUPS, OTHER_GROUP].map(g => [g.key, 0]));
  for (const r of rows) { const k = groupOfEtapa(r.etapa).key; counts.set(k, (counts.get(k) ?? 0) + Number(r.quantidade || 0)); }
  const groups = [...ETAPA_GROUPS, OTHER_GROUP].map(g => ({ ...g, count: counts.get(g.key) ?? 0 }));
  return { groups, total: groups.reduce((s, g) => s + g.count, 0) };
}

/** Filtro PostgREST `or` para a coluna `etapa` de um ou mais grupos ("producao,corte"); usa aspas por causa dos ":" e espaços. */
export function etapaGroupFilter(keys: string): string | null {
  const groups = keys.split(",").map(k => ETAPA_GROUPS.find(x => x.key === k.trim())).filter((g): g is EtapaGroup => !!g);
  if (!groups.length) return null;
  return groups.flatMap(g => g.patterns).map(p => p.endsWith("*") ? `etapa.like."${p.slice(0, -1)}*"` : `etapa.eq."${p}"`).join(",");
}

/** Percentual de 0 a 100 com vírgula decimal (pt-BR); nunca passa de 100%. */
export function percentBr(value: number, total: number): string {
  const pct = total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0;
  return pct.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 1 }) + "%";
}
