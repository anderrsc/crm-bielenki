-- Medições numa coisa só: a visita marcada na Agenda, a conferência de medidas do pedido
-- e a ficha de medição passam a ser o mesmo registro, que muda junto nos três lugares.

alter table public.measurements add column if not exists event_id uuid references public.operational_events(id) on delete set null;
alter table public.measurements add column if not exists check_id uuid references public.order_measure_checks(id) on delete set null;
alter table public.measurements add column if not exists service_kind text check (service_kind is null or service_kind in ('calhas','esquadrias'));
alter table public.measurements add column if not exists service_type text;
alter table public.measurements add column if not exists neighborhood text;
alter table public.measurements add column if not exists scheduled_by uuid references public.profiles(id);
alter table public.measurements add column if not exists scheduled_set_at timestamptz;
create unique index if not exists measurements_event_key on public.measurements(event_id) where event_id is not null;
create unique index if not exists measurements_check_key on public.measurements(check_id) where check_id is not null;
create index if not exists measurements_scheduled_by_idx on public.measurements(scheduled_by);

-- Quem marcou a data, e bairro/serviço preenchidos a partir do que o sistema já sabe.
create or replace function crm_private.measurement_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_type text;
begin
  if new.scheduled_at is not null and (tg_op = 'INSERT' or new.scheduled_at is distinct from old.scheduled_at) then
    new.scheduled_by := coalesce(auth.uid(), new.scheduled_by, new.created_by);
    new.scheduled_set_at := coalesce(case when tg_op = 'INSERT' then new.scheduled_set_at end, now());
  end if;
  if new.service_kind is null then
    select st.name into v_type from public.sale_types st
    where st.id = coalesce(
      (select o.sale_type_id from public.orders o where o.id = new.order_id),
      (select q.sale_type_id from public.quotes q where q.id = new.quote_id));
    new.service_kind := case when v_type ilike 'Esquadria%' then 'esquadrias' when v_type ilike 'Calha%' then 'calhas' end;
  end if;
  if new.measurement_number is null then
    new.measurement_number := public.next_number('MED', 'public.measurements', new.company_id);
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function crm_private.measurement_defaults() from public, anon, authenticated;
drop trigger if exists measurements_defaults on public.measurements;
create trigger measurements_defaults before insert or update on public.measurements
  for each row execute function crm_private.measurement_defaults();

-- Conferência de um pedido não cria oportunidade nova no pipeline: o cliente já comprou.
create or replace function public.measurement_pipeline_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_lead uuid;
begin
  if new.client_id is null or new.order_id is not null then return new; end if;
  begin
    v_lead := public.sync_client_opportunity(new.company_id, new.client_id, null, 'contato');
    if v_lead is not null and new.lead_id is null then
      update public.measurements set lead_id = v_lead where id = new.id and lead_id is null;
    end if;
  exception when others then
    raise warning 'Pipeline automático falhou para a medição %: %', new.id, sqlerrm;
  end;
  return new;
end $function$;

create or replace function crm_private.measurement_status_of_event(p text) returns text language sql immutable as $$
  select case p when 'em_andamento' then 'em_medicao' when 'concluido' then 'medicao_concluida' else p end
$$;
create or replace function crm_private.event_status_of_measurement(p text) returns text language sql immutable as $$
  select case p when 'em_medicao' then 'em_andamento' when 'em_deslocamento' then 'em_andamento' when 'medicao_concluida' then 'concluido' else p end
$$;

-- Compromisso de medição na Agenda -> medição.
create or replace function crm_private.measurement_from_event(e public.operational_events) returns void
language plpgsql security definer set search_path = public as $$
declare m uuid; v_status text := crm_private.measurement_status_of_event(e.status);
begin
  select id into m from public.measurements where event_id = e.id;
  -- Conferência de pedido: o compromisso nasce depois da pendência, que já tem a sua medição.
  if m is null and e.order_id is not null then
    select x.id into m from public.measurements x join public.order_measure_checks c on c.id = x.check_id
    where x.order_id = e.order_id and x.event_id is null and c.status in ('pendente','agendada') limit 1;
  end if;
  -- Mesma visita cadastrada nos dois lugares (mesmo cliente e horário).
  if m is null and e.client_id is not null then
    select x.id into m from public.measurements x
    where x.company_id = e.company_id and x.client_id = e.client_id and x.event_id is null and x.scheduled_at = e.starts_at limit 1;
  end if;
  if m is null then
    insert into public.measurements(company_id, client_id, quote_id, order_id, responsible_id, scheduled_at, status, address, phone, notes,
      completed_at, created_by, scheduled_by, scheduled_set_at, event_id)
    values (e.company_id, e.client_id, e.quote_id, e.order_id, e.responsible_id, e.starts_at, v_status, e.address, e.phone, e.notes,
      case when v_status = 'medicao_concluida' then e.updated_at end, e.created_by, e.created_by, e.created_at, e.id);
  else
    update public.measurements set event_id = e.id, scheduled_at = e.starts_at, status = v_status,
      responsible_id = e.responsible_id, client_id = coalesce(e.client_id, client_id), order_id = coalesce(e.order_id, order_id),
      address = coalesce(e.address, address), phone = coalesce(e.phone, phone),
      completed_at = case when v_status = 'medicao_concluida' then coalesce(completed_at, now()) end
    where id = m;
  end if;
