begin;
-- Sobra da limpeza dos testes, aprovada pelo dono em 03/12/2026: pedidos de teste que ja tinham sido
-- fechados guardam a producao como "finalizado" (trava production_closed_by_order_guard), e o cartao
-- continuava em "Concluidos" na tela de Producao. Solta a marca do fechamento e cancela a producao.
-- Vale so para os pedidos de teste ja cancelados; o estado anterior fica em audit_logs.
do $$
declare producoes uuid[];
begin
  select coalesce(array_agg(p.id), '{}') into producoes
    from public.production_orders p
    join public.orders o on o.id = p.order_id
   where o.order_number in ('PED-2026-00005','PED-2026-00044','PED-2026-00046')
     and o.client_id in ('81f3e8d2-9370-4bf4-bf7f-fabb89c1ae18','26336727-b474-412a-a174-89fe11b16488')
     and o.operational_status = 'cancelado'
     and p.status <> 'cancelado';

  insert into public.audit_logs(company_id, table_name, record_id, action, old_data, new_data)
  select company_id, 'production_orders', id, 'LIMPEZA_TESTE', to_jsonb(x),
         jsonb_build_object('motivo', 'Limpeza de cadastros de teste aprovada em 03/12/2026')
    from public.production_orders x where id = any(producoes);

  update public.production_orders set closed_by_order_from = null, status = 'cancelado' where id = any(producoes);
end $$;
commit;
