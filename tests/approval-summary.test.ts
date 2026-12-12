import { describe, expect, it } from "vitest";
import { approvalSummary, type ApprovalFields } from "@/lib/approval-summary";

const base: ApprovalFields = { total: 1000, method: "Pix", entryPercent: "", entryDue: "", parts: "", firstDue: "", production: "", installation: "" };

describe("resumo da aprovação", () => {
  it("sem entrada informada pede a entrada e o prazo", () => {
    const s = approvalSummary(base, false);
    expect(s.missing.map(m => m.id)).toEqual(expect.arrayContaining(["aprov-entry_percent", "aprov-production_deadline"]));
  });
  it("100% é à vista e não cobra parcela", () => {
    const s = approvalSummary({ ...base, entryPercent: "100", entryDue: "2026-12-20", production: "2026-12-30" }, true);
    expect(s.lines.join("|")).toContain("À vista");
    expect(s.missing).toEqual([]);
  });
  it("entrada 30% e saldo sem parcelas vira 1 parcela", () => {
    const s = approvalSummary({ ...base, entryPercent: "30", entryDue: "2026-12-20", firstDue: "2027-01-20", production: "2026-12-30" }, true);
    expect(s.lines.join("|")).toMatch(/Saldo .*700,00.* em 1x/);
  });
});
