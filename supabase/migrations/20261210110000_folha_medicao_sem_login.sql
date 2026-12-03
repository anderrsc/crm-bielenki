-- Folha de medida: o QR também abre sem login, pedindo só o nome. Usa os mesmos
-- links das fichas; o link de medição não tem client_id (há medição sem cliente).
begin;

alter table public.sheet_qr_links add column if not exists measurement_id uuid references public.measurements(id) on delete cascade;
alter table public.sheet_qr_links alter column client_id drop not null;
alter table public.sheet_qr_links drop constraint if exists sheet_qr_links_um_dono;
alter table public.sheet_qr_links add constraint sheet_qr_links_um_dono check (num_nonnulls(client_id, measurement_id) = 1);
create unique index if not exists sheet_qr_links_medicao on public.sheet_qr_links(measurement_id) where revoked_at is null;

drop policy if exists sheet_qr_links_select on public.sheet_qr_links;
create policy sheet_qr_links_select on public.sheet_qr_links for select to authenticated
  using (company_id = (select public.current_company_id())
    and ((client_id is not null and (select public.has_table_access('clients','select')))
      or (measurement_id is not null and (select public.has_table_access('measurements','select')))));

create or replace function public.sheet_qr_measure_link(p_measurement_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare m record; t text;
begin
  select id, company_id into m from public.measurements where id = p_measurement_id and company_id = public.current_company_id() for update;
  if m.id is null or not public.has_table_access('measurements','select') then
    raise exception 'Medição não encontrada ou sem permissão' using errcode = '42501'; end if;
  update public.sheet_qr_links set expires_at = now() + interval '90 days'
    where measurement_id = m.id and revoked_at is null returning token into t;
  if t is null then
    t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.sheet_qr_links(company_id, measurement_id, token, expires_at) values (m.company_id, m.id, t, now() + interval '90 days');
  end if;
  return t;
end $$;

create or replace function public.sheet_qr_measure_revoke(p_measurement_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_table_access('measurements','update') then
    raise exception 'Sem permissão para cancelar o QR' using errcode = '42501'; end if;
  update public.sheet_qr_links set revoked_at = now()
    where measurement_id = p_measurement_id and revoked_at is null and company_id = public.current_company_id();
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
  if l.measurement_id is not null then
    return (select jsonb_build_object(
      'client', jsonb_build_object('name', b.client_name, 'phone', b.phone, 'address', b.address, 'neighborhood', b.neighborhood, 'city', b.city, 'state', null),
      'measure', jsonb_build_object('id', b.id, 'number', b.measurement_number, 'scheduled_at', b.scheduled_at, 'responsible', b.responsible_name,
        'service_kind', b.service_kind, 'service_type', b.service_type, 'notes', b.notes, 'order_number', b.order_number),
      'sale_number', null, 'items', '[]'::jsonb, 'gutter', '[]'::jsonb, 'is_gutter', false, 'media', '[]'::jsonb,
      'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.file_path, 'name', p.original_name) order by p.created_at)
        from public.measurement_photos p where p.measurement_id = l.measurement_id and p.company_id = l.company_id), '[]'))
      from public.v_measurements_board b where b.id = l.measurement_id and b.company_id = l.company_id);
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

revoke all on function public.sheet_qr_measure_link(uuid), public.sheet_qr_measure_revoke(uuid), public.sheet_qr_open(text,text) from public, anon, authenticated;
grant execute on function public.sheet_qr_measure_link(uuid), public.sheet_qr_measure_revoke(uuid) to authenticated;
grant execute on function public.sheet_qr_open(text,text) to service_role;

commit;
