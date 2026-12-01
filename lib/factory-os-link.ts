/** Endereço que vai dentro do QR code. Sem o endereço público configurado não gera QR (evita imprimir link errado). */
export function factoryQrUrl(token: string): string | null {
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  return site ? `${site}/q/${token}` : null;
}

/** QR da instalação e das manutenções. */
export function installQrUrl(token: string): string | null {
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  return site ? `${site}/q/i/${token}` : null;
}
