import { afterEach, expect, test, vi } from "vitest";
import { sendWhatsAppText } from "@/lib/whatsapp/send";
import { brMobileAlternative } from "@/lib/whatsapp/phone";

const creds = { provider: "evolution", evolutionUrl: "https://evo.example.com", evolutionKey: "k", evolutionInstance: "crm" } as never;
afterEach(() => vi.unstubAllGlobals());

test("número com e sem o 9", () => {
  expect(brMobileAlternative("554796755563")).toBe("5547996755563");
  expect(brMobileAlternative("5547996755563")).toBe("554796755563");
  expect(brMobileAlternative("554733701234")).toBeNull();
});

test("WhatsApp diz que o número não existe: tenta com o 9 e envia", async () => {
  const sent: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
    const n = JSON.parse(String(init.body)).number; sent.push(n);
    return n === "5547996755563" ? new Response(JSON.stringify({ key: { id: "WA9" } }), { status: 201 })
      : new Response(JSON.stringify({ response: { message: [{ exists: false, number: n }] } }), { status: 400 });
  }));
  expect(await sendWhatsAppText(creds, "554796755563", "oi")).toBe("WA9");
  expect(sent).toEqual(["554796755563", "5547996755563"]);
});

test("não existe nem com nem sem o 9: mensagem clara; outro erro 400 não tenta de novo", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ response: { message: [{ exists: false }] } }), { status: 400 })));
  await expect(sendWhatsAppText(creds, "554796755563", "oi")).rejects.toThrow(/com e sem o 9/);
  const f = vi.fn(async () => new Response("Bad Request", { status: 400 }));
  vi.stubGlobal("fetch", f);
  await expect(sendWhatsAppText(creds, "554796755563", "oi")).rejects.toThrow(/HTTP 400/);
  expect(f).toHaveBeenCalledTimes(1);
});
