// Freio contra tentativa de senha em massa no login. Em memória (um servidor só, na VPS): conta
// só as tentativas ERRADAS, por e-mail e por IP do cliente, numa janela de 15 minutos.
const JANELA_MS = 15 * 60 * 1000;
export const MAX_POR_EMAIL = 5;
export const MAX_POR_IP = 30;
const falhas = new Map<string, number[]>();

function recentes(key: string, now: number) {
  const lista = (falhas.get(key) ?? []).filter((t) => t > now - JANELA_MS);
  falhas.set(key, lista);
  return lista;
}

export function loginBlocked(email: string, ip: string, now = Date.now()): boolean {
  return recentes(`e:${email}`, now).length >= MAX_POR_EMAIL || (!!ip && recentes(`i:${ip}`, now).length >= MAX_POR_IP);
}

export function loginFailed(email: string, ip: string, now = Date.now()) {
  recentes(`e:${email}`, now).push(now);
  if (ip) recentes(`i:${ip}`, now).push(now);
  if (falhas.size > 10000) for (const [k, v] of falhas) if (!v.some((t) => t > now - JANELA_MS)) falhas.delete(k);
}

export function loginSucceeded(email: string) { falhas.delete(`e:${email}`); }
export function resetLoginGuard() { falhas.clear(); }
