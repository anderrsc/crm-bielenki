begin;
-- QA-013: registro de acesso aos links públicos de OS/QR (quem abriu o link e quando; a conclusão já fica no histórico da fábrica/instalação).
create table if not exists public.os_qr_access (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.os_qr_links(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  accessed_at timestamptz not null default now()
);
create index if not exists os_qr_access_link_idx on public.os_qr_access(link_id, accessed_at desc);
alter table public.os_qr_access enable row level security;
revoke all on public.os_qr_access from public, anon, authenticated;

-- Só o servidor chama (service_role). Uma linha por link a cada 10 minutos, para a tabela não crescer a cada atualização da tela.
create or replace function public.os_qr_log_access(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare l public.os_qr_links;
begin
  select * into l from public.os_qr_links where token = p_token and revoked_at is null;
  if l.id is null then return; end if;
  if exists (select 1 from public.os_qr_access a where a.link_id = l.id and a.accessed_at > now() - interval '10 minutes') then return; end if;
  insert into public.os_qr_access(link_id, company_id) values (l.id, l.company_id);
end $$;
revoke all on function public.os_qr_log_access(text) from public, anon, authenticated;
grant execute on function public.os_qr_log_access(text) to service_role;
commit;
