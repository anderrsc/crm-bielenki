-- Orçamento salvo sozinho: cada alteração vira um rascunho do próprio usuário,
-- que sobrevive a queda de energia, aba fechada, troca de computador e publicação nova.
create table if not exists public.quote_drafts (
  id uuid not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id uuid not null default public.current_company_id() references public.companies(id) on delete cascade,
  kind text not null check (kind in ('calhas','esquadrias','triagem')),
  quote_id uuid references public.quotes(id) on delete cascade,
  title text,
  total numeric(14,2) not null default 0,
  data jsonb not null check (pg_column_size(data) < 400000),
  base_version text,
  saved_at timestamptz not null,
  updated_at timestamptz not null default now(),
  -- Preenchido quando o orçamento foi salvo de verdade: o rascunho deixa de aparecer.
  saved_quote_id uuid references public.quotes(id) on delete cascade,
  primary key (user_id, id)
);
create index if not exists quote_drafts_open on public.quote_drafts(user_id, saved_at desc) where saved_quote_id is null;

alter table public.quote_drafts enable row level security;
drop policy if exists quote_drafts_own on public.quote_drafts;
create policy quote_drafts_own on public.quote_drafts for all to authenticated
  using (user_id = (select auth.uid()) and company_id = (select public.current_company_id())
    and (select public.has_table_access('quotes','select')))
  with check (user_id = (select auth.uid()) and company_id = (select public.current_company_id())
    and (select public.has_table_access('quotes','select')));
revoke all on public.quote_drafts from public, anon;
grant select, insert, update, delete on public.quote_drafts to authenticated;

-- Grava a versão mais nova. Uma gravação atrasada nunca passa por cima de outra mais nova,
-- e o rascunho de um orçamento novo que já foi salvo não volta a existir.
create or replace function public.save_quote_draft(p jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid := (p->>'id')::uuid;
  v_quote uuid := nullif(p->>'quote_id','')::uuid;
  v_at timestamptz := (p->>'saved_at')::timestamptz;
  d public.quote_drafts;
begin
  if auth.uid() is null or public.current_company_id() is null then raise exception 'Sessão expirada'; end if;
  select * into d from public.quote_drafts where user_id = auth.uid() and id = v_id for update;
  if found and d.saved_quote_id is not null and (v_quote is null or v_at <= d.saved_at) then
    return jsonb_build_object('status', 'saved', 'quote_id', d.saved_quote_id);
  end if;
  if found and v_at < d.saved_at then return jsonb_build_object('status', 'old'); end if;
  insert into public.quote_drafts as t(id, kind, quote_id, title, total, data, base_version, saved_at)
  values (v_id, p->>'kind', v_quote, left(p->>'title', 200), coalesce((p->>'total')::numeric, 0), p->'data', p->>'base_version', v_at)
  on conflict (user_id, id) do update set kind = excluded.kind, quote_id = excluded.quote_id, title = excluded.title,
    total = excluded.total, data = excluded.data, base_version = excluded.base_version, saved_at = excluded.saved_at,
    saved_quote_id = null, updated_at = now();
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function public.save_quote_draft(jsonb) from public, anon;
grant execute on function public.save_quote_draft(jsonb) to authenticated;

-- Orçamento salvo de verdade: marca o rascunho como concluído (mesmo que ele nem tenha chegado ao servidor).
create or replace function public.finish_quote_draft(p_id uuid, p_kind text, p_quote_id uuid, p_saved_at timestamptz) returns void
language sql security invoker set search_path = '' as $$
  insert into public.quote_drafts(id, kind, quote_id, data, saved_at, saved_quote_id)
  values (p_id, p_kind, case when p_id = p_quote_id then p_quote_id end, '{}'::jsonb, p_saved_at, p_quote_id)
  on conflict (user_id, id) do update set data = '{}'::jsonb, saved_quote_id = excluded.saved_quote_id,
    saved_at = greatest(public.quote_drafts.saved_at, excluded.saved_at), updated_at = now();
$$;
revoke all on function public.finish_quote_draft(uuid, text, uuid, timestamptz) from public, anon;
grant execute on function public.finish_quote_draft(uuid, text, uuid, timestamptz) to authenticated;
