-- Obra (um dos endereços do cliente, tabela client_sites) no orçamento e no pedido. O orçamento guarda a obra;
-- o pedido herda dela. Compromissos da Agenda, medições e instalações novas do pedido nascem com o endereço da obra,
-- e a OS (fábrica e instalação) e os quadros mostram a obra no lugar do endereço do cadastro. Sem obra escolhida
-- nada muda. Pode ser rodada mais de uma vez. Não altera registros existentes.
begin;

alter table public.quotes add column if not exists client_site_id uuid references public.client_sites(id) on delete set null;
alter table public.orders add column if not exists client_site_id uuid references public.client_sites(id) on delete set null;

-- Endereço da obra em uma linha (mesma forma usada pelas OS). Roda com a permissão de quem chama: as visões do
-- sistema (security_invoker) enxergam só as obras da própria empresa; as OS (security definer) enxergam todas.
create or replace function crm_private.site_line(p_site uuid) returns text
language sql stable security invoker set search_path = public as $$
  select nullif(concat_ws(', ', nullif(address,''), nullif(neighborhood,''), nullif(concat_ws('/', nullif(city,''), nullif(state,'')),'')), '')
  from public.client_sites where id = p_site
$$;
revoke all on function crm_private.site_line(uuid) from public, anon;
grant usage on schema crm_private to authenticated;
grant execute on function crm_private.site_line(uuid) to authenticated, service_role;

-- Pedido novo herda a obra do orçamento da venda.
create or replace function crm_private.order_inherit_site() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.client_site_id is null then
    select q.client_site_id into new.client_site_id from public.quotes q
    where q.sale_id = new.sale_id and q.client_site_id is not null order by q.created_at desc limit 1;
  end if;
  return new;
end $$;
revoke all on function crm_private.order_inherit_site() from public, anon, authenticated;
drop trigger if exists orders_inherit_site on public.orders;
create trigger orders_inherit_site before insert on public.orders for each row execute function crm_private.order_inherit_site();

-- Obra escolhida (ou a venda ligada) depois que o pedido já existe: o pedido acompanha, se ainda estava igual.
create or replace function crm_private.quote_site_to_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.sale_id is not null and new.client_site_id is not null then
    update public.orders set client_site_id = new.client_site_id
    where sale_id = new.sale_id and (client_site_id is null or client_site_id is not distinct from old.client_site_id);
  end if;
  return new;
end $$;
revoke all on function crm_private.quote_site_to_order() from public, anon, authenticated;
drop trigger if exists quotes_site_to_order on public.quotes;
create trigger quotes_site_to_order after update of client_site_id, sale_id on public.quotes for each row execute function crm_private.quote_site_to_order();

-- Compromisso, medição ou instalação novos: com pedido (ou orçamento) que tem obra, o endereço é o da obra.
-- Só troca quando está vazio ou é o endereço do cadastro do cliente; o que a pessoa digitou fica como está.
create or replace function crm_private.event_use_site() returns trigger
language plpgsql security definer set search_path = public as $$
declare s uuid; line text; own text;
begin
  if new.order_id is not null then select client_site_id into s from public.orders where id = new.order_id; end if;
  if s is null and to_jsonb(new) ? 'quote_id' and nullif(to_jsonb(new)->>'quote_id','') is not null then
    select client_site_id into s from public.quotes where id = (to_jsonb(new)->>'quote_id')::uuid;
  end if;
  if s is null then return new; end if;
  line := crm_private.site_line(s);
  if line is null then return new; end if;
  if nullif(btrim(coalesce(new.address,'')),'') is not null then
    select address into own from public.clients c
      where c.id = coalesce(nullif(to_jsonb(new)->>'client_id','')::uuid, (select client_id from public.orders where id = new.order_id));
    if own is null or nullif(btrim(own),'') is null or left(new.address, length(btrim(own))) <> btrim(own) then return new; end if;
  end if;
  new.address := line;
  return new;
end $$;
revoke all on function crm_private.event_use_site() from public, anon, authenticated;
drop trigger if exists operational_events_use_site on public.operational_events;
create trigger operational_events_use_site before insert on public.operational_events for each row execute function crm_private.event_use_site();
drop trigger if exists measurements_use_site on public.measurements;
create trigger measurements_use_site before insert on public.measurements for each row execute function crm_private.event_use_site();
drop trigger if exists installations_use_site on public.installations;
create trigger installations_use_site before insert on public.installations for each row execute function crm_private.event_use_site();

