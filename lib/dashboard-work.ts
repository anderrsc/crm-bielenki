import { isManagement } from "@/lib/module-access";

const LINKS = {
  atendimento: {href:"/atendimento",label:"Atendimento",description:"Conversas e respostas",resource:"conversations"},
  orcamentos: {href:"/orcamentos",label:"Orçamentos",description:"Consultar e acompanhar propostas",resource:"quotes"},
  clientes: {href:"/clientes",label:"Clientes",description:"Cadastros e histórico",resource:"clients"},
  pipeline: {href:"/pipeline",label:"Oportunidades",description:"Acompanhar negociações",resource:"leads"},
  vendas: {href:"/vendas",label:"Vendas",description:"Pedidos fechados e recebimentos",resource:"sales"},
  pedidos: {href:"/pedidos",label:"Pedidos",description:"Próximas etapas e pendências",resource:"orders"},
  medicoes: {href:"/medicoes",label:"Medições",description:"Visitas e conferências",resource:"measurements"},
  agenda: {href:"/agenda",label:"Agenda",description:"Compromissos e tarefas",resource:"operational_events"},
  producao: {href:"/producao",label:"Produção",description:"Etapas e ordens em andamento",resource:"production_orders"},
  chegadas: {href:"/producao/chegadas",label:"Chegada de materiais",description:"Acompanhar recebimentos",resource:"stock_movements"},
  estoque: {href:"/estoque",label:"Estoque",description:"Materiais disponíveis",resource:"materials"},
  compras: {href:"/compras",label:"Compras",description:"Pedidos e recebimentos de fornecedores",resource:"purchase_orders"},
  instalacoes: {href:"/instalacoes",label:"Instalações",description:"Serviços a executar e checklists",resource:"installations"},
  servicos: {href:"/servicos",label:"Serviços",description:"Manutenções e atendimentos",resource:"service_orders"},
  receber: {href:"/financeiro/receber",label:"Contas a receber",description:"Vencimentos e baixas",resource:"financial_entries"},
  pagar: {href:"/financeiro/pagar",label:"Contas a pagar",description:"Obrigações e vencimentos",resource:"financial_entries"},
} as const;
type Key=keyof typeof LINKS;
const ROLE_LINKS:Record<string,readonly Key[]> = {
  administrador:["pedidos","vendas","receber","producao","atendimento","agenda"],
  gerente:["pedidos","vendas","producao","agenda","atendimento","receber"],
  vendedor:["orcamentos","pipeline","clientes","atendimento","vendas","medicoes","agenda","pedidos"],
  atendente:["atendimento","clientes","pipeline","orcamentos","agenda","medicoes"],
  compras:["compras","chegadas","estoque","pedidos","producao"],
  estoque:["estoque","chegadas","compras","producao"],
  producao:["producao","pedidos","chegadas","estoque","medicoes","agenda"],
  instalador:["instalacoes","agenda","pedidos","servicos","medicoes"],
  financeiro:["receber","pagar","vendas","compras","clientes"],
};
export function defaultDashboardTab(roles:readonly string[],requested?:string) {
  if(requested && ["geral","comercial","producao","financeiro","trabalho"].includes(requested))return requested;
  return roles.length&&!isManagement(roles)?"trabalho":"geral";
}
export function workShortcuts(roles:readonly string[],allowed:readonly string[]) {
  const viewable=new Set(allowed);
  const unique=[...new Set<Key>([...roles.flatMap(role=>ROLE_LINKS[role]??[]),...Object.keys(LINKS) as Key[]])];
  return unique.map(key=>LINKS[key]).filter(link=>viewable.has(link.resource)).slice(0,8);
}
