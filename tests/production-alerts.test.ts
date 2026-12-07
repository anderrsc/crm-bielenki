import { expect, test, vi } from "vitest";
vi.mock("@/lib/whatsapp/channels", () => ({ channelCredentials: vi.fn(), defaultChannel: vi.fn() }));
vi.mock("@/lib/whatsapp/send", () => ({ sendOutcomeUnknown: (e: Error) => /timeout|network/i.test(e.message), sendWhatsAppText: vi.fn() }));
import { productionAlertFailure } from "@/lib/production-alerts";

test("timeout ou resposta 5xx não é reenviada automaticamente", () => {
  expect(productionAlertFailure(new Error("timeout"),1).state).toBe("unknown");
  expect(productionAlertFailure(new Error("Evolution API HTTP 502"),1).state).toBe("unknown");
});
test("recusa confirmada tem nova tentativa com intervalo", () => {
  const r=productionAlertFailure(new Error("Evolution API HTTP 429"),2);
  expect(r.state).toBe("pending");
  expect(Date.parse(r.available_at!)).toBeGreaterThan(Date.now());
});
test("limite de tentativas impede loop infinito", () => {
  expect(productionAlertFailure(new Error("WhatsApp não configurado"),4).state).toBe("failed");
});
