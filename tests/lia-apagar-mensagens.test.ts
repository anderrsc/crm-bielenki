import { afterEach, describe, expect, it, vi } from "vitest";
import { autoDeleteMinutes, scheduleAutoDelete } from "@/lib/lia-comandos/auto-delete";
import type { WhatsAppCredentials } from "@/lib/whatsapp/send";

const evo: WhatsAppCredentials = { provider: "evolution", phoneNumberId: "", metaToken: "", evolutionUrl: "https://evo.example.com", evolutionKey: "k", evolutionInstance: "crm" };

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("apagar respostas da Lia", () => {
  it("padrão de 5 minutos; 0 desliga", () => {
    expect(autoDeleteMinutes(undefined)).toBe(5);
    expect(autoDeleteMinutes("")).toBe(5);
    expect(autoDeleteMinutes("10")).toBe(10);
    expect(autoDeleteMinutes("0")).toBe(0);
    expect(autoDeleteMinutes("abc")).toBe(5);
  });

  it("apaga para todos depois do prazo, só a mensagem enviada", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    scheduleAutoDelete(evo, "5547999756637", "ABC123", 5);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/chat/deleteMessageForEveryone/crm");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body)).toMatchObject({ id: "ABC123", fromMe: true });
  });

  it("não agenda sem id, desligado ou na Meta", () => {
    expect(scheduleAutoDelete(evo, "5547999756637", null, 5)).toBeNull();
    expect(scheduleAutoDelete(evo, "5547999756637", "X", 0)).toBeNull();
    expect(scheduleAutoDelete({ ...evo, provider: "meta" }, "5547999756637", "X", 5)).toBeNull();
  });
});
