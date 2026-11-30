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