-- OS da fábrica e da instalação, pendências e quadro de instalações: a obra no lugar do endereço do cadastro.
create or replace function crm_private.factory_state(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'number', o.order_number, 'sale_id', o.sale_id, 'op_stage', o.op_stage,
      'closed_at', coalesce(q.approved_at, o.created_at), 'deadline', q.installation_deadline, 'measurer', q.measurer_name),
    'client', jsonb_build_object('name', c.name, 'phone', coalesce(nullif(c.whatsapp,''), c.phone),
      'address', coalesce(crm_private.site_line(o.client_site_id), concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(concat_ws('/', nullif(c.city,''), nullif(c.state,'')),'')))),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'description', i.description, 'unit', i.unit, 'quantity', i.quantity, 'phase', i.phase, 'painted', i.painted) order by i.phase, i.product, i.description) from crm_private.os_items(o.id) i), '[]'),
    'has_beiral', exists(select 1 from crm_private.os_items(o.id) where product ilike '%beiral%'),
    'has_platibanda', exists(select 1 from crm_private.os_items(o.id) where product ilike '%platibanda%'),
    'sheet', jsonb_build_object(
      'saved', s.order_id is not null, 'split_phases', coalesce(s.split_phases, false),
      'pickup', coalesce(s.pickup, coalesce(q.notes,'') like '%Orçamento pela tabela de retirada na empresa%'),
      'needs_paint', s.needs_paint, 'support_type', s.support_type, 'screws', s.screws, 'paint_color_id', s.paint_color_id,
      'paint_color', case when pc.id is not null then pc.name || coalesce(' · RAL ' || pc.ral, '') end,
      'paint_notes', s.paint_notes, 'headcaps', s.headcaps, 'chimney', s.chimney, 'special_notes', s.special_notes,
      'conductors', coalesce(s.conductors, '[]'), 'updated_at', s.updated_at),
    'missing', to_jsonb(crm_private.os_missing(o.id)),
    'phases', (select jsonb_agg(jsonb_build_object('phase', n.phase, 'needs_paint', crm_private.os_needs_paint(o.id, n.phase),
        'cut_at', p.cut_at, 'cut_by', p.cut_by, 'checked_at', p.checked_at, 'checked_by', p.checked_by,
        'paint_sent_at', p.paint_sent_at, 'paint_sent_by', p.paint_sent_by, 'paint_due', p.paint_due,
        'paint_back_at', p.paint_back_at, 'paint_back_by', p.paint_back_by, 'finished_at', p.finished_at, 'finished_by', p.finished_by) order by n.phase)
      from (select 1::smallint as phase union all select 2::smallint where coalesce(s.split_phases, false)) n
      left join public.factory_progress p on p.order_id = o.id and p.phase = n.phase),
    'issues', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'phase', f.phase, 'kind', f.kind, 'description', f.description, 'worker', f.worker_name, 'photos', f.photos, 'created_at', f.created_at, 'resolved_at', f.resolved_at) order by f.created_at desc) from public.factory_issues f where f.order_id = o.id), '[]'),
    'workers', coalesce((select jsonb_agg(w.name order by w.name) from public.field_workers w where w.company_id = o.company_id and w.active), '[]')
  )
  from public.orders o
  join public.clients c on c.id = o.client_id
  left join public.quotes q on q.sale_id = o.sale_id and q.company_id = o.company_id
  left join public.factory_sheets s on s.order_id = o.id
  left join public.paint_colors pc on pc.id = s.paint_color_id
  where o.id = p_order
  limit 1
$$;
revoke all on function crm_private.factory_state(uuid) from public, anon, authenticated;

create or replace function crm_private.install_state(p_order uuid, p_service uuid, p_times boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  with base as (
    select o.company_id, o.order_number as number, 'pedido' as type, c.name as client, coalesce(nullif(c.whatsapp,''), c.phone) as phone,
      coalesce(crm_private.site_line(o.client_site_id), concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(concat_ws('/', nullif(c.city,''), nullif(c.state,'')),''))) as address,
      null::text as location_url, null::text as description, o.os_priority as priority, null::text as kind
    from public.orders o join public.clients c on c.id = o.client_id where o.id = p_order
    union all
    select v.company_id, v.service_number, 'servico', c.name, coalesce(nullif(v.phone,''), nullif(c.whatsapp,''), c.phone),
      concat_ws(', ', nullif(coalesce(nullif(v.address,''), c.address),''), nullif(coalesce(nullif(v.neighborhood,''), c.neighborhood),''), nullif(coalesce(nullif(v.city,''), c.city),'')),
      v.location_url, v.description, v.priority, v.kind
    from public.service_orders v join public.clients c on c.id = v.client_id where v.id = p_service
  ), numbers as (
    select 1::smallint as phase union all
    select 2::smallint where exists(select 1 from public.factory_sheets where order_id = p_order and split_phases)
  )
  select jsonb_build_object(
    'type', b.type, 'order_id', p_order, 'service_id', p_service, 'number', b.number, 'priority', b.priority, 'kind', b.kind, 'description', b.description,
    'client', jsonb_build_object('name', b.client, 'phone', b.phone, 'address', b.address, 'location_url', b.location_url),
    'factory', case when p_order is not null then (select (f.s - 'issues' - 'workers' - 'client' - 'missing' - 'phases')
        || jsonb_build_object('needs_paint', exists(select 1 from jsonb_array_elements(f.s->'phases') x where (x->>'needs_paint')::boolean))
        from (select crm_private.factory_state(p_order) as s) f) end,
    'phases', (select jsonb_agg(jsonb_build_object(
        'phase', n.phase,
        -- Pedido sem OS da fábrica preenchida (antigo) não depende dela.
        'ready', p_order is null or not exists(select 1 from public.factory_sheets where order_id = p_order)
          or exists(select 1 from public.factory_progress f where f.order_id = p_order and f.phase = n.phase and f.finished_at is not null),
        'checked', i.checked_at is not null, 'checked_by', i.checked_by,
        'scheduled_for', i.scheduled_for, 'scheduled_by', i.scheduled_by,
        'started', i.started_at is not null, 'started_by', i.started_by, 'eta', i.eta,
        'done', i.done_at is not null, 'done_by', i.done_by,
        'failed', i.failed_at is not null and i.done_at is null, 'failed_by', i.failed_by, 'fail_reason', i.fail_reason, 'fail_note', i.fail_note
      ) || case when p_times then jsonb_build_object('checked_at', i.checked_at, 'started_at', i.started_at, 'done_at', i.done_at, 'failed_at', i.failed_at) else '{}'::jsonb end
      order by n.phase) from numbers n left join public.install_progress i on i.phase = n.phase and (i.order_id = p_order or i.service_id = p_service)),
    'media', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.file_path, 'name', m.original_name, 'type', m.content_type) order by m.created_at)
      from public.os_media m where m.order_id = p_order or m.service_id = p_service), '[]'),
    'issues', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'description', f.description, 'worker', f.worker_name, 'resolved', f.resolved_at is not null, 'created_at', f.created_at) order by f.created_at desc)
      from public.factory_issues f where f.order_id = p_order or f.service_id = p_service), '[]'),
    'workers', coalesce((select jsonb_agg(w.name order by w.name) from public.field_workers w where w.company_id = b.company_id and w.active), '[]'),
    'company_id', b.company_id
  ) from base b
