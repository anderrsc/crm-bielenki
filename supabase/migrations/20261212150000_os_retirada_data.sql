-- OS de retirada: data em que o cliente vem buscar (sai impressa na OS).
begin;

alter table public.orders add column if not exists pickup_date date;

create or replace function public.set_order_pickup_date(p_order_id uuid, p_date date default null)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id);
begin
  update public.orders set pickup_date=p_date, updated_at=now() where id=o.id;
  perform crm_private.order_op_log(o.id,o.company_id,'DATA_RETIRADA',
    jsonb_build_object('pickup_date',o.pickup_date), jsonb_build_object('pickup_date',p_date));
end $$;
revoke all on function public.set_order_pickup_date(uuid,date) from public,anon;
grant execute on function public.set_order_pickup_date(uuid,date) to authenticated;

commit;
