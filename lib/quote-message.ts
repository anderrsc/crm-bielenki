// Mensagem que acompanha o PDF do orçamento: é a resposta pronta /orcamento, como a equipe deixou.
import { listQuickReplies } from "@/app/(crm)/quick-replies-actions";
import { QUOTE_MESSAGE } from "@/lib/quick-replies";

export async function quoteMessage() {
  const saved = await listQuickReplies().catch(() => null);
  return (saved?.ok && saved.replies.find((r) => r.shortcut === "orcamento")?.body) || QUOTE_MESSAGE;
}
