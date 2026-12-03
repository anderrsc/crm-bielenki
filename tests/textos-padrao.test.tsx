// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const rpc = vi.fn(async (_name: string, _args: { p_values: Record<string, string> }) => ({ error: null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({ rpc })), getRequestClient: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((url: string) => { throw new Error(`redirect:${url}`); }) }));
vi.mock("@/app/(crm)/actions", () => ({ saveGutterQuote: vi.fn(), updateGutterQuote: vi.fn(), createWindowQuote: vi.fn() }));
vi.mock("@/app/(crm)/client-options-actions", () => ({ searchClientOptions: vi.fn(async () => ({ items: [] })) }));
vi.mock("@/app/(crm)/quote-reader-actions", () => ({ readQuotePdf: vi.fn() }));
vi.mock("@/app/(crm)/wvetro-actions", () => ({ readWvetroProposal: vi.fn() }));
vi.mock("@/app/(crm)/quick-replies-actions", () => ({ listQuickReplies: vi.fn(async () => ({ ok: true, replies: [{ id: "1", shortcut: "orcamento", body: "Meu texto" }] })), saveQuickReply: vi.fn(), deleteQuickReply: vi.fn() }));

import { saveSystemTexts } from "@/app/(crm)/system-text-actions";
import { GutterQuote } from "@/components/gutter-quote";
import { SystemTextsView } from "@/components/system-texts-page";
import { WindowQuote } from "@/components/window-quote";
import { paymentMessage } from "@/lib/os-messages";
import { pixChargeMessage } from "@/lib/pix";
import { quoteMessage } from "@/lib/quote-message";
import { SYSTEM_TEXT_DEFAULTS, mergeSystemTexts, quoteDefaults } from "@/lib/system-texts";

beforeEach(() => {
  localStorage.clear(); rpc.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ draft: null, drafts: [] }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const rates = { matrix: [], paints: [] };
const hidden = (container: HTMLElement, name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value;
const windowPayload = (container: HTMLElement) => JSON.parse(hidden(container, "payload"));

test("orçamento novo de calhas e de esquadrias sai com o prazo A combinar", () => {
  const gutter = render(<GutterQuote prices={[]} rates={rates} clients={[]} userId="u1" />);
  expect(hidden(gutter.container, "installation_deadline")).toBe("A combinar");
  gutter.unmount();
  const window_ = render(<WindowQuote clients={[]} userId="u1" />);
  expect(windowPayload(window_.container).installation_deadline).toBe("A combinar");
});

test("os textos editados preenchem o orçamento novo", () => {
  const texts = mergeSystemTexts([{ key: "prazo_esquadrias", value: "40 dias" }, { key: "observacoes_esquadrias", value: "Vidro incluso." }], { default_validity_days: 20 });
  const { container } = render(<WindowQuote clients={[]} userId="u1" defaults={quoteDefaults(texts, "esquadrias")} />);
  const payload = windowPayload(container);
  expect(payload).toMatchObject({ installation_deadline: "40 dias", notes: "Vidro incluso." });
  const days = (Date.parse(payload.valid_until) - Date.parse(new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }))) / 86_400_000;
  expect(days).toBe(20);
});

test("retirada usa o prazo e a observação editados e volta ao padrão", () => {
  const texts = mergeSystemTexts([{ key: "prazo_retirada", value: "Retirar na loja" }, { key: "observacao_retirada", value: "traga o pedido.\nObrigado." }]);
  const { container } = render(<GutterQuote prices={[]} rates={rates} clients={[]} userId="u1" defaults={quoteDefaults(texts, "calhas")} />);
  fireEvent.click(screen.getByRole("button", { name: /retirada/i }));
  expect(hidden(container, "installation_deadline")).toBe("Retirar na loja");
  expect(container.querySelector("textarea")!.value).toBe("Orçamento pela tabela de retirada na empresa: traga o pedido. Obrigado.");
  fireEvent.click(screen.getByRole("button", { name: /instala/i }));
  expect(hidden(container, "installation_deadline")).toBe("A combinar");
  expect(container.querySelector("textarea")!.value).toBe("");
});