end $$;
revoke all on function crm_private.measurement_from_event(public.operational_events) from public, anon, authenticated;

create or replace function crm_private.measurement_event_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- A mudança veio da própria medição: não devolve.
  if pg_trigger_depth() > 1 and current_setting('crm.measure_sync', true) = '1' then return null; end if;
  if new.event_type = 'medicao' then perform crm_private.measurement_from_event(new); end if;
  return null;
end $$;
revoke all on function crm_private.measurement_event_changed() from public, anon, authenticated;
drop trigger if exists operational_events_measurement on public.operational_events;
create trigger operational_events_measurement after insert or update of event_type, starts_at, status, responsible_id, client_id, order_id, address, phone
  on public.operational_events for each row execute function crm_private.measurement_event_changed();

-- Compromisso apagado: a medição correspondente não fica "agendada" para sempre.
create or replace function crm_private.measurement_event_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.measurements set status = 'cancelado', event_id = null where event_id = old.id and status <> 'medicao_concluida';
  return old;
end $$;
revoke all on function crm_private.measurement_event_removed() from public, anon, authenticated;
drop trigger if exists operational_events_measurement_removed on public.operational_events;
create trigger operational_events_measurement_removed before delete on public.operational_events
  for each row execute function crm_private.measurement_event_removed();

-- Conferência de medidas do pedido -> medição.
create or replace function crm_private.measurement_from_check(c public.order_measure_checks) returns void
language plpgsql security definer set search_path = public as $$
declare m uuid; o public.orders; v_status text;
begin
  select * into o from public.orders where id = c.order_id;
  if o.id is null then return; end if;
  select id into m from public.measurements where check_id = c.id;
  if m is null and c.agenda_event_id is not null then
    select id into m from public.measurements where event_id = c.agenda_event_id;
  end if;
  if m is null and c.status in ('pendente','agendada') then
    select id into m from public.measurements where order_id = c.order_id and check_id is null and status not in ('cancelado','medicao_concluida')
    order by created_at limit 1;
  end if;
  if m is null and c.status = 'cancelada' then return; end if;
  v_status := case c.status when 'concluida' then 'medicao_concluida' when 'cancelada' then 'cancelado' else 'agendado' end;
  if m is null then
    insert into public.measurements(company_id, client_id, order_id, responsible_id, scheduled_at, status, completed_at,
      created_by, scheduled_by, scheduled_set_at, check_id, event_id)
    values (c.company_id, o.client_id, o.id, c.responsible_id, c.scheduled_at, v_status, c.completed_at,
      c.created_by, case when c.scheduled_at is not null then c.created_by end, case when c.scheduled_at is not null then c.created_at end,
      c.id, c.agenda_event_id);
  else
    update public.measurements set check_id = c.id, event_id = coalesce(c.agenda_event_id, event_id), order_id = o.id,
      responsible_id = coalesce(c.responsible_id, responsible_id), scheduled_at = coalesce(c.scheduled_at, scheduled_at),
      -- Data/pessoa mudando não tira a visita de 'em medição' nem desfaz o que a Agenda já marcou.
      status = case when c.status in ('concluida','cancelada') then v_status else status end,
      completed_at = case when c.status = 'concluida' then coalesce(c.completed_at, now()) else completed_at end
    where id = m;
  end if;
end $$;
revoke all on function crm_private.measurement_from_check(public.order_measure_checks) from public, anon, authenticated;

create or replace function crm_private.measurement_check_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('crm.measure_sync', true) = '1' then return null; end if;
  perform crm_private.measurement_from_check(new);
  return null;
end $$;
revoke all on function crm_private.measurement_check_changed() from public, anon, authenticated;
drop trigger if exists order_measure_checks_measurement on public.order_measure_checks;
create trigger order_measure_checks_measurement after insert or update on public.order_measure_checks
  for each row execute function crm_private.measurement_check_changed();

