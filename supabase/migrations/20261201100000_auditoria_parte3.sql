-- Auditoria geral de 30/11/2026, parte 3 (pendências restantes). Pode ser rodada mais de uma vez.
begin;
set local client_min_messages = warning;

-- M14. Baixa e conta de recebimento na mesma transação.
CREATE OR REPLACE FUNCTION public.register_payment_with_supplier_credit(p_entry_id uuid, p_amount numeric, p_paid_at date, p_method text, p_notes text DEFAULT NULL::text, p_interest numeric DEFAULT 0, p_discount numeric DEFAULT 0, p_installments integer DEFAULT 1, p_first_due_date date DEFAULT NULL::date, p_account uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare e public.financial_entries; adjusted numeric; open_after numeric; pay numeric; excess numeric; pid uuid;
begin
  perform public.require_table_access('payments','insert');
  perform public.require_table_access('financial_entries','update');
  select * into e from public.financial_entries where id = p_entry_id and company_id = public.current_company_id() for update;
  if e.id is null then raise exception 'Lancamento nao encontrado'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Valor invalido'; end if;
  adjusted := greatest(e.total_amount - e.interest_amount + e.discount_amount + coalesce(p_interest,0) - coalesce(p_discount,0), 0);
  open_after := greatest(adjusted - e.paid_amount, 0);
  pay := least(p_amount, open_after);
  excess := round(p_amount - pay, 2);
  if excess > 0 and (e.entry_type::text <> 'pagar' or e.supplier_id is null) then
    raise exception 'Valor superior ao saldo aberto. Pagamento a mais so vira credito em conta a pagar de fornecedor';
  end if;
  if p_account is not null and not exists(select 1 from public.receiving_accounts where id = p_account and company_id = e.company_id) then
    raise exception 'Conta invalida'; end if;
  if pay > 0 then
    pid := public.register_payment_with_adjustment(p_entry_id, pay, p_paid_at, p_method, p_notes, p_interest, p_discount, p_installments, p_first_due_date);
    -- Conta de recebimento na mesma transação da baixa (antes era uma segunda chamada que podia falhar).
    if p_account is not null then perform public.set_payment_account(pid, p_account); end if;
  end if;
  if excess > 0 then
    insert into public.supplier_credits(company_id, supplier_id, amount, kind, financial_entry_id, payment_id, account_id, moved_at, notes)
      values (e.company_id, e.supplier_id, excess, 'excedente', e.id, pid, p_account, coalesce(p_paid_at, current_date),
        'Pago a mais na conta "' || left(e.description, 200) || '"');
  end if;
  return pid;
end $function$;

-- M6. Estorno de baixa com pagamento a mais devolve o valor à conta e não deixa crédito negativo.
CREATE OR REPLACE FUNCTION crm_private.supplier_credit_on_reversal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare r record; bal numeric;
begin
  if new.reversed_at is null or old.reversed_at is not null then return new; end if;
  for r in select * from public.supplier_credits where payment_id = new.id and kind in ('uso','excedente') loop
    if r.kind = 'excedente' then
      -- O pago a mais volta para a mesma conta (antes ficava como saída no caixa) e só se ainda não foi usado.
      select coalesce(sum(amount),0) into bal from public.supplier_credits where company_id = r.company_id and supplier_id = r.supplier_id;
      if bal - r.amount < 0 then
        raise exception 'O crédito deste pagamento a mais já foi usado em outra conta. Estorne aquele uso antes.';
      end if;
    end if;
    insert into public.supplier_credits(company_id, supplier_id, amount, kind, financial_entry_id, payment_id, account_id, moved_at, notes)
      -- (o estorno do pago a mais fica sem payment_id: a chave única é por pagamento + tipo)
      values (r.company_id, r.supplier_id, -r.amount, case when r.kind = 'uso' then 'estorno_uso' else 'excedente' end, r.financial_entry_id, case when r.kind = 'uso' then new.id end,
        case when r.kind = 'excedente' then r.account_id end, (now() at time zone 'America/Sao_Paulo')::date, 'Estorno da baixa')
      on conflict do nothing;
  end loop;
  return new;
end $function$;

-- M7, M11, M13. Devolução de compra: conta baixa pelo valor devolvido, total sem diferença de centavos,
-- trava do saldo do estoque.
CREATE OR REPLACE FUNCTION public.register_purchase_return(p_item_id uuid, p_quantity numeric, p_amount numeric, p_location uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare c uuid := public.current_company_id(); i public.purchase_order_items; po public.purchase_orders; e public.financial_entries;
  from_stock numeric; bal numeric; amount numeric; debt numeric := 0; credit numeric := 0; mov uuid; cred uuid; rid uuid; new_total numeric; any_received boolean; all_received boolean;
begin
  perform public.require_table_access('purchase_orders','update');
  select * into i from public.purchase_order_items where id = p_item_id and company_id = c for update;
  if i.id is null then raise exception 'Item da compra não encontrado'; end if;
  select * into po from public.purchase_orders where id = i.purchase_order_id for update;
  if po.status in ('cancelado','cancelada') then raise exception 'Compra cancelada'; end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > i.purchased_quantity then raise exception 'Quantidade inválida (comprado: %)', i.purchased_quantity; end if;
  if nullif(btrim(coalesce(p_reason,'')),'') is null then raise exception 'Informe o motivo da devolução'; end if;
  amount := round(coalesce(p_amount, p_quantity * i.unit_price), 2);
  if amount < 0 or amount > round(i.purchased_quantity * i.unit_price, 2) then raise exception 'Valor da devolução inválido'; end if;
  -- O que ainda nao chegou sai primeiro do pendente; o resto sai do estoque.
  from_stock := greatest(p_quantity - i.pending_quantity, 0);
  if from_stock > 0 then
    if i.material_id is null then raise exception 'Item sem material de estoque'; end if;
    if p_location is null then raise exception 'Informe de qual local do estoque o material sai'; end if;
    -- Uma saída por vez do mesmo material/local: duas ao mesmo tempo não deixam o saldo negativo.
    perform pg_advisory_xact_lock(hashtext('estoque:' || i.material_id::text || ':' || p_location::text));
    select balance into bal from public.v_stock_balance where id = i.material_id and location = (select name from public.stock_locations where id = p_location and company_id = c);
    if coalesce(bal,0) < from_stock then raise exception 'Saldo no estoque insuficiente (%). O material já foi usado?', coalesce(bal,0); end if;
    insert into public.stock_movements(company_id,material_id,location_id,movement_type,quantity,unit_cost,purchase_order_item_id,order_id,notes,created_by)
      values (c, i.material_id, p_location, 'saida', from_stock, i.unit_price, i.id, i.order_id, 'Devolução ao fornecedor: ' || left(btrim(p_reason),300), auth.uid()) returning id into mov;
  end if;
  update public.purchase_order_items set purchased_quantity = purchased_quantity - p_quantity, requested_quantity = greatest(requested_quantity - p_quantity, 0),
    received_quantity = received_quantity - from_stock,
    unit_price = case when purchased_quantity - p_quantity > 0 then round((purchased_quantity * unit_price - amount) / (purchased_quantity - p_quantity), 4) else unit_price end
    where id = i.id;
  -- Total da compra = total anterior menos o valor devolvido (somar os itens com o unitário arredondado
  -- deixava a compra centavos diferente da conta a pagar).
  new_total := greatest(round(po.total - amount, 2), 0);
  select bool_or(received_quantity > 0), bool_and(pending_quantity = 0) into any_received, all_received from public.purchase_order_items where purchase_order_id = po.id and purchased_quantity > 0;
  select * into e from public.financial_entries where purchase_order_id = po.id and origin = 'compra' and status <> 'cancelado' for update;
  -- Abate do que se deve; o que passar do aberto vira credito.
  if e.id is not null then debt := least(amount, e.open_amount); credit := amount - debt; else credit := 0; end if;
  update public.purchase_orders set total = new_total,
    status = case when new_total = 0 and coalesce(any_received,false) = false then status when all_received then 'recebido_completo' when any_received then 'recebido_parcial' else status end
    where id = po.id;
  if e.id is not null then
    -- A conta baixa pelo valor devolvido mesmo se já paga: o que passou vira crédito (abaixo) e o
    -- custo da compra no DRE e na obra não é contado duas vezes.
    update public.financial_entries set total_amount = greatest(e.total_amount - amount, 0),
      status = case when e.paid_amount > 0 and e.paid_amount >= greatest(e.total_amount - amount, 0) then 'pago'::public.financial_status
                    when greatest(e.total_amount - amount, 0) = 0 then 'cancelado'::public.financial_status
                    when e.paid_amount > 0 then 'parcialmente_pago'::public.financial_status else 'aguardando_pagamento'::public.financial_status end
      where id = e.id;
  end if;
  if credit > 0 then
    insert into public.supplier_credits(company_id, supplier_id, amount, kind, financial_entry_id, moved_at, notes)
      values (c, po.supplier_id, credit, 'abatimento', e.id, (now() at time zone 'America/Sao_Paulo')::date, 'Devolução na compra ' || po.order_number || ': ' || left(btrim(p_reason),200)) returning id into cred;
  end if;
  insert into public.purchase_returns(company_id,purchase_order_id,purchase_order_item_id,quantity,amount,debt_reduction,credit_amount,location_id,stock_movement_id,supplier_credit_id,reason)
    values (c, po.id, i.id, p_quantity, amount, debt, credit, case when from_stock > 0 then p_location end, mov, cred, left(btrim(p_reason),500)) returning id into rid;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,old_data,new_data)
    values (c, auth.uid(), 'purchase_orders', po.id, 'RETURN', to_jsonb(i), jsonb_build_object('quantidade', p_quantity, 'valor', amount, 'abatido', debt, 'credito', credit, 'motivo', left(btrim(p_reason),500)));
  return rid;
end $function$;

-- M13. Desfazer entrada de estoque com a mesma trava.
CREATE OR REPLACE FUNCTION public.undo_stock_receipt(p_movement_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare c uuid := public.current_company_id(); m public.stock_movements; i public.purchase_order_items; bal numeric; any_received boolean; all_received boolean;
begin
  perform public.require_table_access('purchase_order_items','update');
  perform public.require_table_access('stock_movements','insert');
  select * into m from public.stock_movements where id = p_movement_id and company_id = c for update;
  if m.id is null or m.movement_type <> 'entrada' or m.purchase_order_item_id is null then raise exception 'Entrada de compra não encontrada'; end if;
  if exists(select 1 from public.stock_movements where reverses_movement_id = m.id) then raise exception 'Esta entrada já foi desfeita'; end if;
  if nullif(btrim(coalesce(p_reason,'')),'') is null then raise exception 'Informe o motivo'; end if;
  perform pg_advisory_xact_lock(hashtext('estoque:' || m.material_id::text || ':' || m.location_id::text));
  select balance into bal from public.v_stock_balance where id = m.material_id and location = (select name from public.stock_locations where id = m.location_id);
  if coalesce(bal,0) < m.quantity then raise exception 'O material já foi usado (saldo no local: %). Não dá para desfazer a entrada inteira', coalesce(bal,0); end if;
  select * into i from public.purchase_order_items where id = m.purchase_order_item_id for update;
  insert into public.stock_movements(company_id,material_id,location_id,movement_type,quantity,unit_cost,purchase_order_item_id,order_id,notes,created_by,reverses_movement_id)
    values (c, m.material_id, m.location_id, 'saida', m.quantity, m.unit_cost, m.purchase_order_item_id, m.order_id, 'Entrada desfeita: ' || left(btrim(p_reason),300), auth.uid(), m.id);
  update public.purchase_order_items set received_quantity = greatest(received_quantity - m.quantity, 0),
    status = case when received_quantity - m.quantity <= 0 then 'comprado' else 'recebido_parcial' end where id = i.id;
  select bool_or(received_quantity > 0), bool_and(pending_quantity = 0) into any_received, all_received from public.purchase_order_items where purchase_order_id = i.purchase_order_id;
  update public.purchase_orders set status = case when all_received then 'recebido_completo' when any_received then 'recebido_parcial' else 'pedido_enviado_ao_fornecedor' end,
    received_at = case when all_received then received_at else null end
    where id = i.purchase_order_id and status not in ('cancelado','cancelada');
  if i.order_id is not null then
    update public.production_materials pm set received_quantity = greatest(pm.received_quantity - m.quantity, 0),
      status = case when pm.received_quantity - m.quantity <= 0 then 'comprado' else 'recebido_parcial' end
      from public.production_orders po where pm.production_order_id = po.id and po.order_id = i.order_id and pm.material_id = i.material_id;
    -- Producao liberada e ainda nao iniciada volta a esperar material.
    update public.production_orders po set status = 'aguardando_material'
      where po.order_id = i.order_id and po.status = 'liberado' and po.current_step <= 1
        and exists(select 1 from public.production_materials pm where pm.production_order_id = po.id and pm.required and pm.received_quantity < pm.required_quantity);
  end if;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,old_data,new_data)
    values (c, auth.uid(), 'stock_movements', m.id, 'UNDO_RECEIPT', to_jsonb(m), jsonb_build_object('motivo', left(btrim(p_reason),500)));
end $function$;

-- S8. Resumo da Lia respeita o acesso ao Atendimento e os números de WhatsApp da pessoa.
CREATE OR REPLACE FUNCTION public.lia_status_center()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_company uuid := public.current_company_id();
  v_inicio timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v jsonb;
begin
  if auth.uid() is null or v_company is null then raise exception 'Sessão expirada.'; end if;
  if not public.has_table_access('conversations','select') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  select jsonb_build_object('ativa', c.active, 'modo', c.lia_mode, 'limite_diario', c.lia_daily_limit, 'horario', c.lia_hours)
    into v from public.ai_agent_config c where c.company_id = v_company;
  v := coalesce(v, jsonb_build_object('ativa', false, 'modo', 'automatica', 'limite_diario', 200, 'horario', null));
  return v || jsonb_build_object(
    'hoje', (select coalesce(jsonb_object_agg(decisao, n), '{}'::jsonb) from (
      select decisao, count(*) n from public.ai_decisions where company_id = v_company and created_at >= v_inicio group by decisao) x),
    'sugestoes', (select coalesce(jsonb_agg(jsonb_build_object('conversa', s.id, 'contato', coalesce(nullif(s.contact_name, ''), s.phone), 'texto', left(s.ai_suggestion, 200), 'desde', s.ai_suggestion_at) order by s.ai_suggestion_at), '[]'::jsonb) from (
      select id, contact_name, phone, ai_suggestion, ai_suggestion_at from public.conversations
      where company_id = v_company and ai_suggestion is not null
        and (channel_id is null or channel_id = any(public.my_whatsapp_channels())) order by ai_suggestion_at limit 20) s),
    'aguardando_equipe', (select count(*) from public.conversations
      where company_id = v_company and unread_count > 0 and ai_paused and archived_at is null and coalesce(status, 'aberta') <> 'resolvida'),
    'falhas_24h', (select coalesce(jsonb_agg(jsonb_build_object('motivo', f.motivo, 'quando', f.created_at) order by f.created_at desc), '[]'::jsonb) from (
      select motivo, created_at from public.ai_decisions
      where company_id = v_company and decisao = 'falhou' and created_at >= now() - interval '24 hours' order by created_at desc limit 5) f)
  );
end $function$;

-- S4. Permissões por empresa: a matriz global (permissions) vira o padrão e cada empresa guarda as
-- próprias mudanças em company_permissions. Antes o administrador de uma empresa mudava as
-- permissões de todas.
create table if not exists public.company_permissions (
  company_id uuid not null references public.companies(id) on delete cascade,
  role public.app_role not null,
  resource text not null,
  can_view boolean not null default false,
  can_create boolean not null default false,
  can_update boolean not null default false,
  can_delete boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  primary key (company_id, role, resource)
);
create index if not exists company_permissions_updated_by_idx on public.company_permissions(updated_by);
alter table public.company_permissions enable row level security;
drop policy if exists company_permissions_select on public.company_permissions;
drop policy if exists company_permissions_write on public.company_permissions;
create policy company_permissions_select on public.company_permissions for select
  using (company_id = (select public.current_company_id()));
create policy company_permissions_write on public.company_permissions for all
  using (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador']::public.app_role[])))
  with check (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador']::public.app_role[])));
grant select, insert, update on public.company_permissions to authenticated;
drop policy if exists permissions_admin_update on public.permissions;

create or replace function public.has_table_access(resource text, action text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare allowed boolean;
begin
  if auth.uid() is null then return false; end if;
  if public.has_role(array['administrador','gerente']::public.app_role[]) then return true; end if;
  if $1 = any(array['payments','commissions','receiving_accounts','bank_reconciliation','financial_recurrences','financial_exports','financial_payroll']) then
    select bool_or(coalesce(cp.can_view, p.can_view)) into allowed
      from public.permissions p join public.user_roles ur on ur.role = p.role
      left join public.company_permissions cp on cp.company_id = ur.company_id and cp.role = p.role and cp.resource = p.resource
     where ur.profile_id = auth.uid() and p.resource = 'financial_entries';
    if not coalesce(allowed, false) then return false; end if;
  end if;
  select bool_or(case $2 when 'select' then coalesce(cp.can_view, p.can_view) when 'insert' then coalesce(cp.can_create, p.can_create)
                         when 'update' then coalesce(cp.can_update, p.can_update) when 'delete' then coalesce(cp.can_delete, p.can_delete) else false end)
    into allowed
    from public.permissions p join public.user_roles ur on ur.role = p.role
    left join public.company_permissions cp on cp.company_id = ur.company_id and cp.role = p.role and cp.resource = p.resource
   where ur.profile_id = auth.uid() and p.resource = $1;
  return coalesce(allowed, false);
end $$;

commit;
