-- Apagar ordens de serviço da lista (e recuperar). Só some da tela de OS: pedido, venda e serviço continuam.
alter table public.orders add column if not exists os_removed_at timestamptz;
alter table public.service_orders add column if not exists os_removed_at timestamptz;

create or replace function public.set_os_removed(p_order_ids uuid[], p_service_ids uuid[], p_removed boolean)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare orders_count integer := 0; services_count integer := 0;
begin
  if p_removed is null then raise exception 'Informe se e para apagar ou recuperar'; end if;
  if public.current_company_id() is null
     or (cardinality(coalesce(p_order_ids,'{}')) > 0 and not public.has_table_access('orders','update'))
     or (cardinality(coalesce(p_service_ids,'{}')) > 0 and not public.has_table_access('service_orders','update')) then
    raise exception 'Sem permissao' using errcode='42501'; end if;
  if cardinality(coalesce(p_order_ids,'{}')) + cardinality(coalesce(p_service_ids,'{}')) > 200 then
    raise exception 'Selecione no maximo 200 ordens'; end if;
  -- Apagada não fica esperando confirmação de impressão.
  update public.orders
     set os_removed_at = case when p_removed then now() end,
         os_print_sent_at = case when p_removed then null else os_print_sent_at end
   where id = any(p_order_ids) and company_id = public.current_company_id() and (os_removed_at is null) = p_removed;
  get diagnostics orders_count = row_count;
  update public.service_orders
     set os_removed_at = case when p_removed then now() end,
         os_print_sent_at = case when p_removed then null else os_print_sent_at end
   where id = any(p_service_ids) and company_id = public.current_company_id() and (os_removed_at is null) = p_removed;
  get diagnostics services_count = row_count;
  return orders_count + services_count;
end $$;
revoke all on function public.set_os_removed(uuid[],uuid[],boolean) from public,anon;
grant execute on function public.set_os_removed(uuid[],uuid[],boolean) to authenticated;
