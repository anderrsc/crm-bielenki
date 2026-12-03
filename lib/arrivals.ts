// "Materiais a chegar": o que vem, de onde e quando, para a produção. Sem valores.
import { addDaysISO, shortDate } from "@/lib/utils";

export type ArrivalItem = { id: string; code: string | null; description: string; category: string | null; unit: string; quantity: number; received: number; pending: number };
export type ArrivalWork = { order_number: string | null; client: string | null; wvetro: string | null };
export type Arrival = {
  id: string; number: string; pending: boolean; expected_at: string | null; ordered_at: string | null;
  supplier: string | null; supplier_city: string | null; works: ArrivalWork[]; items: ArrivalItem[];
  last_arrival: { at: string; by: string | null; note: string | null } | null;
};

export const ARRIVAL_GROUPS = [
  { key: "atrasado", title: "Atrasados" }, { key: "hoje", title: "Chegam hoje" }, { key: "semana", title: "Próximos 7 dias" },
  { key: "depois", title: "Mais para a frente" }, { key: "sem_previsao", title: "Sem previsão de entrega" }, { key: "chegou", title: "Chegou nos últimos 7 dias" },
] as const;
export type ArrivalGroup = (typeof ARRIVAL_GROUPS)[number]["key"];

export function groupOf(a: Pick<Arrival, "pending" | "expected_at">, today: string): ArrivalGroup {
  if (!a.pending) return "chegou";
  if (!a.expected_at) return "sem_previsao";
  if (a.expected_at < today) return "atrasado";
  if (a.expected_at === today) return "hoje";
  return a.expected_at <= addDaysISO(today, 7) ? "semana" : "depois";
}

export function groupArrivals(list: Arrival[], today: string) {
  return ARRIVAL_GROUPS.map((g) => ({ ...g, arrivals: list.filter((a) => groupOf(a, today) === g.key) })).filter((g) => g.arrivals.length);
}

export function whenText(a: Pick<Arrival, "pending" | "expected_at" | "last_arrival">, today: string) {
  if (!a.pending) return a.last_arrival ? `Chegou em ${shortDate(a.last_arrival.at)}` : "Já chegou";
  if (!a.expected_at) return "Sem previsão de entrega";
  if (a.expected_at < today) return `Atrasado: previsto para ${shortDate(a.expected_at)}`;
  return a.expected_at === today ? "Chega hoje" : `Chega em ${shortDate(a.expected_at)}`;
}

export const fromText = (a: Pick<Arrival, "supplier" | "supplier_city">) => [a.supplier ?? "Fornecedor não informado", a.supplier_city].filter(Boolean).join(" · ");

export function worksText(works: ArrivalWork[]) {
  if (!works.length) return "Para o estoque";
  return works.map((w) => [w.client, w.wvetro ? `obra ${w.wvetro}` : null, w.order_number].filter(Boolean).join(" · ")).join(" | ");
}

export const quantityText = (value: number, unit: string) => `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(Number(value))} ${unit}`;

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function matchesArrival(a: Arrival, term: string) {
  const wanted = plain(term.trim());
  return !wanted || plain([a.number, a.supplier ?? "", worksText(a.works), ...a.items.map((i) => `${i.code ?? ""} ${i.description}`)].join(" ")).includes(wanted);
}
