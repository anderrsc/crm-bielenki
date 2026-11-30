"use client";

import { useEffect } from "react";
import { isStaleBuildError, reloadOnceForNewBuild } from "@/components/stale-build-reload";

// Erro no layout principal (login, impressão ou fora do CRM): página simples em português.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { if (isStaleBuildError(error) && reloadOnceForNewBuild()) return; console.error(error); }, [error]);
  return (
    <html lang="pt-BR">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#f7f5f0", color: "#1f2a24", margin: 0 }}>
        <main role="alert" style={{ maxWidth: 520, margin: "15vh auto", padding: 24 }}>
          <h1 style={{ fontSize: 22, margin: 0 }}>Não foi possível carregar o CRM.</h1>
          <p style={{ marginTop: 8 }}>Tente novamente. Se o problema continuar, avise o suporte{error.digest ? ` informando o código ${error.digest}` : ""}.</p>
          <button type="button" onClick={reset} style={{ marginTop: 16, padding: "10px 16px", borderRadius: 12, border: 0, background: "#1f5135", color: "#fff", fontWeight: 600 }}>Tentar novamente</button>
        </main>
      </body>
    </html>
  );
}
