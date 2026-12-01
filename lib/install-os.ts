/** OS de instalação e manutenção: tipos e textos da página do QR e das telas do escritório. */
import { conductorText, paintText, type ChecklistLine, type FactoryState } from "@/lib/factory-os";

export const FAIL_REASONS = ["Chuva", "Falta de peça", "Cliente ausente", "Ajuste de medida", "Outro"] as const;
export const PRIORITIES: Record<string, string> = { baixa: "Baixa", normal: "Normal", alta: "Alta", urgente: "Urgente" };
export const INSTALL_EVENTS: Record<string, string> = {
  conferido: "Conferência da equipe", agendar: "Agendado", saindo: "Equipe a caminho", concluido: "Instalação concluída", nao_concluido: "Não concluído", retirado: "Retirado na empresa",
};

export type InstallPhase = {
  phase: number; ready: boolean; checked: boolean; checked_by: string | null; scheduled_for: string | null; scheduled_by: string | null;
  started: boolean; started_by: string | null; eta: string | null; done: boolean; done_by: string | null;
  failed: boolean; failed_by: string | null; fail_reason: string | null; fail_note: string | null;
  checked_at?: string | null; started_at?: string | null; done_at?: string | null; failed_at?: string | null;
};
export type InstallState = {
  type: "pedido" | "servico"; order_id: string | null; service_id: string | null; number: string; priority: string; kind: string | null; description: string | null;
  client: { name: string; phone: string | null; address: string; location_url: string | null };
  factory: (Pick<FactoryState, "order" | "items" | "sheet" | "has_beiral" | "has_platibanda"> & { needs_paint: boolean }) | null;
  phases: InstallPhase[];
  media: { id: string; path: string; name: string; type: string; url?: string }[];
  issues: { id: string; kind: string; description: string | null; worker: string; resolved: boolean; created_at: string }[];
  workers: string[];
};

export const when = (v: string | null | undefined) => (v ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v)) : "");

/** Conferência da equipe antes de sair da empresa. */
export function installChecklist(state: InstallState, phase: number): ChecklistLine[] {
  const tools: ChecklistLine = { key: "ferramentas", label: "Peguei tudo o que é preciso para fazer o serviço", value: "Ferramentas, escada, vedante e equipamentos de segurança" };
  const f = state.factory;
  if (!f) return [{ key: "materiais", label: "Peguei os materiais", value: state.description ?? "Conforme o serviço" }, tools];
  const items = f.items.filter(i => i.phase === phase);
  const { sheet } = f;
  const spec = (n: number) => [...new Set(items.map(i => (i.description?.includes("|") ? i.description.split("|")[n]?.trim() : "")).filter(Boolean))].join(", ");
  const beiral = items.some(i => /beiral/i.test(i.product));
  return [
    { key: "pecas", label: "Estão todas as peças", value: `${items.length} ${items.length === 1 ? "item" : "itens"} do pedido` },
    { key: "dobradas", label: "Tudo cortado e dobrado", value: "Sem peça faltando ou amassada" },
    { key: "conferencia", label: "Cabeceiras, cor, espessura e suporte conferidos", value: [
      sheet.headcaps && `Cabeceiras: ${sheet.headcaps}`, `Cor: ${[spec(3), f.needs_paint ? paintText(sheet, true) : ""].filter(Boolean).join(" · ") || "conforme as peças"}`,
      spec(1) && `Espessura: ${spec(1)}`, beiral && `Suporte: ${sheet.support_type ?? "não informado"}`,
    ].filter(Boolean).join(" · ") },
    { key: "materiais", label: "Canos, joelhos, suportes e parafusos", value: [sheet.conductors.map(conductorText).join("; "), sheet.screws && `Parafusos: ${sheet.screws}`, sheet.chimney && `Chaminé: ${sheet.chimney}`, sheet.special_notes].filter(Boolean).join(" · ") || "Conforme o pedido" },
    tools,
  ];
}

/** Botões de endereço e contato. O celular abre o aplicativo instalado. */
export function contactLinks(client: InstallState["client"]) {
  let phone = (client.phone ?? "").replace(/\D/g, "");
  if (phone.length === 10 || phone.length === 11) phone = `55${phone}`;
  const address = encodeURIComponent(client.address);
  const maps = client.location_url && /^https?:\/\//i.test(client.location_url) ? client.location_url : null;
  return {
    maps: maps ?? (address ? `https://www.google.com/maps/search/?api=1&query=${address}` : null),
    waze: address ? `https://waze.com/ul?q=${address}&navigate=yes` : null,
    whatsapp: phone.length >= 12 ? `https://wa.me/${phone}` : null,
    call: phone.length >= 12 ? `tel:+${phone}` : null,
    sms: phone.length >= 12 ? `sms:+${phone}` : null,
  };
}