test("orçamento que já existe mantém o prazo gravado", () => {
  const initial = { id: "q", client_id: "", discount: 0, freight: 0, notes: "", valid_until: "2027-01-01", installation_deadline: "Até 15 dias", items: [], special_items: [] };
  const { container } = render(<GutterQuote prices={[]} rates={rates} clients={[]} userId="u1" initial={initial as never} />);
  expect(hidden(container, "installation_deadline")).toBe("Até 15 dias");
});

test("mensagens originais continuam iguais e a editada é usada", () => {
  const pix = { amount: 500, percent: 50, what: "orçamento 1882", key: "chave", holder: "Marquinhos" };
  expect(pixChargeMessage({ ...pix, firstName: "Carlos" })).toMatch(/^Carlos, segue os dados para o Pix da entrada \(50%\) referente a orçamento 1882:\n\nValor: R\$\s500,00\nChave Pix: chave\nFavorecido: Marquinhos\n\nLogo abaixo/);
  expect(pixChargeMessage({ ...pix, percent: null, what: "" })).toMatch(/^Segue os dados para o Pix:\n/);
  expect(pixChargeMessage({ ...pix, firstName: "Ana" }, "Oi {nome}! Pix: {chave}")).toBe("Oi Ana! Pix: chave");
  const payment = { client: "Contato", reference: "pedido 9", amount: 10, account: null };
  expect(paymentMessage(payment)).toMatch(/^Olá! Obrigado pela confirmação\.\n\nSegue o pagamento final do pedido 9:\nValor: R\$\s10,00\n\nApós o pagamento/);
  expect(paymentMessage({ ...payment, client: "Maria Silva" }, "{saudacao} Falta {valor}.\n{pix}")).toMatch(/^Olá, Maria! Falta R\$\s10,00\.$/);
});

test("a mensagem do orçamento é a resposta /orcamento editada", async () => {
  expect(await quoteMessage()).toBe("Meu texto");
});

test("a tela mostra os textos atuais e as respostas prontas", async () => {
  render(<SystemTextsView texts={SYSTEM_TEXT_DEFAULTS} />);
  expect(screen.getByLabelText<HTMLInputElement>("Prazo de instalação — calhas").value).toBe("A combinar");
  expect(screen.getByLabelText<HTMLInputElement>("Validade do orçamento (dias)").value).toBe("10");
  expect(await screen.findByDisplayValue("Meu texto")).toBeTruthy();
});

const form = (entries: [string, string][]) => { const data = new FormData(); for (const [k, v] of entries) data.append(k, v); return data; };

test("salvar: texto igual ao original não vira registro; formas marcadas vão juntas", async () => {
  await expect(saveSystemTexts(form([["grupo", "orcamentos"], ["prazo_calhas", "A combinar"], ["prazo_esquadrias", " 40 dias "], ["validade_dias", "15"], ["formas_pagamento", "pix"], ["formas_pagamento", "dinheiro"]]))).rejects.toThrow("salvo=orcamentos");
  expect(rpc).toHaveBeenCalledWith("save_system_texts", { p_values: { prazo_calhas: "", prazo_esquadrias: "40 dias", validade_dias: "15", observacoes_calhas: "", observacoes_esquadrias: "", formas_pagamento: "pix,dinheiro" } });
});

test("voltar ao texto original apaga as mudanças do assunto", async () => {
  await expect(saveSystemTexts(form([["grupo", "pix"], ["msg_pix", "outro"], ["restaurar", "1"]]))).rejects.toThrow("salvo=pix");
  expect(rpc).toHaveBeenCalledWith("save_system_texts", { p_values: { msg_pix: "" } });
});
