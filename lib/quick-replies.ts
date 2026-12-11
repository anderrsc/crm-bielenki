// Respostas prontas do Atendimento.
/** Mensagem que acompanha o PDF do orçamento (aprovada pelo Anderson). */
export const QUOTE_MESSAGE = `{nome}, segue o seu orçamento! Preparamos tudo conforme conversamos.

Hoje estamos com prazo de até 20 dias corridos para execução. E o pagamento fica bem facilitado: 50% de entrada no Pix ou em dinheiro, e o restante em até 6x sem juros no cartão de crédito.

Qualquer ajuste ou dúvida, é só me chamar. Se estiver tudo certo, me confirma por aqui que já garantimos a sua data na agenda!`;
/** Texto antigo da resposta /orcamento: troca pelo novo se ninguém editou. */
export const OLD_QUOTE_REPLY = "{nome}, segue o seu orçamento. Qualquer dúvida estou à disposição!";

// Começo sugerido. Atalhos que dependem de dado da empresa (endereço, horário, chave Pix) não vêm prontos:
// com [colchetes] por preencher eles chegavam ao cliente como "[chave]" (QA-008). A equipe cria com o dado real.
export const QUICK_REPLY_DEFAULTS: Array<{ shortcut: string; body: string }> = [
  { shortcut: "foto", body: "{nome}, se puder me manda uma foto do local (de longe e de perto) que ajuda bastante a montar o orçamento certinho." },
  { shortcut: "medidas", body: "{nome}, você já tem as medidas? Se não tiver, a gente agenda uma visita técnica para medir." },
  { shortcut: "orcamento", body: QUOTE_MESSAGE },
];


/** Troca {nome} pelo primeiro nome do contato (ou tira, se não tiver nome). */
export function fillQuickReply(body: string, contactName?: string | null): string {
  const first = (contactName ?? "").trim().split(/\s+/)[0];
  const name = first && !/^[\d(+]/.test(first) ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "";
  const out = name ? body.replace(/\{nome\}/gi, name) : body.replace(/\s*\{nome\}\s*,?\s*/gi, " ").replace(/\s+([!?.,])/g, "$1");
  return out.trim().replace(/^./, (c) => c.toUpperCase());
}

/** "/pi" no começo da mensagem → filtra os atalhos que começam com "pi". */
export function quickReplyQuery(text: string): string | null {
  const m = text.match(/^\/(\S*)$/);
  return m ? m[1].toLowerCase() : null;
}

/** Campos "[assim]" que ficaram sem preencher na mensagem (modelo não terminado). */
export function unfilledPlaceholders(text: string): string[] {
  return [...new Set(text.match(/\[[^\]\n]{1,80}\]/g) ?? [])];
}

/** Mensagem de erro se o texto ainda tem campo por preencher; null se pode enviar. */
export function placeholderError(text: string): string | null {
  const left = unfilledPlaceholders(text);
  if (!left.length) return null;
  return `A mensagem ainda tem ${left.length === 1 ? "um campo" : "campos"} para preencher: ${left.slice(0, 3).join(", ")}. Troque pelo dado real antes de enviar.`;
}
