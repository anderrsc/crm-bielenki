-- Chegada de materiais: o computador/tablet da produção vê o que vai chegar (o quê, de onde e
-- quando), sem nenhum valor, e confirma a chegada. Quem confirma não precisa de acesso às compras.
begin;

-- O corpo do recebimento passa para crm_private: a tela de compras e a confirmação da produção
-- usam a mesma regra (saldo, estoque, situação da compra e da produção).
create or replace function crm_private.receive_item(p_item_id uuid, p_quantity numeric, p_location_id uuid, p_unit_cost numeric, p_notes text)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare i public.purchase_order_items; movement uuid; all_received boolean; prod uuid;
begin
  select * into i from public.purchase_order_items
    where id=p_item_id and company_id=public.current_company_id() for update;
  if i.id is null or i.material_id is null then raise exception 'Item ou material invalido'; end if;
  perform 1 from public.purchase_orders where id = i.purchase_order_id for update;
  if i.status = 'cancelado' or exists (select 1 from public.purchase_orders where id = i.purchase_order_id and status in ('cancelado','cancelada')) then
    raise exception 'Compra cancelada: não recebe material';
  end if;
  if p_quantity is null or p_quantity<=0 or p_quantity>i.pending_quantity then raise exception 'Quantidade excede o saldo pendente'; end if;
  if not exists(select 1 from public.stock_locations where id=p_location_id and company_id=i.company_id and active) then
    raise exception 'Local de estoque invalido';
  end if;
  update public.purchase_order_items set
    received_quantity=received_quantity+p_quantity,
    status=case when received_quantity+p_quantity>=purchased_quantity then 'recebido_completo' else 'recebido_parcial' end
  where id=i.id;
  insert into public.stock_movements(company_id,material_id,location_id,movement_type,quantity,unit_cost,purchase_order_item_id,order_id,notes,created_by)
  values(i.company_id,i.material_id,p_location_id,'entrada',p_quantity,coalesce(p_unit_cost,i.unit_price),i.id,i.order_id,p_notes,auth.uid())
  returning id into movement;
  select bool_and(pending_quantity=0) into all_received
  from public.purchase_order_items where purchase_order_id=i.purchase_order_id;
  update public.purchase_orders set
    status=case when all_received then 'recebido_completo' else 'recebido_parcial' end,
    received_at=case when all_received then current_date else null end
  where id=i.purchase_order_id and company_id=i.company_id;
  if i.order_id is not null then
    update public.production_materials pm set
      received_quantity=least(pm.required_quantity,pm.received_quantity+p_quantity),
      status=case when pm.received_quantity+p_quantity>=pm.required_quantity then 'recebido_completo' else 'recebido_parcial' end
    from public.production_orders po
    where pm.production_order_id=po.id and po.order_id=i.order_id and pm.material_id=i.material_id
    returning pm.production_order_id into prod;
    if prod is not null and not exists(
      select 1 from public.production_materials where production_order_id=prod and required and received_quantity<required_quantity
    ) then
      update public.production_orders set status='liberado' where id=prod and company_id=i.company_id;
      update public.orders set production_status='liberado',purchase_status='recebido_completo'
      where id=i.order_id and company_id=i.company_id;
    end if;
  end if;
  return movement;
end $function$;
revoke all on function crm_private.receive_item(uuid,numeric,uuid,numeric,text) from public, anon, authenticated;

