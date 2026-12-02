-- Esquadrias ainda nao usam a OS da fabrica (o dono monta uma propria depois):
-- nao pedem preenchimento para liberar o corte e nao entram no painel da fabrica.
create or replace function crm_private.os_is_esquadria(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.orders o join public.sale_types st on st.id = o.sale_type_id where o.id = p_order and st.name ilike 'Esquadrias%')
$$;
revoke all on function crm_private.os_is_esquadria(uuid) from public, anon, authenticated;

create or replace function crm_private.os_missing(p_order uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select case when crm_private.os_is_esquadria(p_order) then array[]::text[] else array_remove(array[
    case when exists(select 1 from crm_private.os_items(p_order) where product ilike '%beiral%') and s.support_type is null then 'tipo de suporte' end,
    case when (crm_private.os_needs_paint(p_order, 1::smallint) or crm_private.os_needs_paint(p_order, 2::smallint) and coalesce(s.split_phases,false))
          and s.paint_color_id is null and s.paint_notes is null then 'cor (RAL) da pintura' end,
    case when exists(select 1 from crm_private.os_items(p_order)) and s.screws is null then 'tipo de parafuso' end
  ], null) end
  from (select 1) one left join public.factory_sheets s on s.order_id = p_order
$$;
revoke all on function crm_private.os_missing(uuid) from public, anon, authenticated;

create or replace function public.factory_board() returns table(
  order_id uuid, order_number text, client_name text, phase smallint, split boolean, stage text, since timestamptz,
  paint_due date, paint_late boolean, open_issues bigint, deadline text, closed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.order_number, c.name, n.phase, coalesce(s.split_phases, false),
    case when p.finished_at is not null then 'finalizado'
      when p.paint_sent_at is not null and p.paint_back_at is null then 'na_pintura'
      when p.paint_back_at is not null then 'voltou_pintura'
      when p.checked_at is not null then case when crm_private.os_needs_paint(o.id, n.phase) then 'aguardando_pintura' else 'conferido' end
      when p.cut_at is not null then 'corte_dobra'
      else 'aguardando_autorizacao' end,
    coalesce(p.finished_at, p.paint_back_at, p.paint_sent_at, p.checked_at, p.cut_at, o.created_at),
    p.paint_due, coalesce(p.paint_due < current_date and p.paint_back_at is null, false),
    (select count(*) from public.factory_issues f where f.order_id = o.id and f.phase = n.phase and f.resolved_at is null),
    q.installation_deadline, coalesce(q.approved_at, o.created_at)
  from public.orders o
  join public.clients c on c.id = o.client_id
  left join public.factory_sheets s on s.order_id = o.id
  cross join lateral (select 1::smallint as phase union all select 2::smallint where coalesce(s.split_phases, false)) n
  left join public.factory_progress p on p.order_id = o.id and p.phase = n.phase
  left join public.quotes q on q.sale_id = o.sale_id and q.company_id = o.company_id
  where o.company_id = public.current_company_id() and public.has_table_access('orders','select')
    and o.operational_status not in ('finalizado','cancelado') and o.installation_status <> 'concluida'
    and not crm_private.os_is_esquadria(o.id)
    and (o.op_stage is not null or p.order_id is not null or s.order_id is not null)
  order by o.created_at
$$;
revoke all on function public.factory_board() from public, anon;
grant execute on function public.factory_board() to authenticated;