const resources: Record<string, string> = {
  clientes: "clients", pipeline: "leads", orcamentos: "quotes", vendas: "sales",
  pedidos: "orders", obras: "orders", compras: "purchase_orders", fornecedores: "suppliers",
  estoque: "materials", producao: "production_orders", instalacoes: "installations", servicos: "service_orders",
  financeiro: "financial_entries", relatorios: "sales", auditoria: "audit_logs",
  agenda: "operational_events", medicoes: "measurements", "tabela-calhas": "gutter_prices",
  equipes: "work_planning",
  funcionarios: "profiles", usuarios: "profiles", atendimento: "conversations", fiscal: "fiscal", contratos: "financial_entries",
};

export const moduleResources = [...new Set([...Object.values(resources), "bank_reconciliation", "financial_recurrences", "financial_exports", "stock_movements"])];

export function moduleAccess(pathname: string) {
  const [, section, page] = pathname.split("/");
  // Chegada de materiais: quem mexe no estoque (compras, produção, estoque), sem precisar ver as ordens ou as compras.
  if (section === "producao" && page === "chegadas") return { resource: "stock_movements", management: false };
  // Contrato tem valores e dados do cliente: é de quem acessa o Financeiro.
  if (section === "pedidos" && pathname.split("/")[3] === "contrato") return { resource: "financial_entries", management: false };
  if ((section === "financeiro" && page === "relatorios")||(section==='api'&&page==='financeiro')) return { resource: "financial_exports", management: false };
  if (section === "financeiro" && page === "recorrencias") return { resource: "financial_recurrences", management: false };
  if (section === "financeiro" && page === "conciliacao") return { resource: "bank_reconciliation", management: false };
  if (section === "configuracoes" && (page === "funcionarios" || page === "usuarios")) {
    return { resource: "profiles", management: false };
  }
  if (section === "ficha") return { resource: page === "branco" ? "measurements" : "clients", management: false };
  if (section === "api" && page === "orcamentos") return { resource: "quotes", management: false };

  return {
    resource: Object.hasOwn(resources, section) ? resources[section] : null,
    management: ["configuracoes", "automacoes", "agente-ia", "central-ia"].includes(section),
  };
}

export function isManagement(roles: readonly string[]) {
  return roles.some(role => role === "administrador" || role === "gerente");
}
