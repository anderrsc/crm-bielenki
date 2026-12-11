-- Portal do calheiro: calheiro autônomo que compra peças para retirar na empresa
-- ganha um login só para montar orçamentos. Ele NÃO tem perfil (profiles) na
-- empresa: current_company_id() fica nulo para ele, então nenhuma tabela do CRM
-- abre pela API. Ele só lê as próprias linhas daqui; tudo que grava passa pelo
-- servidor (preço calculado lá, nunca vindo do navegador).

alter table public.companies
  add column if not exists calheiro_discount_percent numeric(6,3) not null default 25 check (calheiro_discount_percent between 0 and 90),
  add column if not exists calheiro_pix_percent numeric(6,3) not null default 5 check (calheiro_pix_percent between 0 and 50);

create table if not exists public.calheiros (
  id uuid primary key references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  business_name text,
  phone text,
  email text,
  document text,
  logo_path text,
  -- Desconto próprio deste calheiro sobre a tabela. Nulo = o da empresa.
  discount_percent numeric(6,3) check (discount_percent is null or discount_percent between 0 and 90),
  status text not null default 'ativo' check (status in ('ativo','inativo')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calheiros_company_idx on public.calheiros(company_id);

create table if not exists public.calheiro_quotes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  calheiro_id uuid not null references public.calheiros(id) on delete cascade,
  number integer not null,
  title text,
  customer_name text,
  customer_phone text,
  customer_address text,
  -- Peças e acessórios com o preço da empresa (calculado no servidor).
  items jsonb not null default '[]'::jsonb,
  discount_percent numeric(6,3) not null default 0,
  pix_percent numeric(6,3) not null default 0,
  cost_total numeric(14,2) not null default 0,
  cost_total_pix numeric(14,2) not null default 0,
  -- Versão para o cliente do calheiro: nomes, valores, mão de obra, fotos, condições.
  customer jsonb not null default '{}'::jsonb,
  customer_total numeric(14,2) not null default 0,
  status text not null default 'rascunho' check (status in ('rascunho','fechado','em_producao','pronto','retirado','cancelado')),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (calheiro_id, number)
);
create index if not exists calheiro_quotes_company_status_idx on public.calheiro_quotes(company_id, status, closed_at desc);

alter table public.calheiros enable row level security;
alter table public.calheiro_quotes enable row level security;

drop policy if exists calheiros_self_read on public.calheiros;
create policy calheiros_self_read on public.calheiros for select to authenticated using (id = (select auth.uid()));
drop policy if exists calheiros_company_read on public.calheiros;
create policy calheiros_company_read on public.calheiros for select to authenticated
  using (company_id = (select public.current_company_id()) and ((select public.has_role(array['administrador','gerente']::public.app_role[])) or (select public.has_table_access('orders','select'))));

drop policy if exists calheiro_quotes_self_read on public.calheiro_quotes;
create policy calheiro_quotes_self_read on public.calheiro_quotes for select to authenticated using (calheiro_id = (select auth.uid()));
-- Pedidos fechados: a empresa (quem vê pedidos) acompanha e muda a etapa.
drop policy if exists calheiro_quotes_company_read on public.calheiro_quotes;
create policy calheiro_quotes_company_read on public.calheiro_quotes for select to authenticated
  using (company_id = (select public.current_company_id()) and status <> 'rascunho' and (select public.has_table_access('orders','select')));
drop policy if exists calheiro_quotes_company_stage on public.calheiro_quotes;
create policy calheiro_quotes_company_stage on public.calheiro_quotes for update to authenticated
  using (company_id = (select public.current_company_id()) and status <> 'rascunho' and (select public.has_table_access('orders','update')))
  with check (company_id = (select public.current_company_id()) and status <> 'rascunho');

-- A empresa só muda a etapa: valores e itens ficam como o calheiro fechou.
create or replace function public.guard_calheiro_quote_stage() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and (
    new.items is distinct from old.items or new.cost_total is distinct from old.cost_total
    or new.cost_total_pix is distinct from old.cost_total_pix or new.customer is distinct from old.customer
    or new.calheiro_id is distinct from old.calheiro_id or new.company_id is distinct from old.company_id
    or new.number is distinct from old.number) then
    raise exception 'Só a etapa do pedido do calheiro pode ser alterada';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists calheiro_quote_stage_guard on public.calheiro_quotes;
create trigger calheiro_quote_stage_guard before update on public.calheiro_quotes
  for each row execute function public.guard_calheiro_quote_stage();

grant select on public.calheiros, public.calheiro_quotes to authenticated;
grant update (status, updated_at) on public.calheiro_quotes to authenticated;

-- Logo e fotos do calheiro: bucket privado, lido só pelo servidor (link assinado).
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('calheiro-files', 'calheiro-files', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
