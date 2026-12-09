-- Retirada na empresa: uma única fonte (o tipo de venda do pedido) em vez de três (nota do orçamento, ficha da OS e tipo).
-- Orçamento de calhas pela tabela de retirada vira o tipo "Calhas para retirada" (sem instalação, com produção).
-- A ficha da OS (Entrega: retirada) e o tipo do pedido passam a andar juntos. Pode ser rodada mais de uma vez.
begin;
set local client_min_messages = warning;

-- Tipo de venda "Calhas para retirada" (e o modelo de checklist dele) por empresa; criado sob demanda.
create or replace function crm_private.calhas_type(p_company uuid, p_pickup boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare id uuid; tpl uuid; n integer := 0; t text;
begin
  if not p_pickup then
    select x.id into id from public.sale_types x where x.company_id = p_company and x.name = 'Calhas instaladas' limit 1;
    return id;
  end if;
  select x.id into id from public.sale_types x where x.company_id = p_company and x.name = 'Calhas para retirada' limit 1;
  if id is not null then return id; end if;
  -- Só cria onde a empresa já vende calhas instaladas.
  if not exists(select 1 from public.sale_types x where x.company_id = p_company and x.name = 'Calhas instaladas') then return null; end if;
  insert into public.sale_types(company_id, name, requires_purchase, requires_production, requires_installation)
    values (p_company, 'Calhas para retirada', true, true, false) returning sale_types.id into id;
  insert into public.checklist_templates(company_id, sale_type_id, name, is_default)
    values (p_company, id, 'Checklist - Calhas para retirada', true) returning checklist_templates.id into tpl;
  foreach t in array array['Orçamento aprovado','Entrada recebida','Medidas conferidas','Chapa separada','Calhas dobradas','Produto retirado pelo cliente','Cobrança final','Pós-venda realizado','Pedido finalizado'] loop
    n := n + 1;
    insert into public.checklist_template_items(company_id, template_id, title, required, sort_order, due_days) values (p_company, tpl, t, true, n, n);
  end loop;
  return id;
end $$;
revoke all on function crm_private.calhas_type(uuid, boolean) from public, anon, authenticated;

-- Troca os itens de instalação pelo item de retirada (e o contrário) no checklist de um pedido ainda aberto.
create or replace function crm_private.order_swap_checklist(p_order uuid, p_pickup boolean) returns void
language plpgsql security definer set search_path = public as $$
declare ck uuid; co uuid;
begin
  select c.id, c.company_id into ck, co from public.order_checklists c where c.order_id = p_order order by c.created_at limit 1;
  if ck is null then return; end if;
  if p_pickup then
    delete from public.order_checklist_items where order_id = p_order and status <> 'concluido' and title in ('Instalação agendada','Instalação realizada');
    if not exists(select 1 from public.order_checklist_items where order_id = p_order and title = 'Produto retirado pelo cliente') then
      insert into public.order_checklist_items(company_id, checklist_id, order_id, title, due_date, required, sort_order)
        values (co, ck, p_order, 'Produto retirado pelo cliente', current_date + 6, true, 6);
    end if;
  else
    delete from public.order_checklist_items where order_id = p_order and status <> 'concluido' and title = 'Produto retirado pelo cliente';
    if not exists(select 1 from public.order_checklist_items where order_id = p_order and title = 'Instalação agendada') then
      insert into public.order_checklist_items(company_id, checklist_id, order_id, title, due_date, required, sort_order)
        values (co, ck, p_order, 'Instalação agendada', current_date + 6, true, 6);
    end if;
    if not exists(select 1 from public.order_checklist_items where order_id = p_order and title = 'Instalação realizada') then
      insert into public.order_checklist_items(company_id, checklist_id, order_id, title, due_date, required, sort_order)
        values (co, ck, p_order, 'Instalação realizada', current_date + 7, true, 7);
    end if;
  end if;
end $$;
revoke all on function crm_private.order_swap_checklist(uuid, boolean) from public, anon, authenticated;

-- Move um pedido de calhas entre os dois tipos (venda, pedido e checklist juntos).
create or replace function crm_private.order_set_pickup(p_order uuid, p_pickup boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders; target uuid; other uuid;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado') then return; end if;
  target := crm_private.calhas_type(o.company_id, p_pickup);
  other := crm_private.calhas_type(o.company_id, not p_pickup);
  if target is null or other is null or o.sale_type_id <> other then return; end if;   -- só troca entre os dois tipos de calhas
  update public.orders set sale_type_id = target where id = o.id;
  update public.sales set sale_type_id = target where id = o.sale_id;
  update public.quotes set sale_type_id = target where sale_id = o.sale_id and company_id = o.company_id and sale_type_id = other;
  perform crm_private.order_swap_checklist(o.id, p_pickup);
end $$;
revoke all on function crm_private.order_set_pickup(uuid, boolean) from public, anon, authenticated;

-- 1) Orçamento: a nota "tabela de retirada" decide o tipo (e tirar a nota devolve a "Calhas instaladas").
create or replace function crm_private.quote_pickup_type() returns trigger
language plpgsql security definer set search_path = public as $$
declare mark constant text := 'Orçamento pela tabela de retirada na empresa';
  has_mark boolean := position(mark in coalesce(new.notes, '')) > 0;
  had_mark boolean := tg_op = 'UPDATE' and position(mark in coalesce(old.notes, '')) > 0;
  inst uuid; pick uuid;
begin
  if new.sale_id is not null or new.status = 'aprovado' then return new; end if;   -- aprovado: o pedido já existe
  if not has_mark and not had_mark then return new; end if;
  inst := crm_private.calhas_type(new.company_id, false);
  if inst is null then return new; end if;
  if has_mark and new.sale_type_id = inst then
    new.sale_type_id := crm_private.calhas_type(new.company_id, true);
  elsif had_mark and not has_mark then
    pick := crm_private.calhas_type(new.company_id, true);
    if new.sale_type_id = pick then new.sale_type_id := inst; end if;
  end if;
  return new;
end $$;
revoke all on function crm_private.quote_pickup_type() from public, anon, authenticated;
drop trigger if exists quotes_pickup_type on public.quotes;
create trigger quotes_pickup_type before insert or update of notes, sale_type_id on public.quotes
  for each row execute function crm_private.quote_pickup_type();

-- 2) Ficha da OS: "Entrega: retirada" e o tipo do pedido andam juntos.
create or replace function crm_private.sheet_pickup_type() returns trigger
language plpgsql security definer set search_path = public as $$
declare o public.orders; pick uuid;
begin
  select * into o from public.orders where id = new.order_id;
  if o.id is null then return new; end if;
  pick := crm_private.calhas_type(o.company_id, true);
  if tg_op = 'INSERT' and pick is not null and o.sale_type_id = pick then new.pickup := true; return new; end if;
  if tg_op = 'INSERT' or new.pickup is distinct from old.pickup then
    perform crm_private.order_set_pickup(o.id, new.pickup);
  end if;
  return new;