create or replace function public.receive_purchase_item(p_item_id uuid, p_quantity numeric, p_location_id uuid, p_unit_cost numeric default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public.require_table_access('purchase_order_items','update');
  perform public.require_table_access('stock_movements','insert');
  return crm_private.receive_item(p_item_id, p_quantity, p_location_id, p_unit_cost, p_notes);
end $function$;

-- O que vai chegar (e o que chegou nos últimos 7 dias). Nenhum preço, total ou observação da compra.
create or replace function public.arriving_materials(p_po uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'pg_catalog','public' as $$
declare c uuid := public.current_company_id(); result jsonb;
begin
  perform public.require_table_access('stock_movements','select');
  with items as (
    select i.* from public.purchase_order_items i
    where i.company_id = c and i.purchased_quantity > 0 and coalesce(i.status,'') not in ('cancelado','cancelada')
      and (p_po is null or i.purchase_order_id = p_po)
  ), arrivals as (
    select i.purchase_order_id, m.created_at, m.created_by, m.notes
    from public.stock_movements m join items i on i.id = m.purchase_order_item_id
    where m.company_id = c and m.movement_type = 'entrada'
      and not exists(select 1 from public.stock_movements r where r.reverses_movement_id = m.id)
  ), open_pos as (
    select p.id, p.order_number, p.expected_at, p.ordered_at, p.order_id, p.supplier_id,
      exists(select 1 from items i where i.purchase_order_id = p.id and i.pending_quantity > 0) as pending
    from public.purchase_orders p
    where p.company_id = c and p.status not in ('cancelado','cancelada') and (p_po is null or p.id = p_po)
      and exists(select 1 from items i where i.purchase_order_id = p.id)
      and (p_po is not null
        or exists(select 1 from items i where i.purchase_order_id = p.id and i.pending_quantity > 0)
        or exists(select 1 from arrivals a where a.purchase_order_id = p.id and a.created_at > now() - interval '7 days'))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'number', p.order_number, 'pending', p.pending,
      'expected_at', p.expected_at, 'ordered_at', p.ordered_at,
      'supplier', s.name, 'supplier_city', s.city,
      'works', coalesce((
        select jsonb_agg(jsonb_build_object('order_number', o.order_number, 'client', cl.name, 'wvetro', o.wvetro_number) order by o.order_number)
        from public.orders o left join public.clients cl on cl.id = o.client_id
        where o.company_id = c and o.id in (select coalesce(i.order_id, p.order_id) from items i where i.purchase_order_id = p.id)), '[]'::jsonb),
      'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'description', i.description, 'category', i.category,
                  'unit', i.unit, 'quantity', i.purchased_quantity, 'received', i.received_quantity, 'pending', i.pending_quantity)
                  order by i.category nulls last, i.description, i.id)
                from items i where i.purchase_order_id = p.id),
      'last_arrival', (select jsonb_build_object('at', a.created_at, 'by', pr.full_name, 'note', a.notes)
                from arrivals a left join public.profiles pr on pr.id = a.created_by
                where a.purchase_order_id = p.id order by a.created_at desc limit 1)
    ) order by p.pending desc, p.expected_at nulls last, p.order_number), '[]'::jsonb)
  into result
  from open_pos p left join public.suppliers s on s.id = p.supplier_id;
  return result;
end $$;
revoke all on function public.arriving_materials(uuid) from public, anon;
grant execute on function public.arriving_materials(uuid) to authenticated, service_role;

-- Confirmação de chegada: cada item com a quantidade que chegou. Tudo ou nada.
-- Compra e itens travados: dois toques (ou duas pessoas) não recebem em dobro.
create or replace function public.confirm_material_arrival(p_po uuid, p_items jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare c uuid := public.current_company_id(); po public.purchase_orders; i public.purchase_order_items;
  x record; loc uuid; material uuid; done int := 0; note text := nullif(left(btrim(coalesce(p_note,'')),300),'');
begin
  perform public.require_table_access('stock_movements','update');
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Marque o que chegou'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'Confirme no máximo 200 itens por vez'; end if;
  select * into po from public.purchase_orders where id = p_po and company_id = c for update;
  if po.id is null then raise exception 'Compra não encontrada'; end if;
  if po.status in ('cancelado','cancelada') then raise exception 'Compra cancelada: fale com o escritório antes de guardar o material'; end if;
  select id into loc from public.stock_locations where company_id = c and active order by (lower(name) = 'estoque principal') desc, name limit 1;
  if loc is null then raise exception 'Nenhum local de estoque ativo: peça ao escritório para cadastrar'; end if;
  for x in select (e->>'id')::uuid as id, (e->>'quantity')::numeric as quantity from jsonb_array_elements(p_items) e order by 1 loop
    select * into i from public.purchase_order_items where id = x.id and purchase_order_id = po.id and company_id = c for update;
    if i.id is null then raise exception 'Item não pertence a esta compra'; end if;
    if x.quantity is null or x.quantity <= 0 then raise exception 'Informe quanto chegou de %', i.description; end if;
    if x.quantity > i.pending_quantity then
      raise exception '%: falta chegar só % (alguém pode já ter confirmado; atualize a tela)', i.description, trim_scale(i.pending_quantity);
    end if;
    if i.material_id is null then
      select id into material from public.materials where company_id = c and lower(name) = lower(btrim(i.description)) order by id limit 1;
      if material is null then
        insert into public.materials(company_id,name,unit,active) values (c, btrim(i.description), i.unit, true) returning id into material;
      end if;
      update public.purchase_order_items set material_id = material where id = i.id;
    end if;
    perform crm_private.receive_item(i.id, x.quantity, loc, null,
      concat_ws(' · ', 'Chegada confirmada na produção, compra ' || po.order_number, note));
    done := done + 1;
  end loop;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'purchase_orders', po.id, 'ARRIVAL', jsonb_build_object('itens', p_items, 'observacao', note));
  return jsonb_build_object('received', done,
    'complete', not exists(select 1 from public.purchase_order_items where purchase_order_id = po.id and pending_quantity > 0 and coalesce(status,'') not in ('cancelado','cancelada')));
end $$;
revoke all on function public.confirm_material_arrival(uuid,jsonb,text) from public, anon;
grant execute on function public.confirm_material_arrival(uuid,jsonb,text) to authenticated, service_role;

commit;
