-- Auditoria geral de 30/11/2026, pendências de dinheiro e operação. Pode ser rodada mais de uma vez.
begin;
set local client_min_messages = warning;

-- 1. Compra: editar (até só a observação) não apaga juros/desconto da conta a pagar nem reabre saldo.
create or replace function public.sync_purchase_payable() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.total is not distinct from new.total and old.supplier_id is not distinct from new.supplier_id then
    return new;
  end if;
  if new.total > 0 then
    insert into public.financial_entries(company_id,entry_type,origin,supplier_id,purchase_order_id,description,total_amount,due_date,status)
      values(new.company_id,'pagar','compra',new.supplier_id,new.id,'Compra '||new.order_number,new.total,coalesce(new.expected_at,current_date+30),'aguardando_pagamento')
      on conflict do nothing;
    update public.financial_entries set
        total_amount = new.total + interest_amount - discount_amount,
        supplier_id = new.supplier_id,
        status = case when status = 'cancelado' then status
                      when paid_amount >= new.total + interest_amount - discount_amount and paid_amount > 0 then 'pago'::public.financial_status
                      when paid_amount > 0 then 'parcialmente_pago'::public.financial_status
                      else status end
      where purchase_order_id = new.id and origin = 'compra';
  end if;
  return new;
end $$;

-- 2. Venda manual: idem.
CREATE OR REPLACE FUNCTION public.update_manual_sale(p_id uuid, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare c uuid := public.current_company_id(); s public.sales; e public.financial_entries; item jsonb; it public.sale_items; new_total numeric;
  client uuid := nullif(p_payload->>'client_id','')::uuid; before jsonb; changed boolean := false;
begin
  perform public.require_table_access('sales','update');
  select * into s from public.sales where id = p_id and company_id = c for update;
  if s.id is null then raise exception 'Venda não encontrada'; end if;
  if exists(select 1 from public.quotes where sale_id = s.id) then raise exception 'Esta venda veio de um orçamento. Para corrigir, reverta a aprovação no orçamento'; end if;
  if s.operational_status = 'cancelado' then raise exception 'Venda cancelada não pode ser editada'; end if;
  if client is not null and not exists(select 1 from public.clients where id = client and company_id = c) then raise exception 'Cliente inválido'; end if;
  select jsonb_build_object('venda', to_jsonb(s), 'itens', coalesce(jsonb_agg(to_jsonb(i)), '[]')) into before from public.sale_items i where i.sale_id = s.id;
  if jsonb_typeof(p_payload->'items') = 'array' then
    for item in select * from jsonb_array_elements(p_payload->'items') loop
      select * into it from public.sale_items where id = (item->>'id')::uuid and sale_id = s.id for update;
      if it.id is null then raise exception 'Item inválido'; end if;
      if (item->>'quantity')::numeric <= 0 or (item->>'unit_price')::numeric < 0 then raise exception 'Quantidade ou valor inválido'; end if;
      if (item->>'quantity')::numeric <> it.quantity or (item->>'unit_price')::numeric <> it.unit_price then changed := true; end if;
      update public.sale_items set description = coalesce(nullif(btrim(item->>'description'),''), description), quantity = (item->>'quantity')::numeric, unit_price = (item->>'unit_price')::numeric where id = it.id;
    end loop;
  end if;
  -- O total so e recalculado quando quantidade/valor dos itens mudou.
  if changed then
    select round(coalesce(sum(total),0),2) into new_total from public.sale_items where sale_id = s.id;
    if new_total <= 0 then raise exception 'A venda precisa ter valor'; end if;
  else new_total := s.total; end if;
  -- Juros e desconto dados na baixa continuam valendo sobre o novo total.
  select * into e from public.financial_entries where sale_id = s.id and entry_type = 'receber' and status <> 'cancelado' order by created_at limit 1 for update;
  if new_total + coalesce(e.interest_amount, 0) - coalesce(e.discount_amount, 0) < s.paid_amount then
    raise exception 'O novo total (%) é menor que o já recebido (%). Estorne o pagamento antes', new_total, s.paid_amount; end if;
  update public.sales set total = new_total, client_id = coalesce(client, client_id),
    notes = case when p_payload ? 'notes' then nullif(btrim(p_payload->>'notes'),'') else notes end,
    financial_status = case when paid_amount >= new_total then 'pago'::public.financial_status when paid_amount > 0 then 'parcialmente_pago'::public.financial_status else 'aguardando_pagamento'::public.financial_status end
    where id = s.id;
  select * into e from public.financial_entries where sale_id = s.id and entry_type = 'receber' and status <> 'cancelado' order by created_at limit 1 for update;
  if e.id is not null then
    if (select count(*) from public.financial_entries where sale_id = s.id and entry_type = 'receber' and status <> 'cancelado') > 1 then
      raise exception 'Venda com várias contas a receber: corrija cada conta no Financeiro'; end if;
    update public.financial_entries set total_amount = new_total + interest_amount - discount_amount, client_id = coalesce(client, client_id),
      due_date = case when p_payload ? 'due_date' then nullif(p_payload->>'due_date','')::date else due_date end,
      status = case when paid_amount >= new_total + interest_amount - discount_amount then 'pago'::public.financial_status when paid_amount > 0 then 'parcialmente_pago'::public.financial_status else 'aguardando_pagamento'::public.financial_status end
      where id = e.id;
  end if;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,old_data,new_data)
    values (c, auth.uid(), 'sales', s.id, 'EDIT', before, p_payload);
