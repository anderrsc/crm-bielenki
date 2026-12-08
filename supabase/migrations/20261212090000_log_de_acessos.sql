-- CRM-002: registro de tentativas de login (quem, quando, de onde, deu certo ou não).
-- Só o servidor grava (chave de serviço); só administrador lê.
create table if not exists public.login_attempts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ip text,
  success boolean not null,
  motivo text,
  created_at timestamptz not null default now()
);
create index if not exists login_attempts_email_idx on public.login_attempts (email, created_at desc);
create index if not exists login_attempts_created_idx on public.login_attempts (created_at desc);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;
grant select on public.login_attempts to authenticated;
drop policy if exists login_attempts_admin_read on public.login_attempts;
create policy login_attempts_admin_read on public.login_attempts for select to authenticated
  using (exists (select 1 from public.user_roles r where r.profile_id = (select auth.uid()) and r.role = 'administrador'));
