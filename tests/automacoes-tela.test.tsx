import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { AutomationsHub } from "@/components/automations-hub";
import { WorkflowBuilder } from "@/components/workflow-builder";

// A tela não pode indicar como ativo algo que não envia.
const rows: Record<string, unknown[]> = {
  workflows: [{ id: "w1", name: "Follow-up de orçamento", description: null, status: "ativo", trigger_type: "orcamento_enviado", runs_count: 100, last_run_at: "2026-11-27T11:45:00Z", created_at: "2026-11-01T00:00:00Z", steps: [] }],
  workflow_executions: [
    { id: "e1", workflow_id: "w1", status: "pendente", trigger_type: "orcamento_enviado", started_at: "2026-11-27T11:45:00Z", trigger_data: {} },
    { id: "e2", workflow_id: "w1", status: "cancelado", trigger_type: "orcamento_enviado", started_at: "2026-11-26T11:45:00Z", trigger_data: {} },
  ],
  message_templates: [{ id: "t1", name: "Modelo", category: "geral", channel: "whatsapp", body: "Oi", usage_count: 0, active: true }],
};
const query = (table: string) => {
  const q: any = { select: () => q, is: () => q, order: () => q, limit: () => q, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(ok) };
  return q;
};
vi.mock("@/lib/supabase/server", () => ({ getRequestClient: async () => ({ from: query }) }));
vi.mock("@/app/(crm)/actions", () => ({ deleteWorkflow: vi.fn(), saveWorkflow: vi.fn() }));

const render = async (tab: string) => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://teste.invalid");
  return renderToStaticMarkup(await AutomationsHub({ tab }));
};

test("fluxo marcado como ativo no banco aparece como não envia, sem ativar nem taxa de sucesso", async () => {
  const html = await render("fluxos");
  expect(html).toContain("Os fluxos não enviam nada");
  expect(html).toContain("Não envia");
  expect(html).toContain("100 registros sem envio");
  expect(html).not.toMatch(/>Ativo<|Fluxos ativos|sucesso|title="Ativar"|title="Pausar"/);
});

test("execuções aparecem como não enviadas", async () => {
  const html = await render("execucoes");
  expect(html).toContain("Não enviada");
  expect(html).toContain("Cancelada, não enviada");
});

test("modelos de mensagem não aparecem como ativos", async () => {
  const html = await render("mensagens");
  expect(html).toContain("Disponível");
  expect(html).not.toMatch(/>Ativo</);
});

test("o construtor só salva rascunho", () => {
  const html = renderToStaticMarkup(<WorkflowBuilder templates={[]} />);
  expect(html).toContain("Os fluxos não enviam nada");
  expect(html).toContain("Salvar rascunho");
  expect(html).not.toMatch(/ativar/i);
});
