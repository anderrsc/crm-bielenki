// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("next/link", () => ({ default: ({ children, ...p }: any) => <a {...p}>{children}</a> }));
import { MeasurementBoard } from "@/components/measurement-board";
import type { MeasureRow } from "@/lib/measurements";

afterEach(cleanup);
const row = (id: string, over: Partial<MeasureRow>): MeasureRow => ({
  id, measurement_number: `MED-${id}`, client_id: null, client_name: `Cliente ${id}`, phone: null, neighborhood: "Rau", city: null, address: null,
  scheduled_at: null, completed_at: null, status: "agendado", service_kind: "calhas", service_type: null, notes: null, responsible_id: null,
  responsible_name: null, scheduled_by_name: null, scheduled_set_at: null, created_at: "2026-12-01T10:00:00Z", order_id: null, order_number: null,
  quote_id: null, check_id: null, check_status: null, event_id: null, event_title: null, stage: "a_agendar", ...over,
});
const rows = [
  row("1", {}),
  row("2", { stage: "agendada", scheduled_at: "2030-01-10T12:00:00Z", service_kind: "esquadrias", neighborhood: "Centro", scheduled_by_name: "Maria Souza" }),
];

test("cada visita fica na sua coluna, com tipo, bairro e quem agendou", () => {
  render(<MeasurementBoard rows={rows} />);
  const scheduled = within(screen.getByRole("region", { name: "Agendadas" }));
  expect(scheduled.getByText("Cliente 2")).toBeTruthy();
  expect(scheduled.getByText("Esquadrias")).toBeTruthy();
  expect(scheduled.getByText(/agendou: Maria/)).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "A agendar" })).getByText("Cliente 1")).toBeTruthy();
});

test("filtros por tipo e bairro, e visão em lista", () => {
  render(<MeasurementBoard rows={rows} />);
  fireEvent.change(screen.getByLabelText("Calhas ou esquadrias"), { target: { value: "esquadrias" } });
  expect(screen.queryByText("Cliente 1")).toBeNull();
  fireEvent.change(screen.getByLabelText("Calhas ou esquadrias"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Bairro"), { target: { value: "Rau" } });
  fireEvent.click(screen.getByRole("button", { name: "Lista" }));
  expect(screen.getByText("Cliente 1")).toBeTruthy();
  expect(screen.queryByText("Cliente 2")).toBeNull();
});
