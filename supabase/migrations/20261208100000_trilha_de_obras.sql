-- Trilha das obras de Esquadrias, Fachadas e Portões (03/12/2026). Pode ser rodada mais de uma vez.
-- As 13 etapas tomam o lugar do checklist desses pedidos; nenhuma etapa trava outra.
-- Pedidos em aberto entram na trilha com marca só onde há registro (financeiro, medidas, compra,
-- produção, instalação). O andamento do checklist anterior fica guardado em order_checklists.previous_items.
-- Calhas e os demais tipos de venda não mudam. Pedidos finalizados ou cancelados não mudam.
begin;
set local client_min_messages = warning;

alter table public.order_checklist_items add column if not exists stage_key text;
alter table public.order_checklist_items add column if not exists skipped boolean not null default false;
alter table public.order_checklist_items add column if not exists state_source text;
alter table public.order_checklist_items add column if not exists completed_by uuid references public.profiles(id);
alter table public.order_checklist_items add column if not exists waiting_reason text;
alter table public.order_checklist_items add column if not exists waiting_note text;
alter table public.order_checklist_items add column if not exists waiting_until date;
alter table public.order_checklist_items add column if not exists reminder_event_id uuid references public.operational_events(id) on delete set null;
create unique index if not exists order_checklist_items_stage_key on public.order_checklist_items(order_id, stage_key) where stage_key is not null;
create index if not exists order_checklist_items_completed_by_idx on public.order_checklist_items(completed_by);
create index if not exists order_checklist_items_reminder_idx on public.order_checklist_items(reminder_event_id);
alter table public.order_checklists add column if not exists previous_items jsonb;

-- Número do orçamento no WVetro: é o "número da obra" dos pedidos a fornecedores e dos contratos.
alter table public.quotes add column if not exists wvetro_number text;
alter table public.orders add column if not exists wvetro_number text;
alter table public.orders add column if not exists wvetro_previous_numbers text[] not null default '{}';

