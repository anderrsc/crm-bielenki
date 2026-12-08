-- Materiais do pedido: cada item comprado aparecia uma vez para CADA produto do pedido
-- (join com order_items), repetindo materiais na tela e deixando a consulta lenta.
-- Agora é uma linha por item comprado, com os produtos do pedido juntos. Mesmas colunas.
create or replace view public.v_order_materials with (security_invoker = true) as
 select poi.id,
    poi.company_id,
    o.order_number,
    c.name as client_name,
    st.name as sale_type,
    (select string_agg(distinct oi.product, ', ') from public.order_items oi where oi.order_id = o.id) as product,
    coalesce(m.name, poi.description) as material_name,
    sup.name as supplier_name,
    po.ordered_at,
    po.expected_at,
    po.received_at,
    po.status as purchase_status,
    poi.purchased_quantity,
    poi.received_quantity,
    poi.pending_quantity,
    poi.status as material_status,
    poi.pending_quantity = 0::numeric as released_for_production,
    poi.notes
   from public.purchase_order_items poi
     join public.purchase_orders po on po.id = poi.purchase_order_id
     left join public.orders o on o.id = poi.order_id
     left join public.clients c on c.id = o.client_id
     left join public.sale_types st on st.id = o.sale_type_id
     left join public.materials m on m.id = poi.material_id
     left join public.suppliers sup on sup.id = poi.supplier_id;
