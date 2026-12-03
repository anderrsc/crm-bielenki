"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { nextOrigin, parseOrigin, type Origin } from "@/lib/origin";

const KEY = "crm:origem";
// O navegador pode recusar o armazenamento (modo restrito): aí o "Voltar" fica como sempre foi.
const read = () => { try { return parseOrigin(window.sessionStorage.getItem(KEY)); } catch { return null; } };

/** Fica na moldura do sistema e anota a última lista ou quadro visitado nesta aba. */
export function OriginTracker() {
  const pathname = usePathname(), search = useSearchParams().toString();
  useEffect(() => {
    const origin = nextOrigin(pathname, search, read());
    try {
      if (origin) window.sessionStorage.setItem(KEY, JSON.stringify(origin));
      else window.sessionStorage.removeItem(KEY);
    } catch { /* sem armazenamento */ }
  }, [pathname, search]);
  return null;
}

/** "Voltar" que respeita de onde a pessoa veio; sem origem, vai para o destino de sempre. */
export function OriginBack({ href, label, className = "inline-flex items-center gap-2 text-sm font-semibold text-ink/55" }: { href: string; label: string; className?: string }) {
  const [origin, setOrigin] = useState<Origin | null>(null);
  useEffect(() => setOrigin(read()), []);
  return <Link href={origin?.href ?? href} className={className}><ArrowLeft className="h-4 w-4" /> {origin?.label ?? label}</Link>;
}
