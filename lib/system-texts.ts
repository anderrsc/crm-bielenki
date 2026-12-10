// Textos padrão do sistema (Configurações › Textos padrão). O original de cada um mora aqui; o banco guarda
// só o que o dono mudou. Sem acesso a servidor: telas, mensagens e testes usam as mesmas funções.
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_QUOTE_VALIDITY_DAYS } from "@/lib/utils";

export const PICKUP_NOTE_MARK = "Orçamento pela tabela de retirada na empresa";

export const SYSTEM_TEXT_DEFAULTS = {
  prazo_calhas: "A combinar",
  prazo_esquadrias: "A combinar",
  prazo_retirada: "Sem instalação (retirada)",
  validade_dias: String(DEFAULT_QUOTE_VALIDITY_DAYS),
  observacoes_calhas: "",
  observacoes_esquadrias: "",
  observacao_retirada: "os valores já consideram 25% de desconto sobre a tabela padrão e não incluem instalação, mão de obra no local nem frete. O material deve ser retirado em nossa sede, em data e horário combinados após a confirmação do pedido. Recomendamos conferir as peças e medidas no ato da retirada; o transporte e a instalação ficam sob responsabilidade do cliente.",
  formas_pagamento: "",
  rodape_orcamento: "",
  qr_link: "",
  qr_legenda: "Acesse nosso portfólio completo",
  msg_pix: "{nome}, segue os dados para o Pix {referencia}:\n\nValor: {valor}\nChave Pix: {chave}\nFavorecido: {favorecido}\n\nLogo abaixo vai o código Pix copia e cola, já com o valor. Depois é só me enviar o comprovante por aqui.",
  msg_recibo: "{saudacao} Aqui é da {empresa}.\n\nConfirmamos o recebimento de *{valor}* via {forma} em {data} {referencia}.\n\nSegue o seu recibo nº {recibo}. {situacao}",
  msg_recibo_agradecimento: "Muito obrigado pela confiança! 🙏",
  // Os dois abaixo são montados no banco (crm_private.os_queue_message); o teste confere que o texto é o mesmo.
  msg_concluido: "{saudacao} Aqui é da {empresa}.\n\nInformamos que o {servico} ({numero}) foi concluído. Recomendamos que faça uma vistoria para verificar se tudo ficou como esperado.\n\nPedimos, por gentileza, que nos confirme por aqui se está tudo certo, para registrarmos a sua satisfação e finalizarmos o atendimento. Caso note algo que precise de ajuste, é só responder esta mensagem.\n\nAgradecemos a confiança!",
  msg_nao_concluido: "{saudacao} Aqui é da {empresa}.\n\nO {servico} ({numero}) ainda não pôde ser concluído{motivo}. Não se preocupe: em breve vamos combinar o nosso retorno para finalizá-lo.\n\nContamos com a sua compreensão e estamos à disposição.",
  msg_pagamento: "{saudacao} Obrigado pela confirmação.\n\nSegue o pagamento final do {referencia}:\nValor: {valor}\n{pix}\n\nApós o pagamento, envie o comprovante por aqui, por gentileza.",
};

export type SystemTextKey = keyof typeof SYSTEM_TEXT_DEFAULTS;
export type SystemTexts = Record<SystemTextKey, string>;

/** Textos que já tinham coluna própria no cadastro da empresa: continuam lá (sem cópia). */
export const COMPANY_COLUMNS = { validade_dias: "default_validity_days", rodape_orcamento: "quote_footer", qr_link: "qr_code_url", qr_legenda: "qr_code_label" } as const;

export const PAYMENT_OPTIONS = [
  { value: "pix", label: "PIX" }, { value: "cartao", label: "Cartão" }, { value: "cheque", label: "Cheque" }, { value: "dinheiro", label: "Dinheiro" }, { value: "transferencia", label: "Transferência" },
];

export type TextField = {
  key: SystemTextKey; label: string; help?: string;
  kind: "linha" | "texto" | "numero" | "pagamentos";
  max: number;
  /** Marcadores que o texto aceita, com o que cada um vira. */
  tokens?: [string, string][];
};
export type TextGroup = { id: string; title: string; help: string; restorable: boolean; fields: TextField[] };

