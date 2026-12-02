-- Pedido sem nada para pintar nao para na etapa "Pintura": ao concluir a Dobra a producao
-- de calhas pula direto para o Agendamento (a etapa fica registrada como "sem pintura").
create or replace function crm_private.production_needs_paint(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select crm_private.os_needs_paint(p_order, 1::smallint)
    or (coalesce((select split_phases from public.factory_sheets where order_id = p_order), false) and crm_private.os_needs_paint(p_order, 2::smallint))
$$;
revoke all on function crm_private.production_needs_paint(uuid) from public, anon, authenticated;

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
  if exists (select 1 from public.production_materials pm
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

-- Ordens que ja estao paradas na Pintura sem nada para pintar seguem para o Agendamento.
insert into public.production_step_logs(company_id,production_order_id,step_number,step_name,started_at,completed_at,notes)
select po.company_id,po.id,4,'Pintura',now(),now(),'Sem pintura neste pedido'
from public.production_orders po
where po.flow_type<>'esquadrias' and po.current_step=4 and po.status not in ('cancelado','finalizado')
  and po.order_id is not null and not crm_private.production_needs_paint(po.order_id)
on conflict(production_order_id,step_number) do nothing;
update public.production_orders po set current_step=5
where po.flow_type<>'esquadrias' and po.current_step=4 and po.status not in ('cancelado','finalizado')
  and po.order_id is not null and not crm_private.production_needs_paint(po.order_id);