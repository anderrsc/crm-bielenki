import { getRequestClient } from "@/lib/supabase/server";
import { saveOperationalAutomation } from "@/app/(crm)/operational-automations-actions";
import { SubmitButton } from "@/components/submit-button";

type Rule = { id: string; kind: string; enabled: boolean; days: number; last_run_at: string | null; last_created: number };

const TEXTS: Record<string, { title: string; what: string; daysLabel: string }> = {
  quote_no_reply: { title: "Orçamento sem resposta", what: "Cria uma tarefa para o vendedor retomar o orçamento enviado que não foi aprovado nem recusado.", daysLabel: "Dias sem resposta" },
  stock_below_min: { title: "Estoque abaixo do mínimo", what: "Cria uma tarefa de compra para o gerente quando o material (já descontado o que está a chegar) fica abaixo do mínimo.", daysLabel: "Não usa prazo" },
  installation_survey: { title: "Avaliação após a instalação", what: "Cria uma tarefa para pedir a avaliação ao cliente depois que a instalação é concluída.", daysLabel: "Dias após concluir" },
};
const ORDER = ["quote_no_reply", "stock_below_min", "installation_survey"];

export async function OperationalAutomations({ error }: { error?: string }) {
  const db = await getRequestClient();
  const { data } = await db.from("operational_automations").select("id,kind,enabled,days,last_run_at,last_created");
  const rules = ((data ?? []) as Rule[]).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }) : "ainda não rodou";
  return <section aria-label="Automações operacionais" data-testid="operational-automations" className="space-y-4">
    <p className="text-sm text-ink/65">Estas regras rodam a cada hora e criam <b>tarefas</b> (aparecem em "Meu trabalho" de quem recebe). Cada item gera no máximo uma tarefa, e dados de teste ficam de fora. Só administrador e gerente podem mudar.</p>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {rules.map(r => {
      const t = TEXTS[r.kind]; if (!t) return null;
      return <form key={r.id} action={saveOperationalAutomation} className="card grid gap-3 p-4 sm:grid-cols-[1fr_auto]">
        <input type="hidden" name="id" value={r.id} />
        <div>
          <h2 className="font-semibold">{t.title}</h2>
          <p className="mt-1 text-sm text-ink/65">{t.what}</p>
          <p className="mt-2 text-xs text-ink/55">Última rodada: {when(r.last_run_at)} · {r.last_created} tarefa(s) criada(s)</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" name="enabled" defaultChecked={r.enabled} /> Ligada</label>
          <label className="text-sm">{t.daysLabel}<input className="field mt-1 w-28" type="number" name="days" min={0} max={60} defaultValue={r.days} disabled={r.kind === "stock_below_min"} /></label>
          {r.kind === "stock_below_min" && <input type="hidden" name="days" value={r.days} />}
          <SubmitButton className="button" pendingText="Salvando…">Salvar</SubmitButton>
        </div>
      </form>;
    })}
    {!rules.length && <p className="card p-4 text-sm text-ink/65">Nenhuma regra encontrada para esta empresa.</p>}
  </section>;
}