$$;
revoke all on function crm_private.install_state(uuid,uuid,boolean) from public, anon, authenticated;

create or replace view public.v_order_pending with (security_invoker=true) as
select o.id as order_id, o.company_id, o.order_number, o.sale_id, o.op_stage, o.op_stage_at, c.name as client_name,
  coalesce(nullif(c.whatsapp,''),c.phone) as phone, coalesce(crm_private.site_line(o.client_site_id), concat_ws(', ',nullif(c.address,''),nullif(c.neighborhood,''),nullif(c.city,''))) as address,
  mc.id as check_id, mc.status as check_status, mc.scheduled_at, p.full_name as responsible_name
from public.orders o
left join public.clients c on c.id=o.client_id and c.company_id=o.company_id
left join public.order_measure_checks mc on mc.order_id=o.id and mc.status in ('pendente','agendada')
left join public.profiles p on p.id=mc.responsible_id and p.company_id=o.company_id
where o.op_stage is not null and o.op_stage<>'liberado_corte' and o.operational_status not in ('finalizado','cancelado');
revoke all on public.v_order_pending from public, anon;

create or replace view public.v_installation_board with (security_invoker = true) as
select i.id, i.company_id, 'instalacao'::text as origin, i.order_id, o.order_number, c.name as client_name,
  coalesce(nullif(c.whatsapp,''), c.phone) as phone,
  coalesce(nullif(i.address,''), crm_private.site_line(o.client_site_id), nullif(concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(c.city,'')), '')) as address,
  i.scheduled_at, p.full_name as responsible_name, 'Instalação'::text as title,
  case when i.status = 'concluida' then 'concluida' when i.status = 'cancelada' or o.operational_status = 'cancelado' then 'cancelada'
    when o.operational_status = 'finalizado' then 'concluida' when i.status = 'em_andamento' then 'em_andamento'
    when i.scheduled_at is null then 'sem_data' else 'agendada' end as situation
from public.installations i
left join public.orders o on o.id = i.order_id and o.company_id = i.company_id
left join public.clients c on c.id = o.client_id and c.company_id = i.company_id
left join public.profiles p on p.id = i.responsible_id and p.company_id = i.company_id
union all
select e.id, e.company_id, 'agenda'::text, e.order_id, o.order_number, coalesce(c.name, e.client_name),
  coalesce(nullif(e.phone,''), nullif(c.whatsapp,''), c.phone),
  coalesce(nullif(e.address,''), nullif(concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(c.city,'')), '')),
  e.starts_at, coalesce(p.full_name, e.responsible_name), e.title,
  case e.status when 'concluido' then 'concluida' when 'cancelado' then 'cancelada' when 'em_andamento' then 'em_andamento' else 'agendada' end
from public.operational_events e
left join public.orders o on o.id = e.order_id and o.company_id = e.company_id
left join public.clients c on c.id = coalesce(e.client_id, o.client_id) and c.company_id = e.company_id
left join public.profiles p on p.id = e.responsible_id and p.company_id = e.company_id
where e.event_type = 'instalacao'
  and not exists(select 1 from public.installations i where i.company_id = e.company_id and (i.id = e.installation_id
    or (i.order_id = e.order_id and (i.scheduled_at at time zone 'America/Sao_Paulo')::date = (e.starts_at at time zone 'America/Sao_Paulo')::date)));

commit;