end $$;
revoke all on function crm_private.sheet_pickup_type() from public, anon, authenticated;
drop trigger if exists factory_sheets_pickup_type on public.factory_sheets;
create trigger factory_sheets_pickup_type before insert or update of pickup on public.factory_sheets
  for each row execute function crm_private.sheet_pickup_type();

-- 3) Pedidos novos de retirada já nascem com a ficha da OS marcada (a ficha pode ser criada depois, ver acima).

-- 4) Resumo do pedido e checklist com os textos de retirada.
create or replace view public.v_order_overview with (security_invoker = true) as
select o.id, o.company_id, o.order_number, c.name client_name, st.name sale_type, s.total, s.paid_amount, s.open_amount, s.financial_status,
  o.operational_status, o.purchase_status, o.production_status, o.installation_status, o.next_action, o.next_action_date, o.blocked_reason,
  p.full_name current_responsible,
  case when w.pickup then case w.etapa when 'Pronto para instalar' then 'Pronto para retirada' when 'Em instalação' then 'Em retirada' when 'Instalado' then 'Retirado' when 'Instalação agendada' then 'Retirada marcada' else w.etapa end else w.etapa end as etapa,
  case w.etapa
    when 'Cancelado' then null
    when 'Finalizado' then null
    when 'Instalado' then case when s.open_amount > 0 then 'Receber o saldo e fazer o pós-venda' else 'Fazer o pós-venda e fechar o checklist' end
    when 'Produção concluída' then 'Conferir o checklist para fechar o pedido'
    when 'Definir conferência de medidas' then 'Dizer se precisa conferir medidas'
    when 'Aguardando conferência de medidas' then 'Fazer a conferência de medidas'
    when 'Medidas aguardando validação' then 'Validar as medidas alteradas'
    when 'Orçamento a revisar' then 'Revisar o orçamento com as novas medidas'
    when 'Aguardando liberação para corte' then 'Liberar para corte'
    when 'Pronto para instalar' then case when w.pickup then 'Avisar o cliente para retirar' else 'Agendar a instalação' end
    when 'Instalação agendada' then case when (w.install_at at time zone 'America/Sao_Paulo')::date < (now() at time zone 'America/Sao_Paulo')::date
      then 'Instalação atrasada: confirmar ou remarcar (' else 'Instalar em (' end || to_char(w.install_at at time zone 'America/Sao_Paulo', 'DD/MM') || ')'
    when 'Em instalação' then case when w.pickup then 'Registrar a retirada' else 'Concluir a instalação' end
    else case when w.install_at is not null then 'Instalação marcada para ' || to_char(w.install_at at time zone 'America/Sao_Paulo', 'DD/MM')
      else nullif(o.next_action, 'Executar checklist inicial') end
  end as etapa_acao
