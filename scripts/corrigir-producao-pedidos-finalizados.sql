-- Correção dos registros antigos: pedidos "finalizado" com a produção ainda aberta.
-- Rodar UMA vez no SQL Editor do Supabase, só depois da migration
-- 20261201120000_producao_fecha_com_pedido.sql e com a confirmação do dono.
--
-- 1) Antes, confira o que será alterado (somente leitura):
--    select o.order_number, p.production_number, p.status, p.current_step
--      from public.production_orders p join public.orders o on o.id = p.order_id and o.company_id = p.company_id
--     where o.operational_status = 'finalizado' and p.status not in ('finalizado','cancelado')
--     order by o.order_number;
--
-- 2) Depois rode o comando abaixo. O resultado lista as ordens encerradas; rodar de novo não altera nada.
--    O status anterior fica guardado: reabrir uma etapa do checklist do pedido reabre a produção.
update public.production_orders p
   set closed_by_order_from = p.status, status = 'finalizado', finished_at = coalesce(p.finished_at, now())
  from public.orders o
 where o.id = p.order_id and o.company_id = p.company_id
   and o.operational_status = 'finalizado' and p.status not in ('finalizado','cancelado')
returning o.order_number, p.production_number, p.closed_by_order_from as status_anterior, p.current_step;
