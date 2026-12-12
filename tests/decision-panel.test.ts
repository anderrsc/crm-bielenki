import { describe, expect, it } from "vitest";
import { weekWindow } from "@/components/decision-panel";

describe("janela da semana do painel de decisões", () => {
  it("vai de hoje até 6 dias depois, em horário de Brasília", () => {
    expect(weekWindow(new Date("2026-12-12T15:00:00Z"))).toEqual({ from: "2026-12-12", to: "2026-12-18" });
  });
  it("não vira o dia cedo: 01:00 UTC ainda é o dia anterior em Brasília", () => {
    expect(weekWindow(new Date("2026-12-13T01:00:00Z")).from).toBe("2026-12-12");
  });
});
