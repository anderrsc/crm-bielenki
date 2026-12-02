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