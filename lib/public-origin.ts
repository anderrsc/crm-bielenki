import type { NextRequest } from "next/server";

// Endereço público da requisição. Atrás do Caddy (VPS) o Next monta request.url/nextUrl com o
// endereço interno do servidor (https://0.0.0.0:3000), então origem e redirecionamentos usam
// os cabeçalhos que o proxy envia.
export function publicOrigin(request: NextRequest): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return request.nextUrl.origin;
  const proto = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "")).split(",")[0].trim();
  return `${proto}://${host.split(",")[0].trim()}`;
}

/** Formulário enviado por esta mesma página (proteção contra envio de outro site). */
export function sameOrigin(request: NextRequest): boolean {
  return request.headers.get("origin") === publicOrigin(request);
}

/** 303 para um caminho do próprio site, sem montar endereço absoluto. */
export function seeOther(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path.startsWith("/") ? path : `/${path}` } });
}

/** Mesmo endereço público, a partir dos cabeçalhos (server actions não têm NextRequest). */
export function publicOriginFromHeaders(h: { get(name: string): string | null }): string {
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = (h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")).split(",")[0].trim();
  return `${proto}://${host.split(",")[0].trim()}`;
}
