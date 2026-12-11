// Configurações › Textos padrão: os textos que o sistema preenche sozinho, num lugar só.
import Link from "next/link";
import { ArrowLeft, ChevronRight, Save } from "lucide-react";
import { saveSystemTexts } from "@/app/(crm)/system-text-actions";
import { ConfirmButton } from "@/components/confirm-button";
import { QuickRepliesEditor } from "@/components/quick-replies-editor";
import { SubmitButton } from "@/components/submit-button";
import { getRequestClient } from "@/lib/supabase/server";
import { PAYMENT_OPTIONS, SYSTEM_TEXT_DEFAULTS, SYSTEM_TEXT_GROUPS, loadSystemTexts, type SystemTexts, type TextField, type TextGroup } from "@/lib/system-texts";

/** Textos que já tinham tela própria: ficam nela, aqui só o atalho. */
const ELSEWHERE = [
  { href: "/contratos/modelo", title: "Modelo do contrato", text: "Cláusulas, quem assina e abertura." },
  { href: "/automacoes?aba=mensagens", title: "Mensagens das automações", text: "Modelos usados pelos fluxos automáticos." },
  { href: "/central-ia", title: "Lia (inteligência artificial)", text: "Como a Lia conversa, regras e retornos." },
  { href: "/financeiro/caixa", title: "Contas e chaves Pix", text: "Chave, titular e cidade de cada conta." },
  { href: "/configuracoes/identidade", title: "Logo e visual", text: "Logo e cores do impresso." },
  { href: "/configuracoes", title: "Dados da empresa", text: "Nome, CNPJ, endereço e telefones." },
  { href: "/configuracoes/origens-lead", title: "Origens de cliente", text: "Lista de onde os clientes chegam." },
  { href: "/configuracoes/tabela-calhas", title: "Produtos e preços", text: "Tabela de calhas, pintura e serviços." },
];

export async function SystemTextsPage({ saved, error, open }: { saved?: string; error?: string; open?: string }) {
  const texts = process.env.NEXT_PUBLIC_SUPABASE_URL ? await loadSystemTexts(await getRequestClient()) : SYSTEM_TEXT_DEFAULTS;
  return <SystemTextsView texts={texts} saved={saved} error={error} open={open} />;
}

export function SystemTextsView({ texts, saved, error, open }: { texts: SystemTexts; saved?: string; error?: string; open?: string }) {
  const current = saved ?? open ?? "orcamentos";
  return <div className="mx-auto max-w-3xl">
    <Link href="/configuracoes" className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-ink/55"><ArrowLeft className="h-4 w-4" />Configurações</Link>
    <h1 className="text-3xl font-semibold">Textos padrão</h1>
    <p className="mt-1 mb-5 text-sm text-ink/55">O que o sistema preenche sozinho. Toque num assunto, mude e salve. Vale para o que for criado daqui para frente.</p>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    <div className="space-y-3">
      {SYSTEM_TEXT_GROUPS.map((group) => <Group key={group.id} group={group} texts={texts} open={current === group.id} saved={saved === group.id} />)}
      <details id="respostas" className="card">
        <summary className="cursor-pointer p-5 font-semibold">Respostas prontas do Atendimento</summary>
        <div className="border-t p-4 sm:p-5">
          <p className="mb-3 text-sm text-ink/55">As mesmas do botão ⚡ no Atendimento. A resposta <b>/orcamento</b> é a mensagem que acompanha o PDF do orçamento.</p>
          <QuickRepliesEditor />
        </div>
      </details>
    </div>
    <h2 className="mb-3 mt-8 font-semibold">Outros textos e cadastros</h2>
    <div className="grid gap-3 sm:grid-cols-2">
      {ELSEWHERE.map((item) => <Link key={item.href} href={item.href} className="card flex items-center justify-between gap-3 p-4">
        <span><span className="block text-sm font-semibold">{item.title}</span><span className="block text-xs text-ink/55">{item.text}</span></span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink/40" />
      </Link>)}
    </div>
  </div>;
}

function Group({ group, texts, open, saved }: { group: TextGroup; texts: SystemTexts; open: boolean; saved: boolean }) {
  return <details id={group.id} className="card" open={open}>
    <summary className="cursor-pointer p-5 font-semibold">{group.title}</summary>
    <form action={saveSystemTexts} className="space-y-4 border-t p-4 sm:p-5">
      <input type="hidden" name="grupo" value={group.id} />
      {saved && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">Salvo.</p>}
      <p className="text-sm text-ink/55">{group.help}</p>
      {/* A chave com o valor faz o campo se atualizar depois de salvar ou restaurar. */}
      {group.fields.map((field) => <Field key={`${field.key}:${texts[field.key]}`} field={field} value={texts[field.key]} />)}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {group.restorable && <ConfirmButton name="restaurar" value="1" className="button-ghost justify-center" title="Voltar ao texto original" message="Trocar os textos deste assunto pelos originais do sistema?">Voltar ao texto original</ConfirmButton>}
        <SubmitButton className="button justify-center"><Save className="h-4 w-4" />Salvar</SubmitButton>
      </div>
    </form>
  </details>;
}

function Field({ field, value }: { field: TextField; value: string }) {
  const id = `texto-${field.key}`;
  const help = field.help && <p className="mt-1 text-xs text-ink/55">{field.help}</p>;
  if (field.kind === "pagamentos") {
    // Uma forma só (CRM-007). Valor antigo com várias marcadas fica como "Nenhuma".
    const chosen = PAYMENT_OPTIONS.some((o) => o.value === value.trim()) ? value.trim() : "";
    return <fieldset><legend className="label">{field.label}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-xl border bg-surface px-3.5 py-2.5">
        {[{ value: "", label: "Nenhuma" }, ...PAYMENT_OPTIONS].map((o) => <label key={o.value || "nenhuma"} className="flex min-h-8 items-center gap-2 text-sm font-semibold"><input type="radio" name={field.key} value={o.value} defaultChecked={chosen === o.value} className="h-4 w-4 accent-forest" />{o.label}</label>)}
      </div>{help}
    </fieldset>;
  }
  return <div>
    <label className="label" htmlFor={id}>{field.label}</label>
    {field.kind === "texto"
      ? <textarea id={id} name={field.key} className="field" rows={Math.min(14, Math.max(4, Math.ceil(value.length / 45)))} maxLength={field.max} defaultValue={value} />
      : <input id={id} name={field.key} className="field" defaultValue={value} {...(field.kind === "numero" ? { type: "number", min: 1, max: 365, inputMode: "numeric" as const } : { maxLength: field.max })} />}
    {help}
    {field.tokens && <details className="mt-1 text-xs text-ink/55"><summary className="cursor-pointer font-semibold">Palavras que o sistema troca sozinho</summary>
      <ul className="mt-1 space-y-0.5">{field.tokens.map(([token, means]) => <li key={token}><code className="font-semibold text-ink/80">{token}</code> → {means}</li>)}</ul>
    </details>}
  </div>;
}
