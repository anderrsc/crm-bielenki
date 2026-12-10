import { afterEach, describe, expect, it, vi } from "vitest";
import { decideOutbound, evolutionRecordPhone, filterEvolutionRecords, filterInboundPayload, inboundAllowed, maskPhone, waTestEnv } from "@/lib/whatsapp/guard";
import { sendWhatsAppMedia, sendWhatsAppText, markWhatsAppRead, deleteWhatsAppMessage, type WhatsAppCredentials } from "@/lib/whatsapp/send";

const OWNER = "5511999999999";
const TEST = { WA_ENV: "test", WA_WHITELIST: OWNER, WA_BLOCK_MODE: "redirect", WA_REDIRECT_TO: OWNER };

describe("decideOutbound", () => {
  it("produção não muda nada (WA_ENV ausente ou production)", () => {
    expect(decideOutbound("(47) 98888-7777", {})).toEqual({ action: "send", to: "(47) 98888-7777" });
    expect(decideOutbound("5547988887777", { ...TEST, WA_ENV: "production" })).toEqual({ action: "send", to: "5547988887777" });
    expect(waTestEnv({ WA_ENV: " Production " })).toBe(false);
  });
  it("qualquer outro WA_ENV liga a trava (erro de digitação não abre o envio)", () => {
    for (const WA_ENV of ["test", "staging", "homolog", "prod"]) expect(waTestEnv({ WA_ENV })).toBe(true);
  });
  it("número da whitelist recebe direto, com ou sem o 9", () => {
    expect(decideOutbound("+55 (11) 99999-9999", TEST)).toEqual({ action: "send", to: OWNER });
    expect(decideOutbound("551199999999", TEST)).toEqual({ action: "send", to: "551199999999" });
  });
  it("fora da whitelist é redirecionado, nunca enviado ao original", () => {
    expect(decideOutbound("5547988887777", TEST)).toEqual({ action: "redirect", to: OWNER, original: "5547988887777" });
    expect(decideOutbound("123456789@lid", TEST)).toEqual({ action: "redirect", to: OWNER, original: "123456789@lid" });
  });
  it("sem modo definido, bloqueia", () => {
    expect(decideOutbound("5547988887777", { WA_ENV: "test", WA_WHITELIST: OWNER })).toMatchObject({ action: "block", reason: "not-in-whitelist" });
    expect(decideOutbound("5547988887777", { WA_ENV: "test" })).toMatchObject({ action: "block" });
  });
  it("redirecionamento sem destino na whitelist vira bloqueio", () => {
    expect(decideOutbound("5547988887777", { ...TEST, WA_REDIRECT_TO: "" })).toMatchObject({ action: "block", reason: "redirect-target-not-in-whitelist" });
    expect(decideOutbound("5547988887777", { ...TEST, WA_REDIRECT_TO: "5547911112222" })).toMatchObject({ action: "block" });
  });
  it("modo mock não envia nem para a whitelist", () => {
    expect(decideOutbound(OWNER, { ...TEST, WA_BLOCK_MODE: "mock" })).toEqual({ action: "mock", original: OWNER });
  });
  it("o log não guarda o telefone inteiro", () => expect(maskPhone("5547988887777")).toBe("***7777"));
});