-- Conferência em aberto só termina com o resultado informado (o pedido depende dele).
create or replace function crm_private.measurement_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() = 1 and new.status is distinct from old.status and new.status in ('medicao_concluida','cancelado')
    and exists(select 1 from public.order_measure_checks c where c.id = new.check_id and c.status in ('pendente','agendada')) then
    raise exception 'Esta medição é a conferência de um pedido: informe o resultado na ficha';
  end if;
  return new;
end $$;
revoke all on function crm_private.measurement_guard() from public, anon, authenticated;
drop trigger if exists measurements_guard on public.measurements;
create trigger measurements_guard before update of status on public.measurements
  for each row execute function crm_private.measurement_guard();

-- Mudança feita na medição -> Agenda e conferência do pedido.
create or replace function crm_private.measurement_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  perform set_config('crm.measure_sync', '1', true);
  if new.event_id is not null then
    -- Só o que mudou vai para a Agenda: campo vazio na medição não apaga o do compromisso.
    update public.operational_events set
      starts_at = case when new.scheduled_at is distinct from old.scheduled_at then coalesce(new.scheduled_at, starts_at) else starts_at end,
      status = case when new.status is distinct from old.status then crm_private.event_status_of_measurement(new.status) else status end,
      responsible_id = case when new.responsible_id is distinct from old.responsible_id then new.responsible_id else responsible_id end,
      address = case when new.address is distinct from old.address then new.address else address end,
      phone = case when new.phone is distinct from old.phone then new.phone else phone end,
      updated_at = now()
    where id = new.event_id;
  end if;
  if new.check_id is not null and new.scheduled_at is not null then
    update public.order_measure_checks set status = 'agendada', scheduled_at = new.scheduled_at, responsible_id = new.responsible_id
    where id = new.check_id and status in ('pendente','agendada');
  end if;
  perform set_config('crm.measure_sync', '', true);
  return null;
end $$;
revoke all on function crm_private.measurement_changed() from public, anon, authenticated;
drop trigger if exists measurements_sync on public.measurements;
create trigger measurements_sync after update of scheduled_at, status, responsible_id, address, phone on public.measurements
  for each row execute function crm_private.measurement_changed();

-- Agenda: a visita ligada a um compromisso aparece uma vez só (pelo compromisso).
create or replace view public.v_operational_agenda with (security_invoker = true) as
  select e.id, e.company_id, e.event_type, e.title, e.starts_at, e.ends_at, e.status, e.notes,
    coalesce(c.name, e.client_name) as client_name, coalesce(p.full_name, e.responsible_name) as responsible_name,
    'operational_events'::text as source
  from public.operational_events e
  left join public.clients c on c.id = e.client_id and c.company_id = e.company_id
  left join public.profiles p on p.id = e.responsible_id and p.company_id = e.company_id
  union all
  select m.id, m.company_id, 'medicao'::text, coalesce('Medição - ' || c.name, 'Medição técnica'), m.scheduled_at, null::timestamptz,
    m.status, m.notes, c.name, p.full_name, 'measurements'::text
  from public.measurements m
  left join public.clients c on c.id = m.client_id and c.company_id = m.company_id
  left join public.profiles p on p.id = m.responsible_id and p.company_id = m.company_id
  where m.scheduled_at is not null and m.event_id is null
  union all
  select i.id, i.company_id, 'instalacao'::text, coalesce('Instalação - Pedido ' || o.order_number, 'Instalação'), i.scheduled_at, i.completed_at,
    i.status, i.notes, c.name, p.full_name, 'installations'::text
  from public.installations i
  left join public.orders o on o.id = i.order_id and o.company_id = i.company_id
  left join public.clients c on c.id = o.client_id and c.company_id = i.company_id
  left join public.profiles p on p.id = i.responsible_id and p.company_id = i.company_id
  where i.scheduled_at is not null
  union all
  select t.id, t.company_id, 'tarefa'::text, t.title, t.due_at, null::timestamptz, t.status, t.description, null::text, p.full_name, 'tasks'::text
  from public.tasks t
  left join public.profiles p on p.id = t.assigned_to and p.company_id = t.company_id
  where t.due_at is not null;
grant select on public.v_operational_agenda to authenticated;