const GREETING: [string, string] = ["{saudacao}", "“Olá, Maria!” (ou só “Olá!”)"];
const SERVICE_TOKENS: [string, string][] = [GREETING, ["{nome}", "primeiro nome do cliente"], ["{empresa}", "nome da empresa"], ["{servico}", "“serviço do seu pedido” ou “seu serviço”"], ["{numero}", "número do pedido ou serviço"]];

export const SYSTEM_TEXT_GROUPS: TextGroup[] = [
  { id: "orcamentos", title: "Orçamentos", help: "Já vêm preenchidos nos orçamentos novos. Os que já foram salvos não mudam.", restorable: false, fields: [
    { key: "prazo_calhas", label: "Prazo de instalação — calhas", kind: "linha", max: 120 },
    { key: "prazo_esquadrias", label: "Prazo de instalação — esquadrias", kind: "linha", max: 120 },
    { key: "validade_dias", label: "Validade do orçamento (dias)", kind: "numero", max: 3 },
    { key: "observacoes_calhas", label: "Observações — calhas", help: "Uma por linha. Em branco, o orçamento começa sem observações.", kind: "texto", max: 3000 },
    { key: "observacoes_esquadrias", label: "Observações — esquadrias", help: "Uma por linha. Em branco, o orçamento começa sem observações.", kind: "texto", max: 3000 },
    { key: "formas_pagamento", label: "Forma de pagamento padrão", help: "Já vem escolhida em todo orçamento novo (o vendedor pode trocar). Em \"Nenhuma\", cada orçamento sai sem forma escolhida e a proposta mostra um traço até o vendedor escolher.", kind: "pagamentos", max: 80 },
  ] },
  { id: "retirada", title: "Retirada na empresa", help: "Usados quando o orçamento de calhas é pela tabela de retirada.", restorable: true, fields: [
    { key: "prazo_retirada", label: "Prazo que aparece na retirada", kind: "linha", max: 120 },
    { key: "observacao_retirada", label: "Observação da retirada", help: `Aparece depois de “${PICKUP_NOTE_MARK}:”.`, kind: "texto", max: 1000 },
  ] },
  { id: "impresso", title: "Rodapé e QR code do orçamento", help: "Atenção: o rodapé e o QR code fazem parte do desenho do impresso e mudam também nos orçamentos já feitos.", restorable: false, fields: [
    { key: "rodape_orcamento", label: "Texto quando o orçamento não tem observações", kind: "texto", max: 2000 },
    { key: "qr_link", label: "Link do QR code (site, Instagram, catálogo)", help: "Em branco usa o portfólio 3D.", kind: "linha", max: 300 },
    { key: "qr_legenda", label: "Legenda do QR code", kind: "linha", max: 80 },
  ] },
  { id: "pix", title: "Cobrança por Pix", help: "Mensagem do botão “Cobrar via Pix” no Atendimento. O código copia e cola vai em seguida.", restorable: true, fields: [
    { key: "msg_pix", label: "Mensagem", kind: "texto", max: 1500, tokens: [["{nome}", "primeiro nome do cliente"], ["{referencia}", "“da entrada (50%) referente a orçamento 12”"], ["{valor}", "valor cobrado"], ["{chave}", "chave Pix"], ["{favorecido}", "nome do titular"]] },
  ] },
  { id: "recibo", title: "Recibo de pagamento", help: "Vai junto com o PDF do recibo.", restorable: true, fields: [
    { key: "msg_recibo", label: "Mensagem", kind: "texto", max: 1500, tokens: [GREETING, ["{nome}", "primeiro nome do cliente"], ["{empresa}", "nome da empresa"], ["{valor}", "valor recebido"], ["{forma}", "forma de pagamento"], ["{data}", "data do pagamento"], ["{referencia}", "pedido ou venda"], ["{recibo}", "número do recibo"], ["{situacao}", "saldo que falta, ou quitado + agradecimento"]] },
    { key: "msg_recibo_agradecimento", label: "Agradecimento quando quita tudo", kind: "linha", max: 200 },
  ] },
  { id: "pos", title: "Depois da instalação", help: "Mensagens que ficam esperando a sua aprovação em Ordens de serviço › Pós-instalação.", restorable: true, fields: [
    { key: "msg_concluido", label: "Serviço concluído", kind: "texto", max: 1500, tokens: SERVICE_TOKENS },
    { key: "msg_nao_concluido", label: "Serviço não concluído", kind: "texto", max: 1500, tokens: [...SERVICE_TOKENS, ["{motivo}", "“ por causa das condições do tempo” etc."]] },
    { key: "msg_pagamento", label: "Dados do pagamento final", kind: "texto", max: 1500, tokens: [GREETING, ["{nome}", "primeiro nome do cliente"], ["{referencia}", "“pedido 12” ou “serviço 7”"], ["{valor}", "saldo a pagar"], ["{pix}", "chave e titular (some se não tiver)"]] },
  ] },
];

