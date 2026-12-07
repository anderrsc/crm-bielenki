// Contrato compartilhado entre o launcher e a API. Nunca aceita tabela ou coluna do navegador.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGES = {
  pedidos: { resource:"orders", columns:"id,order_number,operational_status,next_action,blocked_reason,client_id", label:"Pedido" },
  vendas: { resource:"sales", columns:"id,sale_number,operational_status,client_id", label:"Venda" },
  orcamentos: { resource:"quotes", columns:"id,quote_number,status,client_id", label:"Orçamento" },
  clientes: { resource:"clients", columns:"id,name,status", label:"Cliente" },
  atendimento: { resource:"conversations", columns:"id,status,client_id", label:"Conversa WhatsApp" },
} as const;
export type ContextPage = keyof typeof PAGES;
export function parseLiaPage(value:unknown) {
  if(typeof value!=="string"||value.length>180) return null;
  const m = /^\/([a-z]+)\/([0-9a-f-]+)\/?$/i.exec(value);
  const chat = /^\/atendimento\?c=([0-9a-f-]+)$/i.exec(value);
  const page = (chat?"atendimento":m?.[1]) as ContextPage | undefined;
  const id = chat?.[1]??m?.[2];
  if(!page||!Object.prototype.hasOwnProperty.call(PAGES,page)||!id||!UUID.test(id))return null;
  if(page==="atendimento"&&!chat)return null;
  return {page,id,...PAGES[page]};
}

export function contextualSuggestions(page:ContextPage) {
  switch(page) {
    case "pedidos": return ["Qual é a próxima ação deste pedido?","O que está impedindo o avanço deste pedido?"];
    case "vendas": return ["Qual é a situação desta venda?","Consulte os orçamentos deste cliente"];
    case "orcamentos": return ["Qual é a situação deste orçamento?","Consulte os orçamentos deste cliente"];
    case "clientes": return ["Consulte os orçamentos deste cliente","Consulte as contas em aberto deste cliente"];
    case "atendimento": return ["Qual é o status desta conversa?","Consulte os orçamentos do cliente vinculado"];
  }
}
