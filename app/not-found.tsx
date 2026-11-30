import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl p-8 text-center">
      <h1 className="text-2xl font-semibold">Página não encontrada</h1>
      <p className="mt-2 text-ink/60">O endereço pode estar errado ou o registro foi removido.</p>
      <Link href="/dashboard" className="mt-6 inline-block rounded-xl bg-brand-strong px-4 py-2 text-sm font-semibold text-white">Voltar ao início</Link>
    </main>
  );
}