export const isCompanyColumn = (key: SystemTextKey): key is keyof typeof COMPANY_COLUMNS => key in COMPANY_COLUMNS;

/** Junta o que foi mudado com o original. Texto apagado volta ao original. */
export function mergeSystemTexts(rows: { key: string; value: string }[] = [], company?: Record<string, unknown> | null): SystemTexts {
  const texts: SystemTexts = { ...SYSTEM_TEXT_DEFAULTS };
  for (const { key, value } of rows) if (Object.hasOwn(texts, key) && value?.trim()) texts[key as SystemTextKey] = value;
  for (const [key, column] of Object.entries(COMPANY_COLUMNS)) {
    const value = String(company?.[column] ?? "").trim();
    if (value) texts[key as SystemTextKey] = value;
  }
  return texts;
}

/** Nunca derruba quem chama: sem banco, sem tabela ou com erro, valem os originais. */
export async function loadSystemTexts(db: SupabaseClient, companyId?: string): Promise<SystemTexts> {
  try {
    let texts = db.from("system_texts").select("key,value");
    let company = db.from("companies").select(Object.values(COMPANY_COLUMNS).join(","));
    if (companyId) { texts = texts.eq("company_id", companyId); company = company.eq("id", companyId); }
    const [rows, own] = await Promise.all([texts, company.limit(1).maybeSingle()]);
    return mergeSystemTexts((rows.data ?? []) as { key: string; value: string }[], own.data as Record<string, unknown> | null);
  } catch { return { ...SYSTEM_TEXT_DEFAULTS }; }
}

export type QuoteDefaults = { prazo: string; observacoes: string; validadeDias: number; prazoRetirada: string; observacaoRetirada: string };

export function quoteDefaults(texts: SystemTexts, kind: "calhas" | "esquadrias"): QuoteDefaults {
  return {
    prazo: texts[`prazo_${kind}`], observacoes: texts[`observacoes_${kind}`],
    validadeDias: Number(texts.validade_dias) || Number(SYSTEM_TEXT_DEFAULTS.validade_dias),
    prazoRetirada: texts.prazo_retirada,
    // Uma linha só: é pela marca no começo da linha que a observação entra e sai do orçamento.
    observacaoRetirada: `${PICKUP_NOTE_MARK}: ${texts.observacao_retirada.replace(/\s*\n\s*/g, " ").trim()}`,
  };
}

export const greeting = (name?: string | null) => name ? `Olá, ${name}!` : "Olá!";

/** Troca os marcadores. Sem nome, "{nome}," some; linha que ficou vazia por causa de um marcador também. */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  const lines = template.replace(/\r\n/g, "\n").split("\n").flatMap((line) => {
    if (!/\{\w+\}/.test(line)) return [line];
    const source = vars.nome === "" ? line.replace(/\{nome\},?[ \t]*/g, "") : line;
    const out = source.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(vars, key) ? vars[key] : token)
      .replace(/(\S) {2,}/g, "$1 ").replace(/ +([:!?.,])/g, "$1").trimEnd();
    return out.trim() ? [out] : [];
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}
