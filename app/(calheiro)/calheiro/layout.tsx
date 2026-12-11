import Link from "next/link";
import type { Metadata } from "next";
import { requireCalheiro, signedUrls } from "@/lib/calheiro/server";
import { CalheiroLogout } from "@/components/calheiro/logout";

export const metadata: Metadata = { title: "Portal do calheiro — Marquinhos Calhas" };

export default async function CalheiroLayout({ children }: { children: React.ReactNode }) {
  const { calheiro } = await requireCalheiro();
  const urls = await signedUrls([calheiro.logo_path]);
  const logo = calheiro.logo_path ? urls[calheiro.logo_path] : null;
  return <div className="calheiro-portal min-h-screen bg-[var(--bg,#f6f5f2)]">
    <header className="no-print border-b border-black/5 bg-white">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link href="/calheiro" className="flex items-center gap-3">
          {logo ? <img src={logo} alt="" className="h-10 w-auto max-w-[120px] object-contain" /> : <img src="/brand/mark.svg" alt="" width={36} height={36} />}
          <span className="leading-tight"><b className="block">{calheiro.business_name || calheiro.name}</b><span className="text-xs text-black/50">Portal do calheiro · Marquinhos Calhas</span></span>
        </Link>
        <nav className="flex items-center gap-2 text-sm">
          <Link href="/calheiro" className="button-ghost">Orçamentos</Link>
          <Link href="/calheiro/perfil" className="button-ghost">Meus dados</Link>
          <CalheiroLogout />
        </nav>
      </div>
    </header>
    <main className="mx-auto max-w-4xl px-4 py-5">{children}</main>
  </div>;
}
