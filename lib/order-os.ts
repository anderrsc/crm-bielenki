// Quais pedidos usam a OS das calhas (fábrica + instalação). Esquadrias ficam de fora:
// vão ganhar fluxo e OS próprios. Lista de OS, painel e tela da venda perguntam aqui,
// para não divergirem. No banco, a mesma regra é crm_private.os_is_esquadria.

const ESQUADRIA = "esquadria";

export const isEsquadria = (saleTypeName?: string | null) => (saleTypeName ?? "").toLowerCase().startsWith(ESQUADRIA);

/** Entra no select de `orders` para a consulta poder filtrar pelo tipo de venda. */
export const OS_SALE_TYPE = "sale_type:sale_types!inner(name)";

/** Filtra no banco, antes do limite e da contagem. A consulta precisa ter OS_SALE_TYPE no select. */
export function onlyOrdersWithOs<Q extends { not(column: string, operator: string, value: string): Q }>(query: Q): Q {
  return query.not("sale_type.name", "ilike", `${ESQUADRIA}%`);
}
