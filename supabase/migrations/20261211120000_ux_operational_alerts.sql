-- UX: eventos de produção persistidos na mesma transação; envio pelo agendador existente.
begin;

create table if not exists public.production_whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid not null references public.orders(id) on delete cascade,
  phase smallint not null check (phase in (1,2)),
  event text not null check (event in ('ready_fold','ready_delivery')),
  phone text not null check (phone ~ '^[0-9]{12,15}$'),
  message text not null,
  state text not null default 'pending' check (state in ('pending','sending','sent','unknown','failed','cancelled')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_id text,
  last_error text,
  created_at timestamptz not null default now(),
  unique (order_id, phase, event, phone)
);
alter table public.production_whatsapp_outbox enable row level security;
revoke all on public.production_whatsapp_outbox from public, anon, authenticated;
grant select, insert, update on public.production_whatsapp_outbox to service_role;
create index if not exists production_whatsapp_pending on public.production_whatsapp_outbox(available_at) where state='pending';
create index if not exists production_whatsapp_claimed on public.production_whatsapp_outbox(claimed_at) where state='sending';

create or replace function crm_private.enqueue_production_whatsapp(p_order uuid, p_phase smallint, p_event text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; split boolean; pickup boolean; heading text; suffix text;
begin
  select * into o from public.orders where id=p_order;
  if not found or o.operational_status in ('cancelado','finalizado') then return; end if;
  select s.split_phases,s.pickup into split,pickup from public.factory_sheets s where s.order_id=o.id and s.company_id=o.company_id;
  if p_event='ready_fold' then heading:='Pronto para dobrar';
  elsif p_event='ready_delivery' then
    heading:=case when coalesce(pickup,false) then 'Pronto para retirada' else 'Pronto para agendar instalação' end;
  else return; end if;
  suffix:=case when coalesce(split,false) then ' · Fase ' || p_phase else '' end;
  insert into public.production_whatsapp_outbox(company_id,order_id,phase,event,phone,message)
  select o.company_id,o.id,p_phase,p_event,p.phone,
    'Produção — ' || heading || suffix || E'\nPedido: ' || o.order_number
  from public.os_alert_phones p
  where p.company_id=o.company_id and p.active
  on conflict (order_id,phase,event,phone) do nothing;
end $$;
revoke all on function crm_private.enqueue_production_whatsapp(uuid,smallint,text) from public,anon,authenticated;

create or replace function crm_private.production_whatsapp_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.order_id is null or new.status='cancelado' or old.current_step is null or new.current_step is null then return new; end if;
  if new.flow_type='esquadrias' then
    if old.current_step=9 and new.current_step=10 then
      perform crm_private.enqueue_production_whatsapp(new.order_id,1::smallint,'ready_delivery');
    end if;
  else
    -- A OS por QR pode sincronizar diretamente para 3 quando a dobra já foi conferida.
    -- Nesse caso não anunciar "pronto para dobrar".
    if old.current_step=2 and new.current_step=3 and not exists (
      select 1 from public.factory_progress p where p.order_id=new.order_id and p.phase=1 and p.checked_at is not null
    ) then
      perform crm_private.enqueue_production_whatsapp(new.order_id,1::smallint,'ready_fold');
    elsif old.current_step in (3,4) and new.current_step=5 then
      perform crm_private.enqueue_production_whatsapp(new.order_id,1::smallint,'ready_delivery');
    end if;
  end if;
  return new;
end $$;
revoke all on function crm_private.production_whatsapp_changed() from public,anon,authenticated;
drop trigger if exists production_whatsapp_changed on public.production_orders;
create trigger production_whatsapp_changed after update of current_step on public.production_orders
for each row execute function crm_private.production_whatsapp_changed();

create or replace function crm_private.factory_whatsapp_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.finished_at is null and new.finished_at is not null then
    perform crm_private.enqueue_production_whatsapp(new.order_id,new.phase,'ready_delivery');
  end if;
  return new;
end $$;
revoke all on function crm_private.factory_whatsapp_changed() from public,anon,authenticated;
drop trigger if exists factory_whatsapp_changed on public.factory_progress;
create trigger factory_whatsapp_changed after update of finished_at on public.factory_progress
for each row execute function crm_private.factory_whatsapp_changed();

-- Eventos automáticos originados por um funcionário autenticado também registram autoria.
-- Não atribuir falsamente operações anônimas de QR, cron ou registros históricos.
create or replace function crm_private.checklist_completion_actor()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor uuid := auth.uid();
begin
  if new.status='concluido' and old.status is distinct from new.status and actor is not null
    and exists(select 1 from public.profiles p where p.id=actor and p.company_id=new.company_id and p.status='ativo') then
    new.completed_by:=coalesce(new.completed_by,actor);
    new.responsible_id:=coalesce(new.responsible_id,actor);
  end if;
  return new;
end $$;
revoke all on function crm_private.checklist_completion_actor() from public,anon,authenticated;
drop trigger if exists checklist_completion_actor on public.order_checklist_items;
create trigger checklist_completion_actor before update of status on public.order_checklist_items
for each row execute function crm_private.checklist_completion_actor();

commit;
