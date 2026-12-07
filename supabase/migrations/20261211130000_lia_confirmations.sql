-- Propostas da LIA são privadas, vinculadas à sessão e consumidas uma única vez.
begin;
create table if not exists public.lia_action_confirmations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null,
  session_id uuid not null,
  params jsonb not null default '{}'::jsonb,
  state text not null default 'pending' check(state in ('pending','executing','succeeded','failed','unknown','cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz
);
-- Não vincular por CASCADE à sessão: apagar/recriar uma conversa não pode
-- liberar novamente uma confirmação consumida.
alter table public.lia_action_confirmations enable row level security;
revoke all on public.lia_action_confirmations from public, anon, authenticated;
grant select,insert,update,delete on public.lia_action_confirmations to service_role;
create index if not exists lia_confirmations_scope on public.lia_action_confirmations(company_id,user_id,session_id);
create index if not exists lia_confirmations_expiry on public.lia_action_confirmations(expires_at);
commit;
