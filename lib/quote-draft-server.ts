import type { createClient } from "@/lib/supabase/server";
import { getAuthUser, getRequestClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;
type Draft = { id: string; savedAt: string };
const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Dono do rascunho (separa os rascunhos de logins diferentes no mesmo computador). */
export async function draftOwner(): Promise<string> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return "";
  return (await getAuthUser(await getRequestClient()))?.id ?? "";
}

/** Rascunho que veio junto no envio do formulário. */
export function quoteDraftFrom(formData: FormData): Draft | null {
  const id = String(formData.get("draft_id") || "");
  if (!isId(id)) return null;
  const at = String(formData.get("draft_saved_at") || "");
  return { id, savedAt: Number.isNaN(Date.parse(at)) ? new Date().toISOString() : at };
}

/** Orçamento novo cujo rascunho já foi salvo (envio repetido): devolve o que já existe. */
export async function quoteFromDraft(db: Db, draft: Draft | null): Promise<string | null> {
  if (!draft) return null;
  const { data } = await db.from("quote_drafts").select("saved_quote_id").eq("id", draft.id).maybeSingle();
  return (data as { saved_quote_id: string | null } | null)?.saved_quote_id ?? null;
}

/** Marca o rascunho como concluído e devolve o trecho de URL que limpa a cópia no computador. */
export async function finishQuoteDraft(db: Db, draft: Draft | null, kind: "calhas" | "esquadrias", quoteId: string): Promise<string> {
  if (!draft) return "";
  const { error } = await db.rpc("finish_quote_draft", { p_id: draft.id, p_kind: kind, p_quote_id: quoteId, p_saved_at: draft.savedAt });
  if (error) console.error("Rascunho do orçamento:", error.message);
  return `&rascunho-salvo=${draft.id}`;
}
