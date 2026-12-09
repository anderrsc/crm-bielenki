// Fase de uma ordem de produção: o quadro de /producao e o painel usam a mesma regra.

export const STEPS_CALHAS = [
  "Medição",
  "Corte",
  "Dobra",
  "Pintura",
  "Agendamento",
  "Instalação",
  "Pós-venda",
];

export const STEPS_CALHAS_RETIRADA = [
  "Medição",
  "Corte",
  "Dobra",
  "Pintura",
  "Aviso de retirada",
  "Retirada",
  "Pós-venda",
];

export const STEPS_ESQUADRIAS = [
  "Medição",
  "Projeto",
  "Corte",
  "Usinagem",
  "Montagem",
  "Solda",
  "Acabamento",
  "Pintura",
  "Controle de Qualidade",
];

/** Pedido de retirada na empresa não tem agendamento nem instalação: as etapas 5 e 6 viram aviso e retirada. */
export function stepList(flowType: string, pickup = false) {
  return flowType === "esquadrias" ? STEPS_ESQUADRIAS : pickup ? STEPS_CALHAS_RETIRADA : STEPS_CALHAS;
}

type PhaseOrder = { op_stage?: string | null; operational_status?: string | null; installation_status?: string | null };
/** trail: só nas obras com trilha de etapas; diz se a etapa "Instalado" já foi resolvida. */
export function phaseOf(o: { flow_type: string; current_step: number; status: string; order?: PhaseOrder | null; trail?: { installed: boolean } | null }) {
  const finished = o.current_step > stepList(o.flow_type).length || o.status === "finalizado";
  // Obra com trilha e pedido ainda aberto: a fábrica terminou, mas falta instalar e fazer o pós-venda.
  if (finished && o.trail && !["finalizado", "cancelado"].includes(o.order?.operational_status ?? "")) {
    if (o.trail.installed || o.order?.installation_status === "concluida") return "posvenda";
    return ["agendada", "em_andamento"].includes(o.order?.installation_status ?? "") ? "instalar" : "agendar";
  }
  if (finished) return "concluido";
  // Pedido novo ainda sem liberacao para corte: a producao espera. Em esquadrias nada trava:
  // se a producao ja andou, ela aparece onde esta (e o painel conta igual ao quadro).
  if (o.order?.op_stage && o.order.op_stage !== "liberado_corte" && !(o.flow_type === "esquadrias" && o.current_step > 1)) return "medidas";
  if (o.current_step === 1 && o.status === "aguardando_material") return "novo";
  if (o.flow_type === "esquadrias") return "fabricacao";
  return o.current_step <= 4 ? "fabricacao" : o.current_step === 5 ? "agendar" : o.current_step === 6 ? "instalar" : "posvenda";
}