end $function$;

-- 3. Situação da venda segue as contas a receber dela: quitada com desconto = "pago".
create or replace function crm_private.sale_financial_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare paid numeric; open numeric; n int;
begin
  select count(*), coalesce(sum(paid_amount),0), coalesce(sum(open_amount),0) into n, paid, open
    from public.financial_entries where sale_id = new.id and entry_type = 'receber' and status <> 'cancelado';
  if n > 0 then
    new.financial_status := case when open = 0 and paid > 0 then 'pago'::public.financial_status
                                 when paid > 0 then 'parcialmente_pago'::public.financial_status
                                 else new.financial_status end;
  end if;
  return new;
end $$;
revoke all on function crm_private.sale_financial_status() from public;
drop trigger if exists sale_financial_status on public.sales;
create trigger sale_financial_status before update on public.sales
  for each row execute function crm_private.sale_financial_status();

create or replace function crm_private.entry_touches_sale() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.sale_id is not null then update public.sales set updated_at = updated_at where id = new.sale_id; end if;
  return null;
end $$;
revoke all on function crm_private.entry_touches_sale() from public;
drop trigger if exists entry_touches_sale on public.financial_entries;
create trigger entry_touches_sale after update of status, paid_amount, total_amount on public.financial_entries
  for each row when (new.sale_id is not null) execute function crm_private.entry_touches_sale();

-- 4. Instalação cancelada pela Agenda ficava "cancelado"; o resto do sistema usa "cancelada".
update public.installations set status = 'cancelada' where status::text = 'cancelado';

-- 5. Registro dos comandos financeiros da Lia (com saldos e relatórios): só quem vê o financeiro.
drop policy if exists lia_command_log_read on public.lia_command_log;
create policy lia_command_log_read on public.lia_command_log for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('financial_entries','select')));

-- 6. Reagendar serviço (arrastar no quadro) não volta o status para "visita agendada".
CREATE OR REPLACE FUNCTION public.service_schedule(p_id uuid, p_at timestamp with time zone, p_responsible uuid DEFAULT NULL::uuid, p_team text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare s public.service_orders := crm_private.service_for_update(p_id); ev uuid := s.agenda_event_id; label text; moving boolean := false;
begin
  if p_at is null then raise exception 'Informe a data da visita'; end if;
  if s.status in ('concluido','cancelado') then raise exception 'Servico encerrado nao pode ser agendado'; end if;
  if p_responsible is not null and not exists(select 1 from public.profiles where id=p_responsible and company_id=s.company_id and status='ativo') then raise exception 'Responsavel invalido'; end if;
  label := case when s.kind like 'instalacao%' then 'Instalação' when s.kind='visita_tecnica' then 'Visita técnica' else 'Manutenção' end;
  if ev is not null and exists(select 1 from public.operational_events where id=ev and status not in ('concluido','cancelado')) then
    -- Só troca data/responsável: um serviço já confirmado ou em atendimento continua como está.
    moving := true;
    update public.operational_events set starts_at=p_at, responsible_id=p_responsible, notes=nullif(btrim(coalesce(p_notes,'')),''), updated_at=now() where id=ev;
  else
    insert into public.operational_events(company_id,event_type,title,client_id,order_id,responsible_id,starts_at,address,phone,status,notes,created_by)
    select s.company_id, case when s.kind like 'instalacao%' then 'instalacao' when s.kind='visita_tecnica' then 'outro' else 'manutencao' end,
      label||' - '||s.service_number||' - '||c.name, s.client_id, s.order_id, p_responsible, p_at,
      nullif(concat_ws(', ',nullif(coalesce(s.address,c.address),''),nullif(coalesce(s.neighborhood,c.neighborhood),''),nullif(coalesce(s.city,c.city),'')),''),
      coalesce(nullif(s.phone,''),nullif(c.whatsapp,''),c.phone),'agendado',nullif(btrim(coalesce(p_notes,'')),''),auth.uid()
    from public.clients c where c.id=s.client_id returning id into ev;
  end if;
  update public.service_orders set status=case when moving then status else 'visita_agendada' end, scheduled_at=p_at, responsible_id=coalesce(p_responsible,responsible_id),
    team=coalesce(nullif(btrim(coalesce(p_team,'')),''),team), agenda_event_id=ev where id=s.id;
  perform crm_private.service_log(s,case when moving then 'REAGENDADO' else 'AGENDADO' end,jsonb_build_object('status',case when moving then s.status::text else 'visita_agendada' end,'data',p_at,'responsavel',p_responsible));
end $function$;

-- 7. Item de compra com quantidade ou preço negativo não entra nem pela API direta (zero vale:
--    devolução total). NOT VALID: vale para os novos; os registros antigos não são tocados.
alter table public.purchase_order_items drop constraint if exists purchase_order_items_valores_validos;
alter table public.purchase_order_items add constraint purchase_order_items_valores_validos
  check (purchased_quantity >= 0 and unit_price >= 0) not valid;

commit;
