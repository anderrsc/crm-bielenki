import Link from "next/link";
import { AlertTriangle } from "lucide-react";

/** Aviso de /automacoes enquanto não existir quem execute os fluxos. */
export function AutomationNotice() {
  return (
    <div role="status" className="mb-5 flex gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">Os fluxos não enviam nada</p>
        <p className="mt-1">
          O CRM ainda não executa os fluxos desta tela: nenhuma mensagem, e-mail ou aviso sai daqui. Fale com o cliente pelo{" "}
          <Link href="/atendimento" className="font-semibold underline">Atendimento</Link>. O acompanhamento automático de leads é
          outro recurso e é configurado na <Link href="/central-ia" className="font-semibold underline">Central de IA</Link>.
        </p>
      </div>
    </div>
  );
}