from public.orders o
join public.clients c on c.id = o.client_id
join public.sale_types st on st.id = o.sale_type_id
join public.sales s on s.id = o.sale_id
left join public.profiles p on p.id = o.current_responsible_id
left join lateral (
  select x.flow_type, x.current_step, x.status from public.production_orders x
  where x.order_id = o.id and x.status <> 'cancelado' order by x.created_at desc limit 1
) po on true
cross join lateral (select crm_private.order_install_at(o.id) as install_at) a
cross join lateral (select a.install_at, coalesce(st.requires_installation, true) = false as pickup, case
    when o.operational_status = 'cancelado' then 'Cancelado'
    when o.operational_status = 'finalizado' then 'Finalizado'
    when o.installation_status = 'concluida' or (po.flow_type <> 'esquadrias' and po.current_step = 7 and po.status <> 'finalizado') then 'Instalado'
    when po.status = 'finalizado' then 'Produção concluída'
    when o.op_stage = 'aguardando_decisao' then 'Definir conferência de medidas'
    when o.op_stage = 'aguardando_conferencia' then 'Aguardando conferência de medidas'
    when o.op_stage = 'aguardando_validacao' then 'Medidas aguardando validação'
    when o.op_stage = 'revisar_orcamento' then 'Orçamento a revisar'
    when o.op_stage = 'aguardando_liberacao_corte' then 'Aguardando liberação para corte'
    when o.installation_status = 'em_andamento' or (po.flow_type <> 'esquadrias' and po.current_step = 6) then 'Em instalação'
    when a.install_at is not null and (po.flow_type is null or (po.flow_type <> 'esquadrias' and po.current_step >= 5)) then 'Instalação agendada'
    when po.flow_type <> 'esquadrias' and po.current_step = 5 then 'Pronto para instalar'
    when po.status = 'aguardando_material' then 'Aguardando material'
    when po.flow_type = 'esquadrias' and (po.current_step > 1 or po.status = 'em_producao') then
      'Produção: ' || coalesce((array['Medição','Projeto','Corte','Usinagem','Montagem','Solda','Acabamento','Pintura','Controle de Qualidade'])[po.current_step], 'em andamento')
    when po.current_step > 1 or po.status = 'em_producao' then
      'Produção: ' || coalesce((array['Medição','Corte','Dobra','Pintura'])[po.current_step], 'em andamento')
    else 'Em aberto'
  end as etapa) w;

