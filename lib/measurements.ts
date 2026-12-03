// Medições: etapas do quadro e textos compartilhados entre a lista e a ficha.
export type MeasureStage = "a_agendar" | "agendada" | "em_medicao" | "feita" | "encerrada";

export type MeasureRow = {
  id: string; measurement_number: string | null; client_id: string | null; client_name: string;
  phone: string | null; neighborhood: string | null; city: string | null; address: string | null;
  scheduled_at: string | null; completed_at: string | null; status: string;
  service_kind: "calhas" | "esquadrias" | null; service_type: string | null; notes: string | null;
  responsible_id: string | null; responsible_name: string | null; scheduled_by_name: string | null; scheduled_set_at: string | null;
  created_at: string; order_id: string | null; order_number: string | null; quote_id: string | null;
  check_id: string | null; check_status: string | null; event_id: string | null; event_title: string | null;
  stage: MeasureStage;
};

export const STAGES: { id: Exclude<MeasureStage, "encerrada">; label: string; hint: string }[] = [
  { id: "a_agendar", label: "A agendar", hint: "Sem data marcada" },
  { id: "agendada", label: "Agendadas", hint: "Com dia e horário" },
  { id: "em_medicao", label: "Em medição", hint: "Medidor no local" },
  { id: "feita", label: "Medida feita", hint: "Falta orçamento ou resultado" },
];

export const KIND_LABEL = { calhas: "Calhas", esquadrias: "Esquadrias" } as const;
export const SERVICE_TYPES = ["Medir para orçamento", "Conferência de medidas", "Calha nova", "Troca de calha", "Rufos e pingadeiras", "Condutores", "Janelas e portas", "Box", "Sacada ou fachada", "Manutenção"];

const TZ = "America/Sao_Paulo";
export const measureWhen = (iso: string | null) => iso
  ? new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
  : "Sem data";
export const measureDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
export const measureTime = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
/** Data passou e a visita continua só "agendada". */
export const isLate = (row: Pick<MeasureRow, "stage" | "scheduled_at">, now = Date.now()) =>
  row.stage === "agendada" && !!row.scheduled_at && measureDate(row.scheduled_at) < measureDate(new Date(now).toISOString());
export const stageLabel = (stage: MeasureStage) => STAGES.find((s) => s.id === stage)?.label ?? "Encerrada";
