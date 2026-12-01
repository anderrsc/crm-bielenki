import { beforeEach, expect, test, vi } from "vitest";

// Despesa exige categoria: formulário de conta e comando da Lia pelo WhatsApp.
const state = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("@/lib/receipts/process", () => ({ scheduleReceipt: async () => {} }));
vi.mock("@/lib/own-profile", () => ({ selectOwnProfile: async () => ({ data: { company_id: "company" } }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => ({ insert: async (row: Record<string, unknown>) => { state.inserted.push(row); return { error: null }; } }) }) }));
import { createFinancialEntry } from "@/app/(crm)/financial-actions";
import { handleLiaCommand, type CommandContext } from "@/lib/lia-comandos/handler";

beforeEach(() => { state.inserted = []; });

const form = (type: string, category = "") => {
  const data = new FormData();
  for (const [k, v] of Object.entries({ id: "00000000-0000-4000-8000-000000000001", entry_type: type, description: "Aluguel", total_amount: "100", due_date: "2026-12-10", party_id: "", notes: "", category_id: category })) data.set(k, v);
  return data;
};

test("conta a pagar sem categoria é recusada; a receber segue (categoria automática)", async () => {
  await expect(createFinancialEntry(form("pagar"))).rejects.toThrow(/erro=Escolha\+a\+categoria/);
  expect(state.inserted).toHaveLength(0);
  await expect(createFinancialEntry(form("pagar", "00000000-0000-4000-8000-000000000002"))).rejects.toThrow(/criado=1/);
  await expect(createFinancialEntry(form("receber"))).rejects.toThrow(/criado=1/);
  expect(state.inserted.map((r) => r.category_id)).toEqual(["00000000-0000-4000-8000-000000000002", null]);
});

test("Lia pergunta a categoria da saída antes de mostrar o resumo", async () => {
  const logs: Record<string, any>[] = [];
  const replies: string[] = [];
  const tables: Record<string, unknown[]> = {
    receiving_accounts: [{ id: "conta", name: "Caixa" }],
    financial_categories: [{ id: "aluguel", name: "Aluguel", entry_type: "pagar" }, { id: "frete", name: "Frete", entry_type: "pagar" }, { id: "vendas", name: "Venda de calhas", entry_type: "receber" }],
  };
  const db: any = { from: (table: string) => {
    let patch: Record<string, unknown> | null = null;
    const q: any = {};
    for (const m of ["select", "eq", "lt", "order", "limit", "ilike", "in"]) q[m] = () => q;
    q.insert = async (row: Record<string, unknown>) => { logs.push({ id: "log", ...row }); return { error: null }; };
    q.update = (p: Record<string, unknown>) => { patch = p; return q; };
    q.maybeSingle = async () => ({ data: logs.find((l) => l.status === "pendente") ?? null });
    q.then = (resolve: (v: unknown) => unknown) => {
      // A expiração de pendências antigas não altera o pedido recém-criado.
      if (table === "lia_command_log" && patch && patch.status !== "expirado") Object.assign(logs[0] ?? {}, patch);
      return Promise.resolve({ data: patch ? logs : tables[table] ?? [] }).then(resolve);
    };
    return q;
  } };
  const ctx = (text: string): CommandContext => ({ db, companyId: "company", phone: "5547999999999", text, reply: async (t) => { replies.push(t); }, sendTo: async () => {}, ai: null });
  const sender = { profileId: "profile", label: "Dono" };
  await handleLiaCommand(ctx("/saida 30 caixa"), sender);
  expect(replies[0]).toContain("Qual a categoria da despesa?");
  expect(replies[0]).toContain("1. Aluguel\n2. Frete");
  expect(replies[0]).not.toContain("Venda de calhas");
  await handleLiaCommand(ctx("2"), sender);
  expect(replies[1]).toContain("Categoria: Frete");
  expect(logs[0].fields.categoria_id).toBe("frete");
});