create or replace function crm_private.sync_order_checklist(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders; s public.sales; po record; v_titles text[] := array['Orçamento aprovado'];
  v_install boolean; v_pickup boolean;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado')
    or not exists(select 1 from public.sale_types st where st.id = o.sale_type_id and st.name ilike '%calha%') then return; end if;
  select * into s from public.sales where id = o.sale_id;
  v_pickup := exists(select 1 from public.sale_types st where st.id = o.sale_type_id and st.requires_installation = false);
  select x.flow_type, x.current_step, x.status, x.closed_by_order_from into po from public.production_orders x
    where x.order_id = o.id and x.status <> 'cancelado' and x.flow_type <> 'esquadrias' order by x.created_at desc limit 1;
  if s.paid_amount > 0 then v_titles := v_titles || array['Entrada recebida']; end if;
  if s.financial_status = 'pago' then v_titles := v_titles || array['Cobrança final','Pagamento recebido']; end if;
  if o.op_stage = 'liberado_corte' or (o.op_stage is null and po.current_step >= 2) then v_titles := v_titles || array['Medidas conferidas']; end if;
  if po.current_step >= 3 then v_titles := v_titles || array['Chapa separada']; end if;
  if po.current_step >= 4 then v_titles := v_titles || array['Calhas dobradas','Dobra realizada']; end if;
  v_install := o.installation_status = 'concluida' or coalesce(po.current_step >= 7, false);
  if v_install or o.installation_status in ('agendada','em_andamento') or coalesce(po.current_step >= 6, false)
    or exists(select 1 from public.operational_events e where e.order_id = o.id and e.event_type = 'instalacao' and e.status <> 'cancelado') then
    v_titles := v_titles || array['Instalação agendada'];
  end if;
  if v_install then v_titles := v_titles || array['Instalação realizada']; end if;
  -- Retirada na empresa: quem confirma é o registro de retirada (OS por QR), que grava a instalação como concluída.
  if v_pickup and o.installation_status = 'concluida' then v_titles := v_titles || array['Produto retirado pelo cliente']; end if;
  if po.status = 'finalizado' and po.closed_by_order_from is null then v_titles := v_titles || array['Pós-venda realizado']; end if;

  -- Sobrando nenhuma etapa obrigatória, o pedido fecharia sozinho: deixa para uma pessoa.
  if not exists(select 1 from public.order_checklist_items i where i.order_id = o.id and i.required and i.status <> 'concluido' and not (i.title = any(v_titles))) then
    return;
  end if;
  update public.order_checklist_items set status = 'concluido', completed_at = now()
    where order_id = o.id and status <> 'concluido' and title = any(v_titles);
end $$;
revoke all on function crm_private.sync_order_checklist(uuid) from public, anon, authenticated;

-- Pedido de retirada: tipo sem instalação ou ficha da OS marcada como retirada.
create or replace function crm_private.order_is_pickup(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select st.requires_installation = false from public.orders o join public.sale_types st on st.id = o.sale_type_id where o.id = p_order), false)
    or coalesce((select s.pickup from public.factory_sheets s where s.order_id = p_order), false)
$$;
revoke all on function crm_private.order_is_pickup(uuid) from public, anon;
grant execute on function crm_private.order_is_pickup(uuid) to authenticated, service_role;

-- Etapas da produção de um pedido de retirada: 5 avisar, 6 retirar (os números não mudam, só os nomes no histórico).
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
  when crm_private.order_is_pickup(po.order_id) then array['Medicao','Corte','Dobra','Pintura','Aviso de retirada','Retirada','Pos-venda']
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

-- 5) Dados que já existem: orçamentos de retirada (abertos e aprovados) passam ao tipo certo.
do $$ declare r record;
begin
  -- Antes de aprovar: troca direto no orçamento (a trava acima não age porque nada mudou na nota).
  for r in select q.id, q.company_id from public.quotes q
    where q.sale_id is null and q.status <> 'aprovado' and position('Orçamento pela tabela de retirada na empresa' in coalesce(q.notes, '')) > 0
      and q.sale_type_id = crm_private.calhas_type(q.company_id, false)
  loop
    begin update public.quotes set sale_type_id = crm_private.calhas_type(r.company_id, true) where id = r.id;
    exception when others then raise warning 'Orçamento % ficou como estava: %', r.id, sqlerrm; end;
  end loop;
  -- Já aprovados e ainda abertos: venda, pedido, orçamento e checklist.
  for r in select o.id from public.orders o join public.quotes q on q.sale_id = o.sale_id and q.company_id = o.company_id
    where o.operational_status not in ('finalizado','cancelado')
      and position('Orçamento pela tabela de retirada na empresa' in coalesce(q.notes, '')) > 0
  loop
    begin perform crm_private.order_set_pickup(r.id, true);
    exception when others then raise warning 'Pedido % ficou como estava: %', r.id, sqlerrm; end;
  end loop;
  -- Fichas de OS marcadas como retirada acertam o tipo do pedido.
  for r in select s.order_id from public.factory_sheets s where s.pickup loop
    begin perform crm_private.order_set_pickup(r.order_id, true);
    exception when others then raise warning 'Pedido % ficou como estava: %', r.order_id, sqlerrm; end;
  end loop;
  -- Pedidos de retirada na empresa que já tinham ficha de instalação: a ficha passa a retirada.
  update public.factory_sheets s set pickup = true
    from public.orders o join public.sale_types st on st.id = o.sale_type_id
    where o.id = s.order_id and st.requires_installation = false and not s.pickup;
end $$;

select crm_private.sync_order_checklist(id) from public.orders where operational_status not in ('finalizado','cancelado') order by created_at;
commit;
