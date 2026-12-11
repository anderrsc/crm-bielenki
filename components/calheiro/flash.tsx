export function Flash({ erro, ok }: { erro?: string; ok?: string }) {
  return <>
    {erro && <p role="alert" className="no-print rounded-xl bg-red-50 p-4 text-sm text-red-700">{erro.slice(0, 300)}</p>}
    {ok && <p role="status" className="no-print rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{ok.slice(0, 200)}</p>}
  </>;
}
export const STATUS_LABEL: Record<string, string> = {
  rascunho: "Orçamento", fechado: "Pedido enviado", em_producao: "Em produção", pronto: "Pronto para retirar", retirado: "Retirado", cancelado: "Cancelado",
};
