-- Auditoria geral de 30/11/2026: dinheiro. Pode ser rodada mais de uma vez.
-- Conta cancelada não aceita baixa (antes "ressuscitava" o financeiro de venda cancelada) e compra
-- cancelada não recebe material (antes entrava no estoque e a compra voltava a ficar ativa sem conta a pagar).
begin;
CREATE OR REPLACE FUNCTION public.register_payment(p_entry_id uuid, p_amount numeric, p_paid_at date, p_method text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.financial_entries; pid uuid; total_paid numeric;
begin
  perform public.require_table_access('payments','insert');
  perform public.require_table_access('financial_entries','update');
  select * into e from public.financial_entries
    where id=p_entry_id and company_id=public.current_company_id() for update;
  if e.id is null then raise exception 'Lancamento nao encontrado'; end if;
  if e.status = 'cancelado' then raise exception 'Conta cancelada: não aceita pagamento'; end if;
  if p_amount is null or p_amount<=0 or p_amount>e.open_amount then
    raise exception 'Valor invalido ou superior ao saldo aberto';
  end if;
  insert into public.payments(company_id,financial_entry_id,amount,paid_at,payment_method,notes,created_by)
  values(e.company_id,e.id,p_amount,p_paid_at,p_method,p_notes,auth.uid()) returning id into pid;
  select coalesce(sum(amount),0) into total_paid from public.payments where financial_entry_id=e.id and reversed_at is null;
  update public.financial_entries set
    paid_amount=total_paid,
    paid_at=case when total_paid>=total_amount then p_paid_at else null end,
    payment_method=p_method,
    status=case when total_paid>=total_amount then 'pago'::public.financial_status else 'parcialmente_pago'::public.financial_status end
  where id=e.id;
  if e.sale_id is not null then
    update public.sales set paid_amount=total_paid,
      financial_status=case when total_paid>=total then 'pago'::public.financial_status else 'parcialmente_pago'::public.financial_status end
    where id=e.sale_id and company_id=e.company_id;
  end if;
  if e.purchase_order_id is not null then
    update public.purchase_orders set paid_amount=total_paid
    where id=e.purchase_order_id and company_id=e.company_id;
  end if;
  return pid;
end $function$;

CREATE OR REPLACE FUNCTION public.receive_purchase_item(p_item_id uuid, p_quantity numeric, p_location_id uuid, p_unit_cost numeric DEFAULT NULL::numeric, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.purchase_order_items; movement uuid; all_received boolean; prod uuid;
begin
  perform public.require_table_access('purchase_order_items','update');
  perform public.require_table_access('stock_movements','insert');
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
commit;
