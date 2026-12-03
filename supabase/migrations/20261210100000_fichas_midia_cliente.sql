-- Fichas de visita e conferência: fotos e vídeos também no cadastro do cliente
-- (antes da venda não há pedido onde guardar). Usa a mesma tabela e o mesmo
-- armazenamento da OS; o QR da equipe continua filtrando por pedido ou serviço.
begin;

alter table public.os_media add column if not exists client_id uuid references public.clients(id) on delete cascade;
create index if not exists os_media_client on public.os_media(client_id);

alter table public.os_media drop constraint if exists os_media_check;
alter table public.os_media drop constraint if exists os_media_um_dono;
alter table public.os_media add constraint os_media_um_dono check (num_nonnulls(order_id, service_id, client_id) = 1);

drop policy if exists os_media_select on public.os_media;
create policy os_media_select on public.os_media for select to authenticated
  using (company_id = (select public.current_company_id())
    and ((order_id is not null and (select public.has_table_access('orders','select')))
      or (service_id is not null and (select public.has_table_access('service_orders','select')))
      or (client_id is not null and (select public.has_table_access('clients','select')))));

drop policy if exists os_media_insert on public.os_media;
create policy os_media_insert on public.os_media for insert to authenticated
  with check (company_id = (select public.current_company_id()) and (select public.os_is_office())
    and file_path like company_id::text || '/' || coalesce(order_id, service_id, client_id)::text || '/%'
    and (order_id is null or exists(select 1 from public.orders o where o.id = order_id and o.company_id = os_media.company_id))
    and (service_id is null or exists(select 1 from public.service_orders s where s.id = service_id and s.company_id = os_media.company_id))
    and (client_id is null or exists(select 1 from public.clients c where c.id = client_id and c.company_id = os_media.company_id)));

drop policy if exists os_media_files_select on storage.objects;
create policy os_media_files_select on storage.objects for select to authenticated
  using (bucket_id = 'os-media' and (storage.foldername(name))[1] = (select public.current_company_id())::text
    and ((select public.has_table_access('orders','select')) or (select public.has_table_access('service_orders','select')) or (select public.has_table_access('clients','select'))));

-- QR das fichas: abre sem login, pedindo só o nome. Link secreto, vale 90 dias
-- desde a última vez que a ficha foi emitida e pode ser cancelado.
create table if not exists public.sheet_qr_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  client_id uuid not null references public.clients(id) on delete cascade,
  sale_id uuid references public.sales(id) on delete cascade,
  quote_id uuid references public.quotes(id) on delete set null,
  token text not null unique check (length(token) >= 48),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create unique index if not exists sheet_qr_links_ativo on public.sheet_qr_links(client_id, coalesce(sale_id, client_id)) where revoked_at is null;

create table if not exists public.sheet_qr_views (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id),
  link_id uuid not null references public.sheet_qr_links(id) on delete cascade,
  viewer text not null,
  created_at timestamptz not null default now()
);
create index if not exists sheet_qr_views_link on public.sheet_qr_views(link_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['sheet_qr_links','sheet_qr_views'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (company_id = (select public.current_company_id()) and (select public.has_table_access('clients','select')))$p$, t || '_select', t);
  end loop;
end $$;

create or replace function public.sheet_qr_link(p_client_id uuid, p_sale_id uuid default null, p_quote_id uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare c record; s uuid; q uuid; t text;
begin
  select id, company_id into c from public.clients where id = p_client_id and company_id = public.current_company_id() for update;
  if c.id is null or not public.has_table_access('clients','select') then
    raise exception 'Cliente não encontrado ou sem permissão' using errcode = '42501'; end if;
  select id into s from public.sales where id = p_sale_id and client_id = c.id and company_id = c.company_id;
  select id into q from public.quotes where id = p_quote_id and client_id = c.id and company_id = c.company_id;
  update public.sheet_qr_links set quote_id = q, expires_at = now() + interval '90 days'
    where client_id = c.id and sale_id is not distinct from s and revoked_at is null returning token into t;
  if t is null then
    t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.sheet_qr_links(company_id, client_id, sale_id, quote_id, token, expires_at)
      values (c.company_id, c.id, s, q, t, now() + interval '90 days');
  end if;
  return t;
end $$;

create or replace function public.sheet_qr_revoke(p_client_id uuid, p_sale_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_table_access('clients','update') then
    raise exception 'Sem permissão para cancelar o QR' using errcode = '42501'; end if;
  update public.sheet_qr_links set revoked_at = now()
    where client_id = p_client_id and sale_id is not distinct from p_sale_id and revoked_at is null
      and company_id = public.current_company_id();
end $$;

-- Só o servidor chama (a página sem login). Nenhum valor entra na resposta.
create or replace function public.sheet_qr_open(p_token text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.sheet_qr_links; who text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g'); o uuid;
begin
  if length(who) < 2 or length(who) > 60 then raise exception 'NOME_INVALIDO'; end if;
  select * into l from public.sheet_qr_links where token = p_token and revoked_at is null and expires_at > now();
  if l.id is null then raise exception 'LINK_INVALIDO'; end if;
  if not exists(select 1 from public.sheet_qr_views v where v.link_id = l.id and v.viewer = who and v.created_at > now() - interval '1 hour') then
    insert into public.sheet_qr_views(company_id, link_id, viewer) values (l.company_id, l.id, who);
  end if;
  select id into o from public.orders where sale_id = l.sale_id and company_id = l.company_id limit 1;
  return jsonb_build_object(
    'client', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address, 'neighborhood', c.neighborhood, 'city', c.city, 'state', c.state) from public.clients c where c.id = l.client_id),
    'sale_number', (select s.sale_number from public.sales s where s.id = l.sale_id),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'description', i.description, 'unit', i.unit, 'quantity', i.quantity, 'item_type', i.item_type))
      from public.quote_items i where i.quote_id = l.quote_id), '[]'),
    'is_gutter', exists(select 1 from public.gutter_quotes g where g.quote_id = l.quote_id),
    'gutter', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'thickness', i.thickness, 'cut', i.cut, 'color', i.color, 'quantity', i.quantity, 'meters', i.meters))
      from public.gutter_quotes g join public.gutter_quote_items i on i.gutter_quote_id = g.id where g.quote_id = l.quote_id), '[]'),
    'media', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.file_path, 'name', m.original_name, 'type', m.content_type) order by m.created_at)
      from public.os_media m where m.company_id = l.company_id and (m.client_id = l.client_id or m.order_id = o)), '[]'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.file_path, 'name', p.original_name) order by p.created_at)
      from public.measurement_photos p join public.measurements m on m.id = p.measurement_id where m.client_id = l.client_id and p.company_id = l.company_id), '[]'));
end $$;

revoke all on function public.sheet_qr_link(uuid,uuid,uuid), public.sheet_qr_revoke(uuid,uuid), public.sheet_qr_open(text,text) from public, anon, authenticated;
grant execute on function public.sheet_qr_link(uuid,uuid,uuid), public.sheet_qr_revoke(uuid,uuid) to authenticated;
grant execute on function public.sheet_qr_open(text,text) to service_role;

commit;