describe("entrada em ambiente de teste", () => {
  it("produção aceita tudo", () => expect(inboundAllowed("5547988887777", {})).toBe(true));
  it("só whitelist e números fictícios (DDD 00)", () => {
    expect(inboundAllowed(OWNER, TEST)).toBe(true);
    expect(inboundAllowed("5500900000001", TEST)).toBe(true);
    expect(inboundAllowed("5547988887777", TEST)).toBe(false);
    expect(inboundAllowed("123@lid", TEST)).toBe(false);
    expect(inboundAllowed("120363000000000000@g.us", TEST)).toBe(false);
    expect(inboundAllowed(null, TEST)).toBe(false);
  });
  it("lê o telefone do registro da Evolution, inclusive @lid com número alternativo", () => {
    expect(evolutionRecordPhone({ key: { remoteJid: "5500900000001@s.whatsapp.net" } })).toBe("5500900000001");
    expect(evolutionRecordPhone({ key: { remoteJid: "99@lid", senderPn: "5500900000002@s.whatsapp.net" } })).toBe("5500900000002");
    expect(evolutionRecordPhone({ key: { remoteJid: "99@lid" } })).toBeNull();
    expect(evolutionRecordPhone({ remoteJid: "5547988887777@s.whatsapp.net" })).toBe("5547988887777");
  });
  it("descarta mensagem real e mantém a fictícia", () => {
    const real = { event: "messages.upsert", instance: "x", data: { key: { remoteJid: "5547988887777@s.whatsapp.net", fromMe: false, id: "A" } } };
    const fake = { event: "messages.upsert", instance: "x", data: { key: { remoteJid: "5500900000001@s.whatsapp.net", fromMe: false, id: "B" } } };
    expect(filterInboundPayload(real, TEST)).toBeNull();
    expect(filterInboundPayload(fake, TEST)).toBe(fake);
    expect(filterInboundPayload(real, {})).toBe(real);
  });
  it("mensagem que o dono envia do celular para um contato real também fica fora", () => {
    const own = { event: "MESSAGES_UPSERT", data: { key: { remoteJid: "5547988887777@s.whatsapp.net", fromMe: true, id: "C" } } };
    expect(filterInboundPayload(own, TEST)).toBeNull();
  });
  it("lotes de sincronização e contatos são filtrados registro a registro", () => {
    const batch = { event: "messages.upsert", data: [
      { key: { remoteJid: "5547988887777@s.whatsapp.net", id: "1" } },
      { key: { remoteJid: "5500900000001@s.whatsapp.net", id: "2" } },
    ] };
    expect(filterInboundPayload(batch, TEST)?.data).toHaveLength(1);
    expect(filterInboundPayload({ event: "contacts.upsert", data: [{ remoteJid: "5547988887777@s.whatsapp.net", pushName: "Fulano" }] }, TEST)).toBeNull();
    expect(filterEvolutionRecords(batch.data, {})).toHaveLength(2);
  });
  it("ligação de número real fica fora; de número fictício passa", () => {
    expect(filterInboundPayload({ event: "call", data: { id: "X", from: "5547988887777@s.whatsapp.net", status: "offer" } }, TEST)).toBeNull();
    expect(filterInboundPayload({ event: "call", data: { id: "X", from: "5500900000001@s.whatsapp.net", status: "offer" } }, TEST)).not.toBeNull();
  });
  it("conexão, QR e recibos passam", () => {
    for (const event of ["connection.update", "qrcode.updated", "messages.update", "CONNECTION_UPDATE"]) {
      const p = { event, data: { state: "open" } };
      expect(filterInboundPayload(p, TEST)).toBe(p);
    }
  });
  it("Meta: filtra pelo remetente e deixa status passar", () => {
    const msg = (from: string) => ({ entry: [{ changes: [{ value: { messages: [{ from, type: "text" }] } }] }] });
    expect(filterInboundPayload(msg("5547988887777"), TEST)).toBeNull();
    expect(filterInboundPayload(msg(OWNER), TEST)).not.toBeNull();
    const status = { entry: [{ changes: [{ value: { statuses: [{ id: "x" }] } }] }] };
    expect(filterInboundPayload(status, TEST)).toBe(status);
  });
});

