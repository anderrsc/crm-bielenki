// De qual tela a pessoa veio, para o "Voltar" de um registro não jogar quem estava na Produção,
// no Financeiro ou em outra área para a lista de pedidos ou de vendas.

export type Origin = { href: string; label: string };

// Telas de lista e quadros. Os caminhos mais específicos vêm antes.
const AREAS: [string, string][] = [
  ["/financeiro/receber", "Voltar às contas a receber"], ["/financeiro/pagar", "Voltar às contas a pagar"], ["/financeiro", "Voltar ao Financeiro"],
  ["/producao/chegadas", "Voltar aos materiais a chegar"], ["/producao", "Voltar à Produção"], ["/obras", "Voltar ao quadro de obras"],
  ["/dashboard", "Voltar ao Dashboard"], ["/pendencias", "Voltar às pendências"], ["/agenda", "Voltar à Agenda"], ["/busca", "Voltar à busca"],
  ["/pedidos", "Voltar aos pedidos"], ["/vendas", "Voltar às vendas"], ["/orcamentos", "Voltar aos orçamentos"], ["/clientes", "Voltar aos clientes"],
  ["/pipeline", "Voltar ao Pipeline"], ["/atendimento", "Voltar ao atendimento"], ["/instalacoes", "Voltar às instalações"],
  ["/ordens-servico", "Voltar às ordens de serviço"], ["/servicos", "Voltar aos serviços"], ["/medicoes", "Voltar às medições"],
  ["/compras", "Voltar às compras"], ["/fornecedores", "Voltar aos fornecedores"], ["/estoque", "Voltar ao estoque"],
  ["/equipes", "Voltar às equipes"], ["/relatorios", "Voltar aos relatórios"],
];
const RECORD = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\/|$)/i;
// Cadastros e ferramentas abertas a partir de um registro não viram origem.
const FORM = /\/(novo|nova|editar)(\/|$)|^\/orcamentos\/(calhas|esquadrias)$|^\/contratos(\/|$)/;
const OPENED_FOR_RECORD = ["lancamento", "conta", "pedido"];

const areaOf = (pathname: string) => AREAS.find(([base]) => pathname === base || pathname.startsWith(`${base}/`));

/** A lista passa a ser a origem; dentro de um registro ou cadastro ela continua; fora das áreas, é esquecida. */
export function nextOrigin(pathname: string, search: string, previous: Origin | null): Origin | null {
  const query = new URLSearchParams(search);
  if (RECORD.test(pathname) || FORM.test(pathname) || OPENED_FOR_RECORD.some((key) => query.has(key))) return previous;
  const area = areaOf(pathname);
  if (!area) return null;
  // Mensagens de "salvo" e de erro não voltam junto com os filtros.
  for (const key of ["ok", "erro", "aviso", "recebido", "salvo", "criado"]) query.delete(key);
  const rest = query.toString();
  return { href: rest ? `${pathname}?${rest}` : pathname, label: area[1] };
}

export function parseOrigin(value: string | null): Origin | null {
  try {
    const data = JSON.parse(value ?? "") as Origin;
    return typeof data?.href === "string" && typeof data.label === "string" && areaOf(data.href.split("?")[0]) ? data : null;
  } catch { return null; }
}
