-- Obras / endereços extras do cliente (construtores com mais de uma obra). O endereço do cadastro continua
-- sendo o principal; aqui ficam os outros, cada um com o nome da obra (ou do cliente final). Pode ser rodada
-- mais de uma vez. Não altera nenhum registro existente.
begin;

create table if not exists public.client_sites(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  address text check (address is null or length(address) <= 200),
  neighborhood text check (neighborhood is null or length(neighborhood) <= 120),
  city text check (city is null or length(city) <= 120),
  state char(2),
  postal_code text check (postal_code is null or postal_code ~ '^[0-9]{8}$'),
  location_url text check (location_url is null or length(location_url) <= 500),
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists client_sites_client_idx on public.client_sites(client_id, name);

alter table public.client_sites enable row level security;
revoke all on public.client_sites from public, anon, authenticated;
grant select, insert, update, delete on public.client_sites to authenticated;
grant all on public.client_sites to service_role;

drop policy if exists client_sites_company on public.client_sites;
create policy client_sites_company on public.client_sites for all to authenticated
  using (company_id = (select public.current_company_id()))
  with check (company_id = (select public.current_company_id())
    and exists (select 1 from public.clients c where c.id = client_id and c.company_id = client_sites.company_id));

commit;
