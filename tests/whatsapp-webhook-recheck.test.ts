import { expect, test } from "vitest";
import { shouldCheckWebhook } from "@/lib/whatsapp/watchdog";

const now = Date.parse("2026-12-11T15:00:00Z"), started = now - 3 * 3600_000;
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

test("sem histórico confere", () => expect(shouldCheckWebhook(null, now, started)).toBe(true));
test("OK recente pula; OK antigo ou anterior à publicação confere", () => {
  expect(shouldCheckWebhook({ event_type: "webhook_ok", created_at: at(10) }, now, started)).toBe(false);
  expect(shouldCheckWebhook({ event_type: "webhook_ok", created_at: at(90) }, now, started)).toBe(true);
  expect(shouldCheckWebhook({ event_type: "webhook_ok", created_at: at(200) }, now, started)).toBe(true);
});
test("problema já registrado não se repete a cada minuto: só a cada 30 min", () => {
  expect(shouldCheckWebhook({ event_type: "webhook_invalid", created_at: at(1) }, now, started)).toBe(false);
  expect(shouldCheckWebhook({ event_type: "webhook_check_failed", created_at: at(29) }, now, started)).toBe(false);
  expect(shouldCheckWebhook({ event_type: "webhook_invalid", created_at: at(31) }, now, started)).toBe(true);
});
test("depois de uma publicação nova, confere mesmo com problema recente", () => {
  expect(shouldCheckWebhook({ event_type: "webhook_invalid", created_at: at(200) }, now, now - 60_000)).toBe(true);
  expect(shouldCheckWebhook({ event_type: "webhook_invalid", created_at: at(0.5) }, now, now - 60_000)).toBe(false);
});
