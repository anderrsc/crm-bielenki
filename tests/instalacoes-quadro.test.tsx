// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
vi.mock("next/link", () => ({ default: ({ children, ...p }: any) => <a {...p}>{children}</a> }));
vi.mock("@/lib/supabase/server", () => ({ getRequestClient: vi.fn() }));
import { InstallationList, installationHref, type InstallationRow } from "@/components/installation-board";

afterEach(cleanup);
const row = (id: string, over: Partial<InstallationRow>): InstallationRow => ({
  id, origin: "agenda", order_id: null, order_number: null, client_name: `Cliente ${id}`, phone: null, address: null,
  scheduled_at: null, responsible_name: null, title: "Instalação", situation: "agendada", ...over,
});

test("separa atrasadas, hoje, proximas e sem data, escondendo as concluidas", () => {
  render(<InstallationList done={false} today="2026-12-03" rows={[
    row("1", { scheduled_at: "2026-12-02T11:00:00Z" }), row("2", { scheduled_at: "2026-12-03T12:00:00Z" }),
    row("3", { scheduled_at: "2026-12-09T12:00:00Z" }), row("4", { situation: "sem_data" }), row("5", { situation: "concluida" }),
  ]} />);
  for (const [group, client] of [["Atrasadas", "Cliente 1"], ["Hoje", "Cliente 2"], ["Próximas", "Cliente 3"], ["Sem data", "Cliente 4"]])
    expect(within(screen.getByRole("region", { name: group })).getByText(client)).toBeTruthy();
  expect(screen.queryByText("Cliente 5")).toBeNull();
});

test("cada cartao abre o lugar certo", () => {
  expect(installationHref(row("a", { origin: "instalacao" }))).toBe("/instalacoes/a");
  expect(installationHref(row("b", { order_id: "p1" }))).toBe("/pedidos/p1");
  expect(installationHref(row("c", {}))).toBe("/agenda?evento=c&origem=operational_events");
});
