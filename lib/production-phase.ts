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

export function stepList(flowType: string) {
  return flowType === "esquadrias" ? STEPS_ESQUADRIAS : STEPS_CALHAS;
}

export function phaseOf(o: { flow_type: string; current_step: number; status: string; order?: { op_stage?: string | null } | null }) {
  if (o.current_step > stepList(o.flow_type).length || o.status === "finalizado") return "concluido";
  // Pedido novo ainda sem liberacao para corte: a producao espera.
  if (o.order?.op_stage && o.order.op_stage !== "liberado_corte") return "medidas";
  if (o.current_step === 1 && o.status === "aguardando_material") return "novo";
  if (o.flow_type === "esquadrias") return "fabricacao";
  return o.current_step <= 4 ? "fabricacao" : o.current_step === 5 ? "agendar" : o.current_step === 6 ? "instalar" : "posvenda";
}