-- Quadro de Medições: em que ponto cada visita está.
create or replace view public.v_measurements_board with (security_invoker = true) as
  select m.id, m.company_id, m.measurement_number, m.client_id,
    coalesce(c.name, e.client_name, e.title, 'Cliente não informado') as client_name,
    coalesce(nullif(m.phone, ''), c.whatsapp, c.phone) as phone,
    coalesce(nullif(m.neighborhood, ''), c.neighborhood) as neighborhood, c.city,
    coalesce(nullif(m.address, ''), c.address) as address,
    m.scheduled_at, m.completed_at, m.status, m.service_kind, m.service_type, m.notes,
    m.responsible_id, coalesce(p.full_name, e.responsible_name) as responsible_name,
    sb.full_name as scheduled_by_name, m.scheduled_set_at, m.created_at,
    m.order_id, o.order_number, m.quote_id, m.check_id, k.status as check_status, m.event_id, e.title as event_title,
    case
      when m.status = 'cancelado' or o.operational_status in ('finalizado','cancelado') or k.status = 'cancelada' then 'encerrada'
      when m.status = 'medicao_concluida' and k.status in ('pendente','agendada') then 'feita'
      when m.status = 'medicao_concluida' and (k.id is not null or m.quote_id is not null or m.order_id is not null
        or exists(select 1 from public.quotes q where q.client_id = m.client_id and q.company_id = m.company_id
          and q.created_at >= coalesce(m.completed_at, m.scheduled_at, m.created_at))) then 'encerrada'
      when m.status = 'medicao_concluida' then 'feita'
      when m.status in ('em_deslocamento','em_medicao') then 'em_medicao'
      when m.scheduled_at is null then 'a_agendar'
      else 'agendada'
    end as stage
  from public.measurements m
  left join public.clients c on c.id = m.client_id and c.company_id = m.company_id
  left join public.operational_events e on e.id = m.event_id and e.company_id = m.company_id
  left join public.order_measure_checks k on k.id = m.check_id and k.company_id = m.company_id
  left join public.orders o on o.id = m.order_id and o.company_id = m.company_id
  left join public.profiles p on p.id = m.responsible_id and p.company_id = m.company_id
  left join public.profiles sb on sb.id = m.scheduled_by and sb.company_id = m.company_id;
revoke all on public.v_measurements_board from public, anon;
grant select on public.v_measurements_board to authenticated;

-- Fotos do local.
create table if not exists public.measurement_photos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id() references public.companies(id),
  measurement_id uuid not null references public.measurements(id) on delete cascade,
  file_path text not null unique,
  original_name text not null,
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists measurement_photos_measurement_idx on public.measurement_photos(measurement_id, created_at);
create index if not exists measurement_photos_company_idx on public.measurement_photos(company_id);
create index if not exists measurement_photos_created_by_idx on public.measurement_photos(created_by);
alter table public.measurement_photos enable row level security;
revoke all on public.measurement_photos from public, anon;
grant select, insert, delete on public.measurement_photos to authenticated;
drop policy if exists measurement_photos_select on public.measurement_photos;
create policy measurement_photos_select on public.measurement_photos for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('measurements','select')));
drop policy if exists measurement_photos_insert on public.measurement_photos;
create policy measurement_photos_insert on public.measurement_photos for insert to authenticated
  with check (company_id = (select public.current_company_id()) and (select public.has_table_access('measurements','update'))
    and exists(select 1 from public.measurements m where m.id = measurement_id and m.company_id = (select public.current_company_id())));
drop policy if exists measurement_photos_delete on public.measurement_photos;
create policy measurement_photos_delete on public.measurement_photos for delete to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('measurements','update')));

insert into storage.buckets(id,name,public,file_size_limit) values('measurement-photos','measurement-photos',false,10485760)
  on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit;
drop policy if exists measurement_photo_storage_read on storage.objects;
create policy measurement_photo_storage_read on storage.objects for select to authenticated
  using(bucket_id='measurement-photos' and (storage.foldername(name))[1]=(select public.current_company_id())::text and public.has_table_access('measurements','select'));
drop policy if exists measurement_photo_storage_add on storage.objects;
create policy measurement_photo_storage_add on storage.objects for insert to authenticated
  with check(bucket_id='measurement-photos' and (storage.foldername(name))[1]=(select public.current_company_id())::text and public.has_table_access('measurements','update'));
drop policy if exists measurement_photo_storage_remove on storage.objects;
create policy measurement_photo_storage_remove on storage.objects for delete to authenticated
  using(bucket_id='measurement-photos' and (storage.foldername(name))[1]=(select public.current_company_id())::text and public.has_table_access('measurements','update'));

-- Junta o que já existe: conferências em aberto e visitas ainda não encerradas da Agenda.
alter table public.measurements disable trigger measurements_pipeline_sync;
update public.measurements set scheduled_by = created_by, scheduled_set_at = created_at where scheduled_at is not null and scheduled_by is null;
select crm_private.measurement_from_check(c) from public.order_measure_checks c where c.status in ('pendente','agendada') order by c.created_at;
-- Compromisso já encerrado fica de fora: se a conferência dele segue em aberto, a medição
-- criada acima continua pendente até alguém informar o resultado.
select crm_private.measurement_from_event(e) from public.operational_events e
  where e.event_type = 'medicao' and e.status not in ('concluido','cancelado')
  order by e.created_at;
alter table public.measurements enable trigger measurements_pipeline_sync;
