// As respostas da Lia a comandos financeiros (saldo, extrato, resumos) trazem valores:
// somem do WhatsApp alguns minutos depois, para ninguém ver depois no celular ou no computador.
import { deleteWhatsAppMessage, type WhatsAppCredentials } from "@/lib/whatsapp/send";

const DEFAULT_MINUTES = 5;

/** Minutos até apagar. LIA_APAGAR_MINUTOS=0 desliga. */
export function autoDeleteMinutes(raw: string | undefined = process.env.LIA_APAGAR_MINUTOS): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_MINUTES;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 60) : DEFAULT_MINUTES;
}

/**
 * Agenda a exclusão no próprio processo (o servidor da VPS fica ligado). Se o servidor reiniciar
 * antes do prazo, essa mensagem não é apagada. Devolve o temporizador (ou null se desligado).
 */
export function scheduleAutoDelete(c: WhatsAppCredentials, to: string, externalId: string | null, minutes = autoDeleteMinutes()) {
  if (!externalId || minutes <= 0 || c.provider !== "evolution") return null;
  const timer = setTimeout(() => {
    deleteWhatsAppMessage(c, to, externalId).catch((error) => console.error("Lia comandos: não apagou a mensagem:", error instanceof Error ? error.message : error));
  }, minutes * 60_000);
  timer.unref?.();
  return timer;
}
