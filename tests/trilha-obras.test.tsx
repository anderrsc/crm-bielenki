// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { WorkTrail } from "@/components/work-trail";
import { WorksList } from "@/components/works-board";
import { phaseOf } from "@/lib/production-phase";
import { parseNumbers, situationOf, trailWarnings, type WorkStage } from "@/lib/work-trail";
import type { WorkSummary } from "@/lib/work-trail-server";

vi.mock("@/app/(crm)/work-trail-actions", () => ({ setWorkStages: vi.fn(), saveWvetroNumbers: vi.fn() }));
afterEach(cleanup);

const KEYS = ["relacao_final", "contrato", "entrada", "materiais", "medidas", "compra", "conferencia_material", "vidros", "producao", "pronto_instalar", "instalado", "conferencia_final", "pos_venda"];
const trail = (set: Record<string, Partial<WorkStage>> = {}): WorkStage[] =>
  KEYS.map((key, i) => ({ stage_key: key, title: key, sort_order: i + 1, status: "pendente", skipped: false, ...set[key] }));
const done = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, { status: "concluido" as const }]));

test("a situação da obra segue o que está resolvido", () => {
  expect(situationOf(trail())).toBe("pronta_medir");
  expect(situationOf(trail({ medidas: { status: "bloqueado", waiting_reason: "alvenaria" } }))).toBe("aguardando_alvenaria");
  expect(situationOf(trail(done("medidas")))).toBe("aguardando_material");
  expect(situationOf(trail(done("medidas", "conferencia_material")))).toBe("aguardando_vidro");
  expect(situationOf(trail({ ...done("medidas", "conferencia_material"), vidros: { status: "concluido", skipped: true } }))).toBe("pronta_produzir");
  expect(situationOf(trail({ producao: { status: "em_andamento" } }))).toBe("em_producao");
  expect(situationOf(trail(done("producao")))).toBe("pronta_instalar");
  expect(situationOf(trail(done("producao")), { installationScheduled: true })).toBe("instalacao_agendada");
  expect(situationOf(trail(done("producao", "instalado")))).toBe("instalada");
  expect(situationOf(trail(done("instalado", "conferencia_final")))).toBe("pos_venda");
});

test("a produção terminada de uma obra aberta segue para instalar e pós-venda", () => {
  const base = { flow_type: "esquadrias", current_step: 10, status: "finalizado" };
  expect(phaseOf(base)).toBe("concluido");
  const open = { operational_status: "novo", installation_status: "nao_agendada" };
  expect(phaseOf({ ...base, order: open, trail: { installed: false } })).toBe("agendar");
  expect(phaseOf({ ...base, order: { ...open, installation_status: "agendada" }, trail: { installed: false } })).toBe("instalar");
  expect(phaseOf({ ...base, order: open, trail: { installed: true } })).toBe("posvenda");
  expect(phaseOf({ ...base, order: { operational_status: "finalizado" }, trail: { installed: true } })).toBe("concluido");
  // Sem liberação para corte: esquadria já iniciada aparece onde a produção está; calhas continuam esperando.
  const waiting = { flow_type: "esquadrias", current_step: 3, status: "em_producao", order: { op_stage: "aguardando_decisao" } };
  expect(phaseOf(waiting)).toBe("fabricacao");
  expect(phaseOf({ ...waiting, current_step: 1 })).toBe("medidas");
  expect(phaseOf({ ...waiting, flow_type: "calhas" })).toBe("medidas");
});

test("avisos no lugar das travas e números anteriores", () => {
  expect(trailWarnings(trail())).toEqual([]);
  expect(trailWarnings(trail({ compra: { status: "em_andamento" } }))).toHaveLength(2);
  expect(trailWarnings(trail({ entrada: { status: "concluido", state_source: "manual" } }), { paid: 0 })[0]).toMatch(/nenhum recebimento/);
  expect(parseNumbers("1931, 1906;1931  ")).toEqual(["1931", "1906"]);
});

const sent = (container: HTMLElement) => [...container.querySelectorAll<HTMLInputElement>('input[name="changes"]')].map((i) => JSON.parse(i.value));

test("concluir uma etapa lá na frente pergunta o que fazer com as anteriores", () => {
  render(<WorkTrail orderId="o" back="/pedidos/o" stages={trail(done("relacao_final"))} canUpdate />);
  const row = screen.getByText("4. materiais").closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: "Concluir" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getAllByRole("combobox")).toHaveLength(2);
  expect(sent(dialog)).toEqual([[{ stage: "materiais", action: "concluir" }]]);
  fireEvent.change(within(dialog).getByLabelText("O que fazer com contrato"), { target: { value: "pular" } });
  expect(sent(dialog)).toEqual([[{ stage: "contrato", action: "pular" }, { stage: "materiais", action: "concluir" }]]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Todas já foram feitas" }));
  expect(sent(dialog)[0]).toHaveLength(3);
});

test("dá para selecionar várias etapas; sem permissão só consulta", () => {
  const view = render(<WorkTrail orderId="o" back="/pedidos/o" stages={trail()} canUpdate />);
  fireEvent.click(screen.getByLabelText("Selecionar contrato"));
  fireEvent.click(screen.getByLabelText("Selecionar vidros"));
  const bar = screen.getByRole("toolbar");
  expect(sent(bar)[1]).toEqual([{ stage: "contrato", action: "pular" }, { stage: "vidros", action: "pular" }]);
  view.unmount();
  render(<WorkTrail orderId="o" back="/pedidos/o" stages={trail()} canUpdate={false} />);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
});

test("o quadro acha a obra pelo número antigo e filtra pela situação", () => {
  const work = (id: string, extra: Partial<WorkSummary>): WorkSummary => ({ id, orderNumber: `PED-${id}`, saleId: null, client: `Cliente ${id}`, place: "", type: "Esquadrias", wvetroNumber: null, wvetroPrevious: [], situation: "pronta_medir", stages: trail(), ...extra });
  const works = [work("1", { wvetroNumber: "1942", wvetroPrevious: ["1906"] }), work("2", { situation: "em_producao" })];
  const view = render(<WorksList works={works} search="1906" situation="" />);
  expect(screen.getByText("Cliente 1")).toBeTruthy();
  expect(screen.queryByText("Cliente 2")).toBeNull();
  view.unmount();
  render(<WorksList works={works} search="" situation="em_producao" />);
  expect(screen.queryByText("Cliente 1")).toBeNull();
  expect(screen.getByText("Cliente 2")).toBeTruthy();
});
