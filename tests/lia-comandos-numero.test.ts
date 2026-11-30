import { expect, test, vi } from "vitest";
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
import { brCommandKey, commandSender } from "@/lib/lia-comandos/handler";

// Auditoria geral de 30/11/2026: número liberado para comandos financeiros só do Brasil.
test("número do WhatsApp só vale com código do Brasil (+47 da Noruega não passa pelo DDD 47)", () => {
  expect(brCommandKey("5547999751234", true)).toBe("4799751234");
  expect(brCommandKey("554799751234", true)).toBe("4799751234");
  expect(brCommandKey("4799751234", true)).toBeNull();
  expect(brCommandKey("(47) 99975-1234", false)).toBe("4799751234");
});

test("commandSender aceita o celular cadastrado com ou sem 9 e recusa número estrangeiro", async () => {
  const db = { from: () => ({ select: () => ({ eq: () => ({ eq: async () => ({ data: [{ phone: "(47) 99975-1234", label: "Anderson", profile_id: "p1" }] }) }) }) }) } as never;
  expect(await commandSender(db, "c1", "554799751234")).toEqual({ profileId: "p1", label: "Anderson" });
  expect(await commandSender(db, "c1", "4799751234")).toBeNull();
});

test("tipos de mensagem que sumiam agora aparecem com rótulo", async () => {
  const { evolutionMessageText } = await import("@/lib/whatsapp/message-text");
  expect(evolutionMessageText({ ptvMessage: { url: "x" } })).toEqual({ text: "[vídeo-recado]", media: "video" });
  expect(evolutionMessageText({ contactsArrayMessage: { contacts: [{ displayName: "Ana" }, { displayName: "Bia" }] } }).text).toBe("[contatos: Ana, Bia]");
  expect(evolutionMessageText({ pollCreationMessageV3: { name: "Qual cor?" } }).text).toBe("[enquete] Qual cor?");
  expect(evolutionMessageText({ liveLocationMessage: {} }).text).toBe("[localização ao vivo]");
  expect(evolutionMessageText({ novoTipoMessage: { a: 1 } }).text).toMatch(/não suportada/);
  expect(evolutionMessageText({ protocolMessage: { type: 0 } }).text).toBe("");
});

test("o mesmo celular com e sem o 9 cai na mesma conversa", async () => {
  const { brPhoneVariants } = await import("@/lib/whatsapp/inbox-store");
  expect(brPhoneVariants("5547991924675")).toEqual(["5547991924675", "554791924675"]);
  expect(brPhoneVariants("554791924675")).toEqual(["554791924675", "5547991924675"]);
  expect(brPhoneVariants("554733701234")).toEqual(["554733701234"]);
  expect(brPhoneVariants("123456789012345@lid")).toEqual(["123456789012345@lid"]);
});
