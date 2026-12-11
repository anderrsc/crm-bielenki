-- CRM-008: a OP completa num lugar só, para imprimir. Junta cliente e obra, pedido de origem, prazo, responsável,
-- itens, plano de corte das calhas (peças × comprimento e a bobina reservada), material reservado e etapas.
-- Sem preço nem custo: é o papel da fábrica.

create or replace function public.production_order_sheet(p_op uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare op public.production_orders; o public.orders; q public.quotes; st jsonb; res jsonb; stock boolean;
begin
  select * into op from public.production_orders where id = p_op;
  if op.id is null or op.company_id is distinct from public.current_company_id()
     or not public.has_table_access('production_orders', 'select')
     or not public.has_table_access('orders', 'select') then
    return null;
  end if;
  -- Bobina reservada só para quem enxerga o estoque (a mesma regra da tabela stock_reservations).
  stock := public.has_table_access('stock_movements', 'select');
  select * into o from public.orders where id = op.order_id;
  -- O orçamento aprovado da venda; sem ele, o mais recente.
  select * into q from public.quotes where sale_id = o.sale_id and company_id = o.company_id
   order by (status = 'aprovado') desc, created_at desc limit 1;
  st := crm_private.factory_state(o.id);

  select jsonb_build_object(
    'op', jsonb_build_object('id', op.id, 'number', op.production_number, 'flow_type', op.flow_type, 'current_step', op.current_step,
      'status', op.status, 'planned_end', op.planned_end, 'notes', op.notes, 'created_at', op.created_at,
      'responsible', (select full_name from public.profiles where id = op.responsible_id)),
    'order', jsonb_build_object('id', o.id, 'number', o.order_number, 'sale_id', o.sale_id, 'wvetro_number', coalesce(nullif(o.wvetro_number, ''), q.wvetro_number),
      'sale_number', (select sale_number from public.sales where id = o.sale_id),
      'pickup', coalesce((select t.requires_installation = false from public.sale_types t where t.id = o.sale_type_id), false)),
    'quote', jsonb_build_object('number', q.quote_number, 'production_deadline', q.production_deadline, 'installation_date', q.installation_date,
      'installation_deadline', q.installation_deadline, 'measurer', q.measurer_name, 'approved_at', q.approved_at),
    'client', st->'client',
    'sheet', st->'sheet',
    'phases', st->'phases',
    'items', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'description', i.description, 'quantity', i.quantity, 'unit', i.unit) order by i.product, i.description)
      from public.order_items i where i.order_id = o.id and i.product !~* '^(m[ãa]o de obra|deslocamento|frete)'), '[]'),
    -- Plano de corte: cada peça de calha do orçamento (quantas peças de quantos metros), com a bobina reservada.
    'cuts', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'thickness', i.thickness, 'cut', i.cut, 'color', i.color,
        'pieces', i.quantity, 'length_m', i.meters, 'meters', round(i.quantity * i.meters, 3),
        'coil', case when stock then m.name end, 'kg', case when stock then r.kg end, 'status', case when stock then r.status end) order by i.thickness, i.cut, i.product, i.color)
      from public.gutter_quotes g join public.gutter_quote_items i on i.gutter_quote_id = g.id
      left join public.stock_reservations r on r.order_id = o.id and r.line_key = 'gq:' || i.id::text
      left join public.materials m on m.id = r.material_id
      where g.quote_id = q.id and coalesce(i.item_type, 'fabricacao') = 'fabricacao'), '[]'),
    -- Outras linhas que gastam bobina (Chapa Lisa).
    'other_reserved', case when not stock then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('product', r.produto, 'thickness_mm', r.espessura_mm, 'cut_mm', r.corte_mm, 'meters', r.metros,
        'coil', m.name, 'kg', r.kg, 'status', r.status) order by r.line_key)
      from public.stock_reservations r left join public.materials m on m.id = r.material_id
      where r.order_id = o.id and r.line_key not like 'gq:%'), '[]') end,
    -- Aproveitamento das bobinas de 1 mm (quantas tiras de cada corte em cada largura), sem preço.
    'one_mm', (select a.calculation->'one_mm'->'patterns' from public.order_aluminum_costs a where a.order_id = o.id),
    -- Fotos por etapa, mesmo da etapa em andamento (ainda sem registro de conclusão).
    'photo_counts', coalesce((select jsonb_object_agg(f.step_number::text, f.n) from (select step_number, count(*) n from public.production_step_photos
      where production_order_id = op.id and deleted_at is null group by step_number) f), '{}'),
    'steps', coalesce((select jsonb_agg(jsonb_build_object('step', l.step_number, 'name', l.step_name, 'completed_at', l.completed_at,
        'by', p.full_name, 'notes', l.notes,
        'photos', (select count(*) from public.production_step_photos f where f.production_order_id = op.id and f.step_number = l.step_number and f.deleted_at is null)) order by l.step_number)
      from public.production_step_logs l left join public.profiles p on p.id = l.responsible_id where l.production_order_id = op.id), '[]')
  ) into res;
  return res;
end $$;
revoke all on function public.production_order_sheet(uuid) from public, anon;
grant execute on function public.production_order_sheet(uuid) to authenticated;
