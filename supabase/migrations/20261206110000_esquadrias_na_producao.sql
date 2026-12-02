-- Pedido de esquadrias aprovado pelo orcamento criava a ordem de producao sem tipo
-- e ela ficava como "calhas". Passa a nascer com o tipo certo, e as ainda nao
-- iniciadas sao corrigidas.
create or replace function crm_private.production_flow_from_sale_type() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.flow_type = 'calhas' and exists(
    select 1 from public.orders o join public.sale_types st on st.id = o.sale_type_id
    where o.id = new.order_id and st.name ilike 'Esquadrias%') then
    new.flow_type := 'esquadrias';
  end if;
  return new;
end $$;
revoke all on function crm_private.production_flow_from_sale_type() from public, anon, authenticated;
drop trigger if exists production_flow_from_sale_type on public.production_orders;
create trigger production_flow_from_sale_type before insert on public.production_orders
  for each row execute function crm_private.production_flow_from_sale_type();

-- So as que ainda nao andaram (etapa 1, sem etapa registrada): mudar o tipo de uma ordem
-- em andamento trocaria o significado das etapas.
update public.production_orders po set flow_type = 'esquadrias'
from public.orders o join public.sale_types st on st.id = o.sale_type_id
where po.order_id = o.id and st.name ilike 'Esquadrias%' and po.flow_type = 'calhas'
  and po.status not in ('cancelado', 'finalizado') and po.current_step <= 1
  and not exists(select 1 from public.production_step_logs l where l.production_order_id = po.id);
-- Parafuso padrao e zincado: nao precisa mais ser escolhido para liberar o corte.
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
          and s.paint_color_id is null and s.paint_notes is null then 'cor (RAL) da pintura' end
  ], null) end
  from (select 1) one left join public.factory_sheets s on s.order_id = p_order
$$;
revoke all on function crm_private.os_missing(uuid) from public, anon, authenticated;