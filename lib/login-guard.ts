// Freio contra tentativa de senha em massa no login. Em memória (um servidor só, na VPS): conta
// só as tentativas ERRADAS, por e-mail e por IP do cliente, numa janela de 15 minutos.
// O bloqueio é progressivo: a 5ª falha trava por 1 minuto e cada falha a mais dobra a espera, até 15 minutos.
const JANELA_MS = 15 * 60 * 1000;
export const MAX_POR_EMAIL = 5;
export const MAX_POR_IP = 30;
const ESPERA_BASE_MS = 60 * 1000;
const falhas = new Map<string, number[]>();

function recentes(key: string, now: number) {
  const lista = (falhas.get(key) ?? []).filter((t) => t > now - JANELA_MS);
  falhas.set(key, lista);
  return lista;
}

function esperaRestante(lista: number[], limite: number, now: number): number {
  if (lista.length < limite) return 0;
  const espera = Math.min(JANELA_MS, ESPERA_BASE_MS * 2 ** (lista.length - limite));
  return Math.max(0, lista[lista.length - 1] + espera - now);
}

/** Milissegundos até poder tentar de novo (0 = liberado). */
export function loginRetryAfterMs(email: string, ip: string, now = Date.now()): number {
  const porEmail = esperaRestante(recentes(`e:${email}`, now), MAX_POR_EMAIL, now);
  const porIp = ip ? esperaRestante(recentes(`i:${ip}`, now), MAX_POR_IP, now) : 0;
  return Math.max(porEmail, porIp);
}

export function loginBlocked(email: string, ip: string, now = Date.now()): boolean {
  return loginRetryAfterMs(email, ip, now) > 0;
}

export function loginFailed(email: string, ip: string, now = Date.now()) {
  recentes(`e:${email}`, now).push(now);
  if (ip) recentes(`i:${ip}`, now).push(now);
  if (falhas.size > 10000) for (const [k, v] of falhas) if (!v.some((t) => t > now - JANELA_MS)) falhas.delete(k);
}

export function loginSucceeded(email: string) { falhas.delete(`e:${email}`); }
export function resetLoginGuard() { falhas.clear(); }
