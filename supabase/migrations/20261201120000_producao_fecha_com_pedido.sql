-- Produção fecha junto com o pedido (30/11/2026). Pode ser rodada mais de uma vez.
-- Antes, o checklist concluído marcava só o pedido como "finalizado" e a ordem de produção continuava
-- aberta em /producao. Reabrir uma etapa obrigatória reabre o pedido e devolve a produção ao ponto em que estava.
-- Não altera registros antigos: a correção deles é o script scripts/corrigir-producao-pedidos-finalizados.sql.
begin;
set local client_min_messages = warning;

-- Preenchida só quando a produção foi encerrada pelo fechamento do pedido (guarda o status anterior).
alter table public.production_orders add column if not exists closed_by_order_from text;
comment on column public.production_orders.closed_by_order_from is 'Status anterior, quando a produção foi encerrada junto com o pedido. Vazio nos demais casos.';

create or replace function crm_private.sync_production_with_order() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.operational_status = 'finalizado' then
    -- A etapa atual fica como está: é para onde a produção volta se o pedido for reaberto.
    update public.production_orders
       set closed_by_order_from = status, status = 'finalizado', finished_at = coalesce(finished_at, now())
     where order_id = new.id and status not in ('finalizado','cancelado');
  elsif old.operational_status = 'finalizado' and new.operational_status <> 'cancelado' then
    -- Só reabre o que foi encerrado pelo pedido: produção concluída etapa por etapa continua concluída.
    update public.production_orders
       set status = closed_by_order_from, closed_by_order_from = null, finished_at = null
     where order_id = new.id and closed_by_order_from is not null;
  end if;
  return null;
end $$;
revoke all on function crm_private.sync_production_with_order() from public,anon,authenticated;
drop trigger if exists orders_sync_production on public.orders;
create trigger orders_sync_production after update of operational_status on public.orders
  for each row when (old.operational_status is distinct from new.operational_status)
  execute function crm_private.sync_production_with_order();

-- Produção encerrada com o pedido não anda: uma tela aberta há tempo não avança nem volta etapa.
-- Mudança só de status (ex.: material recebido libera a ordem) não é barrada, para o recebimento não falhar:
-- a ordem segue encerrada e o novo status vale quando o pedido for reaberto.
create or replace function crm_private.guard_production_closed_by_order() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
  if new.current_step is distinct from old.current_step then
    raise exception 'Produção encerrada junto com o pedido. Reabra uma etapa do checklist do pedido para continuar.';
  end if;
  new.closed_by_order_from := new.status;
  new.status := old.status;
  return new;
end $$;
revoke all on function crm_private.guard_production_closed_by_order() from public,anon,authenticated;
drop trigger if exists production_closed_by_order_guard on public.production_orders;
create trigger production_closed_by_order_guard before update of status, current_step on public.production_orders
  for each row when (old.closed_by_order_from is not null and new.closed_by_order_from is not null
    and (old.status is distinct from new.status or old.current_step is distinct from new.current_step))
  execute function crm_private.guard_production_closed_by_order();

create or replace function public.check_order_completion() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.order_checklist_items where order_id=new.order_id and required and status<>'concluido') then
    update public.order_checklists set status='concluido',completed_at=now() where order_id=new.order_id;
    update public.orders set operational_status='finalizado',next_action=null,next_action_date=null where id=new.order_id;
  else
    update public.order_checklists set status='em_andamento',completed_at=null where order_id=new.order_id;
    update public.orders set operational_status='novo',next_action='Concluir etapa reaberta do checklist',next_action_date=current_date
     where id=new.order_id and operational_status='finalizado';
  end if;
  return new;
end $$;
commit;