create or replace function crm_private.order_uses_trail(p_order uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select exists(select 1 from public.orders o join public.sale_types st on st.id = o.sale_type_id
    where o.id = p_order and lower(btrim(st.name)) ~ '^(esquadria|fachada|portão|portões|portao|portoes)')
$$;
revoke all on function crm_private.order_uses_trail(uuid) from public, anon, authenticated;

create or replace function crm_private.work_stages() returns table(sort integer, key text, title text)
language sql immutable set search_path=pg_catalog as $$
  values (1,'relacao_final','Relação final'), (2,'contrato','Contrato'), (3,'entrada','Pagamento de entrada'),
    (4,'materiais','Relação de materiais final'), (5,'medidas','Conferência das medidas'), (6,'compra','Compra do material'),
    (7,'conferencia_material','Conferência do material'), (8,'vidros','Pedido dos vidros'), (9,'producao','Em produção'),
    (10,'pronto_instalar','Pronto para instalar'), (11,'instalado','Instalado'), (12,'conferencia_final','Conferência final'),
    (13,'pos_venda','Pós-venda')
$$;
revoke all on function crm_private.work_stages() from public, anon, authenticated;

-- Etapas que se marcam pelos registros do sistema. A marca automática nunca desfaz o que uma pessoa
-- concluiu, pulou ou reabriu; o que ela marcou como "em andamento" ou "aguardando" só avança para concluída.
create or replace function crm_private.sync_work_stages(p_order uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.orders; paid numeric; total numeric; bought boolean; glass boolean; received boolean;
  produced boolean; producing boolean;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado') then return; end if;
  if not exists(select 1 from public.order_checklist_items where order_id = o.id and stage_key is not null) then return; end if;
  select s.paid_amount, s.total into paid, total from public.sales s where s.id = o.sale_id;
  select coalesce(bool_or(lower(coalesce(i.category,'')) not like 'vidro%'), false),
         coalesce(bool_or(lower(coalesce(i.category,'')) like 'vidro%'), false),
         coalesce(bool_or(i.received_quantity > 0 and lower(coalesce(i.category,'')) not like 'vidro%'), false)
    into bought, glass, received
    from public.purchase_order_items i join public.purchase_orders po on po.id = i.purchase_order_id
    where coalesce(i.order_id, po.order_id) = o.id and po.company_id = o.company_id
      and po.status not in ('cancelado','cancelada') and i.status not in ('cancelado','cancelada');
  select count(*) > 0 and bool_and(p.current_step > case when p.flow_type = 'esquadrias' then 9 else 7 end),
         coalesce(bool_or(p.current_step > 1 or p.started_at is not null), false)
    into produced, producing
    from public.production_orders p where p.order_id = o.id and p.status <> 'cancelado';

  with evidence(stage_key, target) as (values
    ('entrada', case when coalesce(total,0) > 0 and paid >= total * 0.5 - 0.005 then 'concluido' when coalesce(paid,0) > 0 then 'em_andamento' else 'pendente' end),
    ('medidas', case when o.op_stage in ('aguardando_liberacao_corte','liberado_corte') then 'concluido'
      when o.op_stage in ('aguardando_conferencia','aguardando_validacao','revisar_orcamento') then 'em_andamento' else 'pendente' end),
    ('compra', case when bought then 'em_andamento' else 'pendente' end),
    ('conferencia_material', case when received then 'em_andamento' else 'pendente' end),
    ('vidros', case when glass then 'em_andamento' else 'pendente' end),
    ('producao', case when produced then 'concluido' when producing then 'em_andamento' else 'pendente' end),
    ('pronto_instalar', case when produced then 'em_andamento' else 'pendente' end),
    ('instalado', case when o.installation_status = 'concluida' then 'concluido' when o.installation_status = 'em_andamento' then 'em_andamento' else 'pendente' end)
  )
  update public.order_checklist_items i set
      status = e.target::public.checklist_status,
      state_source = case when e.target = 'pendente' then null else 'auto' end,
      completed_at = case when e.target = 'concluido' then coalesce(i.completed_at, now()) end,
      completed_by = null, waiting_reason = null, waiting_note = null, waiting_until = null
    from evidence e
    where i.order_id = o.id and i.stage_key = e.stage_key and not i.skipped and i.status::text <> e.target
      and (i.state_source is distinct from 'manual' or (i.status::text in ('em_andamento','bloqueado') and e.target = 'concluido'));
end $$;
revoke all on function crm_private.sync_work_stages(uuid) from public, anon, authenticated;

create or replace function crm_private.apply_work_trail(p_order uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.orders; list uuid; previous jsonb;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado') or not crm_private.order_uses_trail(o.id) then return; end if;
  if exists(select 1 from public.order_checklist_items where order_id = o.id and stage_key is not null) then return; end if;
  select id into list from public.order_checklists where order_id = o.id;
  if list is null then
    insert into public.order_checklists(company_id, order_id) values (o.company_id, o.id) returning id into list;
  end if;
  -- Só vale guardar o checklist anterior quando alguém já mexeu nele.
  if exists(select 1 from public.order_checklist_items where order_id = o.id and (status <> 'pendente' or notes is not null)) then
    select jsonb_agg(jsonb_build_object('titulo', title, 'status', status, 'concluido_em', completed_at, 'observacao', notes) order by sort_order, title)
      into previous from public.order_checklist_items where order_id = o.id;
    update public.order_checklists set previous_items = previous where id = list;
  end if;
  delete from public.order_checklist_items where order_id = o.id;
  insert into public.order_checklist_items(company_id, checklist_id, order_id, title, sort_order, required, stage_key, category)
    select o.company_id, list, o.id, s.title, s.sort, true, s.key, 'obra' from crm_private.work_stages() s;
  update public.order_checklists set status = 'em_andamento', completed_at = null where id = list;
  perform crm_private.sync_work_stages(o.id);
end $$;
revoke all on function crm_private.apply_work_trail(uuid) from public, anon, authenticated;

-- Adiado para o fim da operação: a aprovação do orçamento já gravou o checklist do modelo e ligou o
-- orçamento à venda quando esta função roda.
create or replace function crm_private.order_work_trail() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  update public.orders o set wvetro_number = q.wvetro_number
    from public.quotes q
    where o.id = new.id and o.wvetro_number is null and q.sale_id = o.sale_id and q.company_id = o.company_id and q.wvetro_number is not null;
  perform crm_private.apply_work_trail(new.id);
  return null;
end $$;
revoke all on function crm_private.order_work_trail() from public, anon, authenticated;
drop trigger if exists orders_work_trail on public.orders;
create constraint trigger orders_work_trail after insert or update of sale_type_id on public.orders
  deferrable initially deferred for each row execute function crm_private.order_work_trail();

-- A lista "operacional" criada na entrada em produção não se soma à trilha.
create or replace function public.auto_order_checklist() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_type text;
begin
  if new.production_status = 'em_producao' and old.production_status is distinct from new.production_status
     and not crm_private.order_uses_trail(new.id) then
    select lower(coalesce(st.name, '')) into v_type from public.sale_types st where st.id = new.sale_type_id;
    if v_type like '%esquadria%' then
      perform public.create_order_checklist(new.id, 'esquadrias');
    elsif v_type like '%calha%' then
      perform public.create_order_checklist(new.id, 'calhas');
    else
      perform public.create_order_checklist(new.id, 'geral');
    end if;
  end if;
  return new;
end $function$;

create or replace function crm_private.work_sync_trigger() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare target uuid;
begin
  -- old e new só são lidos na operação em que existem.
  if tg_table_name = 'sales' then
    for target in select id from public.orders where sale_id = new.id loop perform crm_private.sync_work_stages(target); end loop;
  elsif tg_table_name = 'orders' then
    perform crm_private.sync_work_stages(new.id);
  elsif tg_table_name = 'production_orders' then
    perform crm_private.sync_work_stages(new.order_id);
  elsif tg_table_name = 'purchase_orders' then
    perform crm_private.sync_work_stages(new.order_id);
    if tg_op = 'UPDATE' then
      if old.order_id is distinct from new.order_id then perform crm_private.sync_work_stages(old.order_id); end if;
    end if;
    for target in select distinct order_id from public.purchase_order_items where purchase_order_id = new.id and order_id is distinct from new.order_id
    loop perform crm_private.sync_work_stages(target); end loop;
  else
    if tg_op <> 'DELETE' then
      perform crm_private.sync_work_stages(coalesce(new.order_id, (select order_id from public.purchase_orders where id = new.purchase_order_id)));
    end if;
    if tg_op <> 'INSERT' then
      perform crm_private.sync_work_stages(coalesce(old.order_id, (select order_id from public.purchase_orders where id = old.purchase_order_id)));
    end if;
  end if;
  return null;
end $$;
revoke all on function crm_private.work_sync_trigger() from public, anon, authenticated;

drop trigger if exists sales_work_sync on public.sales;
create trigger sales_work_sync after update of paid_amount, total on public.sales
  for each row execute function crm_private.work_sync_trigger();
drop trigger if exists orders_work_sync on public.orders;
create trigger orders_work_sync after update of op_stage, installation_status on public.orders
  for each row execute function crm_private.work_sync_trigger();
drop trigger if exists production_work_sync on public.production_orders;
create trigger production_work_sync after insert or update of current_step, status, started_at on public.production_orders
  for each row execute function crm_private.work_sync_trigger();
drop trigger if exists purchases_work_sync on public.purchase_orders;
create trigger purchases_work_sync after insert or update of order_id, status on public.purchase_orders
  for each row execute function crm_private.work_sync_trigger();
drop trigger if exists purchase_items_work_sync on public.purchase_order_items;
create trigger purchase_items_work_sync after insert or delete or update of order_id, category, received_quantity, status on public.purchase_order_items
  for each row execute function crm_private.work_sync_trigger();

-- Lembrete do "aguardando": some quando a etapa deixa de esperar, venha a mudança de onde vier.
create or replace function crm_private.work_reminder_done() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  update public.operational_events set status = 'concluido', updated_at = now()
    where id = old.reminder_event_id and status not in ('concluido','cancelado');
  return null;
end $$;
revoke all on function crm_private.work_reminder_done() from public, anon, authenticated;
drop trigger if exists work_reminder_done on public.order_checklist_items;
create trigger work_reminder_done after update of status on public.order_checklist_items
  for each row when (old.status::text = 'bloqueado' and new.status::text <> 'bloqueado' and old.reminder_event_id is not null)
  execute function crm_private.work_reminder_done();

create or replace function crm_private.refresh_work_next_action(p_order uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare i public.order_checklist_items;
begin
  -- Quem está esperando vem primeiro: é o que tem data para cobrar.
  select * into i from public.order_checklist_items
    where order_id = p_order and stage_key is not null and status::text <> 'concluido'
    order by (status::text = 'bloqueado') desc, waiting_until nulls last, sort_order limit 1;
  if i.id is null then return; end if;
  update public.orders set
      next_action = case when i.status::text = 'bloqueado' then 'Aguardando ' || case i.waiting_reason
          when 'alvenaria' then 'alvenaria' when 'cliente' then 'o cliente' when 'fornecedor' then 'o fornecedor' else 'liberação' end
        || ' (' || i.title || ')' else i.title end,
      next_action_date = i.waiting_until
    where id = p_order and operational_status not in ('finalizado','cancelado');
end $$;
revoke all on function crm_private.refresh_work_next_action(uuid) from public, anon, authenticated;

-- Marcar uma ou várias etapas. p_changes: [{"stage","action","reason","note","until"}].
-- Marcar etapa não cria lançamento financeiro, compra nem instalação.
create or replace function public.set_work_stages(p_order_id uuid, p_changes jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.orders; c jsonb; i public.order_checklist_items; act text; reason text; note text; until_date date;
  event uuid; reminder_title text; log jsonb := '[]'::jsonb;
begin
  if public.current_company_id() is null
     or not (public.has_table_access('order_checklist_items','update') or public.has_table_access('orders','update')) then
    raise exception 'Sem permissão para marcar etapas da obra' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order_id and company_id = public.current_company_id() for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  if o.operational_status = 'cancelado' then raise exception 'Pedido cancelado'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) not between 1 and 13 then
    raise exception 'Escolha ao menos uma etapa';
  end if;
  for c in select * from jsonb_array_elements(p_changes) loop
    select * into i from public.order_checklist_items where order_id = o.id and stage_key = c->>'stage' for update;
    if i.id is null then raise exception 'Etapa não encontrada neste pedido'; end if;
    act := c->>'action';
    if act is null or act not in ('concluir','pular','reabrir','andamento','aguardar') then raise exception 'Ação inválida'; end if;
    reason := null; note := null; until_date := null; event := i.reminder_event_id;
    if act = 'aguardar' then
      reason := c->>'reason';
      if reason is null or reason not in ('alvenaria','cliente','fornecedor','outro') then raise exception 'Escolha o que está sendo aguardado'; end if;
      note := nullif(left(btrim(coalesce(c->>'note','')), 300), '');
      until_date := nullif(c->>'until','')::date;
      if until_date is not null then
        reminder_title := 'Cobrar ' || o.order_number || ': ' || case reason when 'alvenaria' then 'alvenaria' when 'cliente' then 'cliente'
          when 'fornecedor' then 'fornecedor' else 'pendência' end || ' (' || i.title || ')';
        if event is not null and exists(select 1 from public.operational_events where id = event and status not in ('concluido','cancelado')) then
          update public.operational_events set title = reminder_title, starts_at = (until_date + time '08:00') at time zone 'America/Sao_Paulo',
            notes = note, updated_at = now() where id = event;
        else
          insert into public.operational_events(company_id, event_type, title, client_id, client_name, order_id, starts_at, status, notes, created_by)
            select o.company_id, 'outro', reminder_title, o.client_id, cl.name, o.id, (until_date + time '08:00') at time zone 'America/Sao_Paulo', 'agendado', note, auth.uid()
            from public.clients cl where cl.id = o.client_id
            returning id into event;
        end if;
      elsif event is not null then
        update public.operational_events set status = 'cancelado', updated_at = now() where id = event and status not in ('concluido','cancelado');
        event := null;
      end if;
    end if;
    update public.order_checklist_items set
        status = (case act when 'concluir' then 'concluido' when 'pular' then 'concluido' when 'andamento' then 'em_andamento'
          when 'aguardar' then 'bloqueado' else 'pendente' end)::public.checklist_status,
        skipped = (act = 'pular'),
        state_source = 'manual',
        completed_at = case when act in ('concluir','pular') then coalesce(case when status::text = 'concluido' then completed_at end, now()) end,
        completed_by = case when act in ('concluir','pular') then auth.uid() end,
        waiting_reason = reason, waiting_note = note, waiting_until = until_date, reminder_event_id = event
      where id = i.id;
    log := log || jsonb_build_object('etapa', i.title, 'acao', act, 'motivo', reason, 'observacao', note, 'ate', until_date);
  end loop;
  perform crm_private.refresh_work_next_action(o.id);
  perform crm_private.order_op_log(o.id, o.company_id, 'ETAPAS_OBRA', null, jsonb_build_object('mudancas', log));
end $$;
revoke all on function public.set_work_stages(uuid, jsonb) from public, anon;
grant execute on function public.set_work_stages(uuid, jsonb) to authenticated;

create or replace function public.set_wvetro_numbers(p_order_id uuid, p_number text, p_previous text[] default '{}') returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.orders; num text; older text[];
begin
  if public.current_company_id() is null or not public.has_table_access('orders','update') then
    raise exception 'Sem permissão para atualizar o pedido' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order_id and company_id = public.current_company_id() for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  num := nullif(left(btrim(coalesce(p_number,'')), 30), '');
  select coalesce(array_agg(distinct left(btrim(n), 30)), '{}') into older
    from unnest(coalesce(p_previous, '{}')) n where btrim(n) <> '' and btrim(n) is distinct from num;
  if cardinality(older) > 20 then raise exception 'Números anteriores demais'; end if;
  update public.orders set wvetro_number = num, wvetro_previous_numbers = older where id = o.id;
  update public.quotes set wvetro_number = num where sale_id = o.sale_id and company_id = o.company_id and wvetro_number is distinct from num;
  perform crm_private.order_op_log(o.id, o.company_id, 'NUMERO_WVETRO',
    jsonb_build_object('numero', o.wvetro_number, 'anteriores', to_jsonb(o.wvetro_previous_numbers)),
    jsonb_build_object('numero', num, 'anteriores', to_jsonb(older)));
end $$;
revoke all on function public.set_wvetro_numbers(uuid, text, text[]) from public, anon;
grant execute on function public.set_wvetro_numbers(uuid, text, text[]) to authenticated;

-- Fachadas e Portões passam a nascer na produção de esquadrias (a OS deles segue a mesma por enquanto).
create or replace function crm_private.production_flow_from_sale_type() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.flow_type = 'calhas' and crm_private.order_uses_trail(new.order_id) then
    new.flow_type := 'esquadrias';
  end if;
  return new;
end $$;
revoke all on function crm_private.production_flow_from_sale_type() from public, anon, authenticated;

-- Nenhuma etapa trava outra nas obras da trilha: o que segue valendo para os demais vira aviso na tela.
create or replace function crm_private.production_requires_cut_release() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.current_step > old.current_step and not crm_private.order_uses_trail(new.order_id)
     and exists(select 1 from public.orders o where o.id=new.order_id and o.op_stage is not null and o.op_stage<>'liberado_corte') then
    raise exception 'Confirme as medidas e libere o pedido para corte antes de avancar a producao';
  end if;
  return new;
end $$;
revoke all on function crm_private.production_requires_cut_release() from public,anon,authenticated;

create or replace function public.advance_production_step(p_production_order_id uuid, p_responsible_id uuid default null::uuid, p_notes text default null::text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare po public.production_orders; total_steps integer; step_name text; next_step integer;
begin
  perform public.require_table_access('production_orders','update');
  select * into po from public.production_orders
    where id=p_production_order_id and company_id=public.current_company_id() for update;
  if po.id is null then raise exception 'Ordem de producao nao encontrada'; end if;
  if po.status = 'cancelado' then raise exception 'Produção cancelada'; end if;
  if not crm_private.order_uses_trail(po.order_id) and exists (select 1 from public.production_materials pm
             where pm.production_order_id = po.id and pm.required
               and coalesce(pm.received_quantity, 0) < pm.required_quantity) then
    raise exception 'Produção bloqueada: material obrigatório ainda não recebido';
  end if;
  total_steps:=case when po.flow_type='esquadrias' then 9 else 7 end;
  if po.current_step<1 or po.current_step>total_steps then raise exception 'Fluxo de producao ja finalizado'; end if;
  if p_responsible_id is not null and not exists(
    select 1 from public.profiles where id=p_responsible_id and company_id=po.company_id and status='ativo'
  ) then raise exception 'Responsavel invalido'; end if;
  step_name:=(case when po.flow_type='esquadrias' then
    array['Medicao','Projeto','Corte','Usinagem','Montagem','Solda','Acabamento','Pintura','Controle de Qualidade']
  else array['Medicao','Corte','Dobra','Pintura','Agendamento','Instalacao','Pos-venda'] end)[po.current_step];
  insert into public.production_step_logs(
    company_id,production_order_id,step_number,step_name,started_at,completed_at,responsible_id,notes
  ) values(po.company_id,po.id,po.current_step,step_name,now(),now(),p_responsible_id,p_notes)
  on conflict(production_order_id,step_number) do update set
    step_name=excluded.step_name,completed_at=excluded.completed_at,
    responsible_id=excluded.responsible_id,notes=excluded.notes;
  next_step:=po.current_step+1;
  if po.flow_type<>'esquadrias' and next_step=4 and po.order_id is not null and not crm_private.production_needs_paint(po.order_id) then
    insert into public.production_step_logs(company_id,production_order_id,step_number,step_name,started_at,completed_at,notes)
    values(po.company_id,po.id,4,'Pintura',now(),now(),'Sem pintura neste pedido')
    on conflict(production_order_id,step_number) do nothing;
    next_step:=5;
  end if;
  update public.production_orders set current_step=next_step,
    status=case when next_step>total_steps then 'finalizado' else 'em_producao' end
  where id=po.id;
  return next_step;
end $function$;

create or replace function public.guard_installation_completion() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.status = 'concluida' and old.status is distinct from new.status and not crm_private.order_uses_trail(new.order_id) and exists (
    select 1 from public.installation_checklists
    where installation_id = new.id and required and not completed
  ) then
    raise exception 'Conclua todos os itens obrigatórios do checklist antes de finalizar a instalação';
  end if;
  return new;
end $function$;

revoke all on function public.guard_installation_completion() from public, anon, authenticated;

-- Ordens de Fachadas e Portões que ainda não andaram passam para a produção de esquadrias.
update public.production_orders po set flow_type = 'esquadrias'
where po.flow_type = 'calhas' and po.status not in ('cancelado','finalizado') and po.current_step <= 1
  and crm_private.order_uses_trail(po.order_id)
  and not exists(select 1 from public.production_step_logs l where l.production_order_id = po.id);

-- Número do WVetro dos orçamentos já importados: estava só no texto das observações.
alter table public.quotes disable trigger quotes_touch;
update public.quotes set wvetro_number = substring(notes from 'Referente à proposta nº ([0-9]{1,12})')
  where wvetro_number is null and notes ~ 'Referente à proposta nº [0-9]';
alter table public.quotes enable trigger quotes_touch;
update public.orders o set wvetro_number = q.wvetro_number from public.quotes q
  where o.wvetro_number is null and q.sale_id = o.sale_id and q.company_id = o.company_id and q.wvetro_number is not null;

-- Pedidos em aberto entram na trilha.
do $$ declare target uuid; begin
  for target in select o.id from public.orders o
    where o.operational_status not in ('finalizado','cancelado') and crm_private.order_uses_trail(o.id) order by o.created_at
  loop perform crm_private.apply_work_trail(target); end loop;
end $$;
commit;