describe("envio real passa pela trava", () => {
  const evo: WhatsAppCredentials = { provider: "evolution", phoneNumberId: "", metaToken: "", evolutionUrl: "https://evolution.example.com", evolutionKey: "k", evolutionInstance: "crm-bielenki-test" };
  const meta: WhatsAppCredentials = { provider: "meta", phoneNumberId: "123", metaToken: "t", evolutionUrl: "", evolutionKey: "", evolutionInstance: "" };
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const setEnv = (env: Record<string, string>) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); };
  const sentBodies = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)));
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("Evolution: texto para cliente é redirecionado, com aviso e sem citação", async () => {
    setEnv(TEST); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => ok({ key: { id: "EVO1" } })); vi.stubGlobal("fetch", fetchMock);
    expect(await sendWhatsAppText(evo, "5547988887777", "Olá", { quoted: { id: "Q", fromMe: false, text: "oi" } })).toBe("EVO1");
    const [body] = sentBodies(fetchMock);
    expect(body.number).toBe(OWNER);
    expect(body.text).toBe("[TESTE] Destino original: ***7777\nOlá");
    expect(body.quoted).toBeUndefined();
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain("5547988887777");
  });
  it("Meta: mesmo comportamento da Evolution", async () => {
    setEnv(TEST); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => ok({ messages: [{ id: "META1" }] })); vi.stubGlobal("fetch", fetchMock);
    expect(await sendWhatsAppText(meta, "5547988887777", "Olá")).toBe("META1");
    const [body] = sentBodies(fetchMock);
    expect(body.to).toBe(OWNER);
    expect(body.text.body).toContain("[TESTE]");
  });
  it("modo block: recusa e registra, sem chamar o provedor", async () => {
    setEnv({ WA_ENV: "test", WA_WHITELIST: OWNER, WA_BLOCK_MODE: "block" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    await expect(sendWhatsAppText(evo, "5547988887777", "Olá")).rejects.toThrow(/bloqueado no ambiente de teste/);
    await expect(sendWhatsAppMedia(evo, "5547988887777", { bytes: Buffer.from("x"), mime: "application/pdf", name: "a.pdf", caption: "c", kind: "document" })).rejects.toThrow(/bloqueado/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn.mock.calls.join("\n")).toMatch(/\[wa-guard\] text action=block original=\*\*\*7777 reason=not-in-whitelist/);
    expect(warn.mock.calls.join("\n")).not.toContain("5547988887777");
  });
  it("modo mock: devolve id simulado sem chamar o provedor", async () => {
    setEnv({ ...TEST, WA_BLOCK_MODE: "mock" }); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect(await sendWhatsAppText(evo, OWNER, "Olá")).toMatch(/^mock-/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("mídia redirecionada leva o aviso na legenda", async () => {
    setEnv(TEST); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => ok({ key: { id: "EVO2" } })); vi.stubGlobal("fetch", fetchMock);
    await sendWhatsAppMedia(evo, "5547988887777", { bytes: Buffer.from("x"), mime: "application/pdf", name: "recibo.pdf", caption: "Recibo", kind: "document" });
    const [body] = sentBodies(fetchMock);
    expect(body.number).toBe(OWNER);
    expect(body.caption).toBe("[TESTE] Destino original: ***7777\nRecibo");
  });
  it("recibo de leitura e apagar não tocam conversa real", async () => {
    setEnv(TEST);
    const fetchMock = vi.fn(async () => ok({})); vi.stubGlobal("fetch", fetchMock);
    await markWhatsAppRead(evo, "5547988887777", ["A"]);
    expect(await deleteWhatsAppMessage(evo, "5547988887777", "A")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    await markWhatsAppRead(evo, OWNER, ["A"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("produção: destino e texto saem como vieram", async () => {
    const fetchMock = vi.fn(async () => ok({ key: { id: "EVO3" } })); vi.stubGlobal("fetch", fetchMock);
    await sendWhatsAppText(evo, "5547988887777", "Olá");
    const [body] = sentBodies(fetchMock);
    expect(body).toMatchObject({ number: "5547988887777", text: "Olá" });
  });
});

describe("fixtures do mock de entrada (deploy/staging)", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { evolutionMessageText } = await import("@/lib/whatsapp/message-text");
  const dir = "deploy/staging/tests/fixtures/whatsapp";
  const load = (name: string, phone = "5500910000001") => JSON.parse(readFileSync(`${dir}/${name}.json`, "utf8")
    .replaceAll("__PHONE__", phone).replaceAll("__INSTANCE__", "crm-bielenki-test").replaceAll('"__TS__"', "1765375200").replaceAll("__MSG_ID__", "MOCK1").replaceAll("__NAME__", "Contato Mock"));
  it("os 8 arquivos existem e são JSON válido mesmo antes da substituição", () => {
    const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    expect(files).toEqual(["audio.json", "call.json", "connection-update.json", "document.json", "image.json", "qrcode-updated.json", "text.json", "video.json"]);
    for (const f of files) expect(() => JSON.parse(readFileSync(`${dir}/${f}`, "utf8"))).not.toThrow();
  });
  it.each([["text", null, /orçamento/], ["audio", "audio", /áudio/], ["image", "image", /foto/], ["video", "video", /vídeo/], ["document", "document", /projeto\.pdf/]] as const)(
    "%s: o leitor do CRM entende o conteúdo", (name, media, text) => {
      const p = load(name);
      expect(p.event).toBe("messages.upsert");
      expect(typeof p.data.messageTimestamp).toBe("number");
      const parsed = evolutionMessageText(p.data.message);
      expect(parsed.media).toBe(media);
      expect(parsed.text).toMatch(text);
      expect(filterInboundPayload(p, TEST)).toBe(p);
    });
  it("o mesmo payload com número real é descartado em teste", () => {
    for (const name of ["text", "audio", "image", "video", "document", "call"]) expect(filterInboundPayload(load(name, "5547988887777"), TEST)).toBeNull();
  });
  it("conexão e QR passam pela trava", () => {
    for (const name of ["connection-update", "qrcode-updated"]) { const p = load(name); expect(filterInboundPayload(p, TEST)).toBe(p); }
  });
});
