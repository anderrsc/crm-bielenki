// Trilha das 13 etapas das obras de Esquadrias, Fachadas e Portões: o pedido, o quadro de obras,
// a Agenda e a Produção leem a situação por aqui.

export type StageStatus = "pendente" | "em_andamento" | "bloqueado" | "concluido";
export type WorkStage = {
  stage_key: string; title: string; sort_order: number; status: StageStatus; skipped: boolean;
  state_source?: string | null; completed_at?: string | null; completed_by_name?: string | null;
  waiting_reason?: string | null; waiting_note?: string | null; waiting_until?: string | null;
};
export type StageChange = { stage: string; action: "concluir" | "pular" | "reabrir" | "andamento" | "aguardar"; reason?: string; note?: string; until?: string };

export const WAITING_LABEL: Record<string, string> = { alvenaria: "alvenaria / obra civil", cliente: "o cliente", fornecedor: "o fornecedor", outro: "outra pendência" };

/** De onde vem a marca automática de cada etapa. */
export const AUTO_SOURCE: Record<string, string> = {
  entrada: "pelo Financeiro", medidas: "pela conferência de medidas", compra: "por compra lançada", conferencia_material: "por material recebido",
  vidros: "por compra de vidro", producao: "pela Produção", pronto_instalar: "pela Produção", instalado: "pela instalação",
};

export const SITUATIONS = [
  { key: "pronta_medir", title: "Pronta para medir" },
  { key: "aguardando_alvenaria", title: "Aguardando alvenaria" },
  { key: "aguardando_material", title: "Medida, aguardando material" },
  { key: "aguardando_vidro", title: "Aguardando vidro" },
  { key: "pronta_produzir", title: "Pronta para produzir" },
  { key: "em_producao", title: "Em produção" },
  { key: "pronta_instalar", title: "Pronta para instalar" },
  { key: "instalacao_agendada", title: "Instalação agendada" },
  { key: "instalada", title: "Instalada" },
  { key: "pos_venda", title: "Pós-venda" },
] as const;
export type SituationKey = (typeof SITUATIONS)[number]["key"];

export const isDone = (stages: WorkStage[], key: string) => stages.some((s) => s.stage_key === key && s.status === "concluido");
const find = (stages: WorkStage[], key: string) => stages.find((s) => s.stage_key === key);

export function situationOf(stages: WorkStage[], context: { installationScheduled?: boolean } = {}): SituationKey {
  const installed = isDone(stages, "instalado");
  if (!installed && stages.some((s) => s.status === "bloqueado" && s.waiting_reason === "alvenaria")) return "aguardando_alvenaria";
  if (isDone(stages, "conferencia_final")) return "pos_venda";
  if (installed) return "instalada";
  if (isDone(stages, "producao") || isDone(stages, "pronto_instalar")) return context.installationScheduled ? "instalacao_agendada" : "pronta_instalar";
  if (find(stages, "producao")?.status === "em_andamento") return "em_producao";
  if (!isDone(stages, "medidas")) return "pronta_medir";
  if (!isDone(stages, "conferencia_material")) return "aguardando_material";
  return find(stages, "vidros")?.skipped ? "pronta_produzir" : "aguardando_vidro";
}

/** Etapas anteriores ainda abertas: ao marcar uma lá na frente, a tela pergunta o que fazer com elas. */
export function openBefore(stages: WorkStage[], key: string) {
  const target = find(stages, key);
  return target ? stages.filter((s) => s.sort_order < target.sort_order && s.status !== "concluido") : [];
}

export function progressOf(stages: WorkStage[]) {
  const sorted = [...stages].sort((a, b) => a.sort_order - b.sort_order);
  return { done: sorted.filter((s) => s.status === "concluido").length, total: sorted.length, next: sorted.find((s) => s.status !== "concluido") ?? null };
}

/** Avisos no lugar das travas: nada é impedido, mas o que foge da ordem fica à vista. */
export function trailWarnings(stages: WorkStage[], facts: { paid?: number | null; missingMaterial?: boolean } = {}) {
  const started = (key: string) => { const s = find(stages, key); return !!s && s.status !== "pendente" && !s.skipped; };
  const resolved = (key: string) => isDone(stages, key);
  const entry = find(stages, "entrada");
  return [
    entry?.status === "concluido" && !entry.skipped && entry.state_source === "manual" && facts.paid === 0 && "Entrada marcada como feita sem nenhum recebimento no Financeiro.",
    (started("compra") || started("vidros")) && !resolved("entrada") && "Há compra lançada sem a entrada concluída.",
    (started("compra") || started("vidros") || started("producao")) && !resolved("medidas") && "Compra ou produção em andamento sem a conferência das medidas concluída.",
    started("producao") && !resolved("producao") && facts.missingMaterial && "Há material obrigatório da produção ainda não recebido.",
    resolved("instalado") && !resolved("producao") && "Marcada como instalada sem a produção concluída.",
  ].filter(Boolean) as string[];
}

/** "1942, 1931" → números limpos, sem repetir. */
export function parseNumbers(text: string) {
  return [...new Set(text.split(/[,;\s]+/).map((n) => n.trim()).filter(Boolean))];
}

const LOG_ACTION: Record<string, string> = { concluir: "feita", pular: "não se aplica", reabrir: "reaberta", andamento: "em andamento", aguardar: "aguardando" };
export function describeChanges(changes: unknown) {
  if (!Array.isArray(changes)) return null;
  return (changes as Record<string, string | null>[]).map((c) => [
    `${c.etapa}: ${LOG_ACTION[String(c.acao)] ?? c.acao}`,
    c.motivo ? ` ${WAITING_LABEL[c.motivo] ?? c.motivo}` : "",
    c.ate ? ` até ${c.ate.split("-").reverse().join("/")}` : "",
    c.observacao ? ` (${c.observacao})` : "",
  ].join("")).join(" · ") || null;
}
