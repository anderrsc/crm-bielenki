import { existsSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";

const wa = vi.hoisted(() => ({ media: [] as any[], text: [] as string[][], failMedia: null as string | null }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => {
  const q: any = { data: table === "os_alert_phones" ? [{ phone: "5547999990000" }] : [], error: null };
  q.select = () => q; q.eq = () => q; q.maybeSingle = async () => ({ data: null });
  return q;
} }) }));
vi.mock("@/lib/whatsapp/channels", () => ({ defaultChannel: async () => null, channelCredentials: () => ({}) }));
vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppMedia: async (_c: unknown, to: string, media: any) => { if (wa.failMedia) throw new Error(wa.failMedia); wa.media.push([to, media]); return "id"; },
  sendWhatsAppText: async (_c: unknown, to: string, body: string) => { wa.text.push([to, body]); return "id"; },
  sendOutcomeUnknown: (error: Error) => /timeout/.test(error.message),
}));

import { sendOsAlert } from "@/lib/factory-os-server";

beforeEach(() => {
  Object.assign(wa, { media: [], text: [], failMedia: null });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "k"); vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://crm.test");
});

test("aviso sai como imagem com o texto e o link na legenda", async () => {
  await sendOsAlert("c", ["Instalação concluída", "", "Cliente: Ana"], "/x", "concluido");
  expect(wa.text).toEqual([]);
  expect(wa.media[0][1]).toMatchObject({ kind: "image", mime: "image/png", caption: "Instalação concluída\nCliente: Ana\nhttps://crm.test/x" });
  expect(wa.media[0][1].bytes.length).toBeGreaterThan(1000);
});

test("imagem recusada vai em texto; sem confirmacao nao duplica", async () => {
  wa.failMedia = "Evolution API HTTP 400";
  await sendOsAlert("c", ["Oi"], "/x", "problema");
  expect(wa.text).toEqual([["5547999990000", "Oi\nhttps://crm.test/x"]]);
  wa.failMedia = "timeout"; wa.text = [];
  await sendOsAlert("c", ["Oi"], "/x", "problema");
  expect(wa.text).toEqual([]);
});

test("todas as imagens usadas existem", () => {
  for (const name of ["concluido", "nao-concluido", "problema", "sem-resposta"]) expect(existsSync(`public/avisos/${name}.png`)).toBe(true);
  expect(existsSync("public/previa-link.png")).toBe(true);
});
