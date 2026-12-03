-- Pedidos, Produção, checklist e Instalações contando a mesma história. Pode ser rodada mais de uma vez.
-- Nada é apagado e nenhum pedido é finalizado por esta migração.
begin;
set local client_min_messages = warning;

-- Próxima data de instalação em aberto de um pedido (ficha de instalação ou compromisso na Agenda).
create or replace function crm_private.order_install_at(p_order uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select min(x.at) from (
    select e.starts_at as at from public.operational_events e
      where e.order_id = p_order and e.event_type = 'instalacao' and e.status not in ('concluido','cancelado')
    union all
    select i.scheduled_at from public.installations i
      where i.order_id = p_order and i.scheduled_at is not null and i.status not in ('concluida','cancelada')
  ) x
  -- Sem usuário é rotina do servidor (service_role); com usuário, só a própria empresa.
  where exists(select 1 from public.orders o where o.id = p_order and (auth.uid() is null or o.company_id = public.current_company_id()))
$$;
revoke all on function crm_private.order_install_at(uuid) from public, anon;
grant usage on schema crm_private to authenticated, service_role;
grant execute on function crm_private.order_install_at(uuid) to authenticated, service_role;

-- Etapa e próxima ação calculadas do que realmente aconteceu (colunas novas no fim da visão).
create or replace view public.v_order_overview with (security_invoker = true) as
select o.id, o.company_id, o.order_number, c.name client_name, st.name sale_type, s.total, s.paid_amount, s.open_amount, s.financial_status,
  o.operational_status, o.purchase_status, o.production_status, o.installation_status, o.next_action, o.next_action_date, o.blocked_reason,
  p.full_name current_responsible,
  w.etapa,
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
    when 'Pronto para instalar' then 'Agendar a instalação'
    when 'Instalação agendada' then case when (w.install_at at time zone 'America/Sao_Paulo')::date < (now() at time zone 'America/Sao_Paulo')::date
      then 'Instalação atrasada: confirmar ou remarcar (' else 'Instalar em (' end || to_char(w.install_at at time zone 'America/Sao_Paulo', 'DD/MM') || ')'
    when 'Em instalação' then 'Concluir a instalação'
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
cross join lateral (select a.install_at, case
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

-- Checklist do pedido: marca sozinho o que o sistema já sabe que aconteceu. Só marca, nunca desmarca,
-- não mexe em pedido encerrado e nunca marca o que faria o pedido fechar sozinho.
-- Vale para pedidos de calhas; esquadrias, fachadas e portões têm fluxo próprio.
create or replace function crm_private.sync_order_checklist(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders; s public.sales; po record; v_titles text[] := array['Orçamento aprovado'];
  v_install boolean;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado')
    or not exists(select 1 from public.sale_types st where st.id = o.sale_type_id and st.name ilike '%calha%') then return; end if;
  select * into s from public.sales where id = o.sale_id;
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
  if po.status = 'finalizado' and po.closed_by_order_from is null then v_titles := v_titles || array['Pós-venda realizado']; end if;

  -- Sobrando nenhuma etapa obrigatória, o pedido fecharia sozinho: deixa para uma pessoa.
  if not exists(select 1 from public.order_checklist_items i where i.order_id = o.id and i.required and i.status <> 'concluido' and not (i.title = any(v_titles))) then
    return;
  end if;
  update public.order_checklist_items set status = 'concluido', completed_at = now()
    where order_id = o.id and status <> 'concluido' and title = any(v_titles);
end $$;
revoke all on function crm_private.sync_order_checklist(uuid) from public, anon, authenticated;

create or replace function crm_private.order_checklist_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_order uuid;
begin
  begin
    if tg_table_name = 'orders' then
      perform crm_private.sync_order_checklist(new.id);
    elsif tg_table_name = 'sales' then
      for v_order in select id from public.orders where sale_id = new.id loop perform crm_private.sync_order_checklist(v_order); end loop;
    elsif new.order_id is not null then
      perform crm_private.sync_order_checklist(new.order_id);
    end if;
  -- O registro principal (pagamento, etapa, compromisso) nunca falha por causa do checklist.
  exception when others then raise warning 'Checklist automático falhou: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function crm_private.order_checklist_changed() from public, anon, authenticated;

drop trigger if exists orders_checklist_facts on public.orders;
create trigger orders_checklist_facts after update of op_stage, installation_status on public.orders
  for each row execute function crm_private.order_checklist_changed();
drop trigger if exists production_checklist_facts on public.production_orders;
create trigger production_checklist_facts after insert or update of current_step, status on public.production_orders
  for each row execute function crm_private.order_checklist_changed();
drop trigger if exists sales_checklist_facts on public.sales;
create trigger sales_checklist_facts after update of paid_amount, financial_status on public.sales
  for each row execute function crm_private.order_checklist_changed();
drop trigger if exists events_checklist_facts on public.operational_events;
create trigger events_checklist_facts after insert or update of status, event_type, order_id on public.operational_events
  for each row when (new.event_type = 'instalacao') execute function crm_private.order_checklist_changed();

-- Todas as instalações num lugar: fichas de instalação e compromissos de instalação da Agenda.
create or replace view public.v_installation_board with (security_invoker = true) as
select i.id, i.company_id, 'instalacao'::text as origin, i.order_id, o.order_number, c.name as client_name,
  coalesce(nullif(c.whatsapp,''), c.phone) as phone,
  coalesce(nullif(i.address,''), nullif(concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(c.city,'')), '')) as address,
  i.scheduled_at, p.full_name as responsible_name, 'Instalação'::text as title,
  case when i.status = 'concluida' then 'concluida' when i.status = 'cancelada' or o.operational_status = 'cancelado' then 'cancelada'
    when o.operational_status = 'finalizado' then 'concluida' when i.status = 'em_andamento' then 'em_andamento'
    when i.scheduled_at is null then 'sem_data' else 'agendada' end as situation
from public.installations i
left join public.orders o on o.id = i.order_id and o.company_id = i.company_id
left join public.clients c on c.id = o.client_id and c.company_id = i.company_id
left join public.profiles p on p.id = i.responsible_id and p.company_id = i.company_id
union all
select e.id, e.company_id, 'agenda'::text, e.order_id, o.order_number, coalesce(c.name, e.client_name),
  coalesce(nullif(e.phone,''), nullif(c.whatsapp,''), c.phone),
  coalesce(nullif(e.address,''), nullif(concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(c.city,'')), '')),
  e.starts_at, coalesce(p.full_name, e.responsible_name), e.title,
  case e.status when 'concluido' then 'concluida' when 'cancelado' then 'cancelada' when 'em_andamento' then 'em_andamento' else 'agendada' end
from public.operational_events e
left join public.orders o on o.id = e.order_id and o.company_id = e.company_id
left join public.clients c on c.id = coalesce(e.client_id, o.client_id) and c.company_id = e.company_id
left join public.profiles p on p.id = e.responsible_id and p.company_id = e.company_id
where e.event_type = 'instalacao'
  and not exists(select 1 from public.installations i where i.company_id = e.company_id and (i.id = e.installation_id
    or (i.order_id = e.order_id and (i.scheduled_at at time zone 'America/Sao_Paulo')::date = (e.starts_at at time zone 'America/Sao_Paulo')::date)));
revoke all on public.v_installation_board from public, anon;
grant select on public.v_installation_board to authenticated;

-- Pedidos que já estão em andamento.
select crm_private.sync_order_checklist(id) from public.orders where operational_status not in ('finalizado','cancelado') order by created_at;
commit;
