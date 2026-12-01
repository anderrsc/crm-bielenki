-- OS com QR code, parte 2: instalação, manutenção, retirada, fotos/vídeos e prioridade.
-- Aditiva e pode ser rodada mais de uma vez.
begin;
set local client_min_messages = warning;

-- ───────────────────────── Estrutura ─────────────────────────
-- O link e os problemas passam a valer também para manutenções (sem pedido).
alter table public.os_qr_links alter column order_id drop not null;
alter table public.os_qr_links add column if not exists service_id uuid references public.service_orders(id) on delete cascade;
alter table public.os_qr_links drop constraint if exists os_qr_links_kind_check;
alter table public.os_qr_links add constraint os_qr_links_kind_check check (kind in ('fabrica','instalacao','servico'));
alter table public.os_qr_links drop constraint if exists os_qr_links_alvo;
alter table public.os_qr_links add constraint os_qr_links_alvo check (num_nonnulls(order_id, service_id) = 1);
create unique index if not exists os_qr_links_service_active on public.os_qr_links(service_id) where revoked_at is null;

alter table public.factory_issues alter column order_id drop not null;
alter table public.factory_issues add column if not exists service_id uuid references public.service_orders(id) on delete cascade;
alter table public.factory_issues drop constraint if exists factory_issues_alvo;
alter table public.factory_issues add constraint factory_issues_alvo check (num_nonnulls(order_id, service_id) = 1);
create unique index if not exists factory_issues_service_key on public.factory_issues(service_id, client_key) where service_id is not null;

alter table public.orders add column if not exists os_priority text not null default 'normal';
alter table public.orders drop constraint if exists orders_os_priority_check;
alter table public.orders add constraint orders_os_priority_check check (os_priority in ('normal','alta','urgente'));

create table if not exists public.install_progress (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid references public.orders(id) on delete cascade,
  service_id uuid references public.service_orders(id) on delete cascade,
  phase smallint not null default 1 check (phase in (1,2)),
  checked_at timestamptz, checked_by text,
  scheduled_for timestamptz, scheduled_by text,
  started_at timestamptz, started_by text, eta timestamptz,
  done_at timestamptz, done_by text,
  failed_at timestamptz, failed_by text, fail_reason text, fail_note text,
  check (num_nonnulls(order_id, service_id) = 1)
);
create unique index if not exists install_progress_order on public.install_progress(order_id, phase) where order_id is not null;
create unique index if not exists install_progress_service on public.install_progress(service_id, phase) where service_id is not null;

create table if not exists public.install_events (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id),
  order_id uuid references public.orders(id) on delete cascade,
  service_id uuid references public.service_orders(id) on delete cascade,
  phase smallint not null default 1,
  step text not null,
  worker_name text,
  details jsonb not null default '{}'::jsonb,
  media text[] not null default '{}',
  client_key uuid unique,
  created_at timestamptz not null default now()
);
create index if not exists install_events_order on public.install_events(order_id, created_at);
create index if not exists install_events_service on public.install_events(service_id, created_at);

-- Fotos e vídeos que o escritório anexa para a equipe ver pelo QR.
create table if not exists public.os_media (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id() references public.companies(id),
  order_id uuid references public.orders(id) on delete cascade,
  service_id uuid references public.service_orders(id) on delete cascade,
  file_path text not null unique,
  original_name text not null check (length(original_name) between 1 and 200),
  content_type text not null check (content_type ~ '^(image|video)/'),
  uploaded_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(order_id, service_id) = 1)
);
create index if not exists os_media_order on public.os_media(order_id);
create index if not exists os_media_service on public.os_media(service_id);

-- "ADM": cargos de escritório (anexam fotos e liberam retirada).
create or replace function public.os_is_office() returns boolean language sql stable security invoker set search_path = public as $$
  select public.has_role(array['administrador','gerente','vendedor','atendente','financeiro']::public.app_role[])
$$;
revoke all on function public.os_is_office() from public, anon;
grant execute on function public.os_is_office() to authenticated;

-- Horários da instalação: só administrador e gerente.
do $$ declare t text; begin
  foreach t in array array['install_progress','install_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador','gerente']::public.app_role[])))$p$, t || '_select', t);
  end loop;
end $$;

drop policy if exists os_qr_links_select on public.os_qr_links;
create policy os_qr_links_select on public.os_qr_links for select to authenticated
  using (company_id = (select public.current_company_id())
    and ((order_id is not null and (select public.has_table_access('orders','select'))) or (service_id is not null and (select public.has_table_access('service_orders','select')))));
drop policy if exists factory_issues_select on public.factory_issues;
create policy factory_issues_select on public.factory_issues for select to authenticated
  using (company_id = (select public.current_company_id())
    and ((order_id is not null and (select public.has_table_access('orders','select'))) or (service_id is not null and (select public.has_table_access('service_orders','select')))));

alter table public.os_media enable row level security;
revoke all on public.os_media from public, anon, authenticated;
grant select, insert, delete on public.os_media to authenticated;
grant all on public.os_media to service_role;
drop policy if exists os_media_select on public.os_media;
create policy os_media_select on public.os_media for select to authenticated
  using (company_id = (select public.current_company_id())
    and ((order_id is not null and (select public.has_table_access('orders','select'))) or (service_id is not null and (select public.has_table_access('service_orders','select')))));
drop policy if exists os_media_insert on public.os_media;
create policy os_media_insert on public.os_media for insert to authenticated
  with check (company_id = (select public.current_company_id()) and (select public.os_is_office())
    and file_path like company_id::text || '/' || coalesce(order_id, service_id)::text || '/%'
    and (order_id is null or exists(select 1 from public.orders o where o.id = order_id and o.company_id = os_media.company_id))
    and (service_id is null or exists(select 1 from public.service_orders s where s.id = service_id and s.company_id = os_media.company_id)));
drop policy if exists os_media_delete on public.os_media;
create policy os_media_delete on public.os_media for delete to authenticated
  using (company_id = (select public.current_company_id()) and (select public.os_is_office()));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('os-media', 'os-media', false, 52428800, array['image/jpeg','image/png','image/webp','image/heic','video/mp4','video/quicktime','video/webm','video/3gpp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists os_media_files_select on storage.objects;
create policy os_media_files_select on storage.objects for select to authenticated
  using (bucket_id = 'os-media' and (storage.foldername(name))[1] = (select public.current_company_id())::text
    and ((select public.has_table_access('orders','select')) or (select public.has_table_access('service_orders','select'))));
drop policy if exists os_media_files_insert on storage.objects;
create policy os_media_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'os-media' and (storage.foldername(name))[1] = (select public.current_company_id())::text and (select public.os_is_office()));
drop policy if exists os_media_files_delete on storage.objects;
create policy os_media_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'os-media' and (storage.foldername(name))[1] = (select public.current_company_id())::text and (select public.os_is_office()));

-- ───────────────────────── Agenda só depois da fábrica ─────────────────────────
-- Pedido com a OS preenchida: instalação só é marcada depois que alguma fase ficou pronta na fábrica.
create or replace function crm_private.os_wait_factory(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.factory_sheets s where s.order_id = p_order and not s.pickup)
    and not exists(select 1 from public.factory_progress p where p.order_id = p_order and p.finished_at is not null)
$$;
revoke all on function crm_private.os_wait_factory(uuid) from public, anon, authenticated;

create or replace function crm_private.os_schedule_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare at_new text; at_old text;
begin
  if new.order_id is null or new.status in ('cancelado','cancelada','concluido','concluida') then return new; end if;
  if tg_table_name = 'operational_events' and to_jsonb(new)->>'event_type' <> 'instalacao' then return new; end if;
  at_new := coalesce(to_jsonb(new)->>'starts_at', to_jsonb(new)->>'scheduled_at');
  if tg_op = 'UPDATE' then at_old := coalesce(to_jsonb(old)->>'starts_at', to_jsonb(old)->>'scheduled_at'); end if;
  if at_new is not null and (tg_op = 'INSERT' or at_new is distinct from at_old) and crm_private.os_wait_factory(new.order_id) then
    raise exception 'A instalação só pode ser agendada depois que a fábrica finalizar as peças deste pedido';
  end if;
  return new;
end $$;
revoke all on function crm_private.os_schedule_guard() from public, anon, authenticated;
drop trigger if exists os_schedule_guard on public.operational_events;
create trigger os_schedule_guard before insert or update on public.operational_events for each row execute function crm_private.os_schedule_guard();
drop trigger if exists os_schedule_guard on public.installations;
create trigger os_schedule_guard before insert or update on public.installations for each row execute function crm_private.os_schedule_guard();

-- ───────────────────────── Vencimento na conclusão ─────────────────────────
-- Instalação concluída: só a ÚLTIMA parcela em aberto passa a vencer no dia seguinte. As demais
-- ficam como foram combinadas (antes todas iam para daqui a 3 dias).
create or replace function public.complete_installation() returns trigger
language plpgsql security definer set search_path = public as $$
declare s public.sales; e public.financial_entries; part uuid; aviso text := 'Saldo final cobrado após instalação.';
begin
  if new.status='concluida' and old.status is distinct from new.status then
    update public.orders set installation_status='concluida',next_action='Realizar pós-venda',next_action_date=current_date+3 where id=new.order_id;
    select s1.* into s from public.sales s1 join public.orders o on o.sale_id=s1.id where o.id=new.order_id;
    select * into e from public.financial_entries
      where sale_id=s.id and entry_type='receber' and open_amount>0 and status<>'cancelado'
      order by due_date desc nulls last, created_at desc, id desc limit 1 for update;
    if e.id is not null then
      select id into part from public.financial_installments
        where financial_entry_id=e.id and paid_amount<amount order by installment_number desc limit 1;
      if part is not null then
        update public.financial_installments set due_date=current_date+1, status=case when paid_amount>0 then 'parcial' else 'aberta' end where id=part;
      end if;
      -- O vencimento do lançamento só muda quando não há outra parcela em aberto antes da última.
      if not exists(select 1 from public.financial_installments where financial_entry_id=e.id and paid_amount<amount and id<>part) then
        update public.financial_entries set due_date=current_date+1,
          notes=case when coalesce(notes,'') like '%'||aviso||'%' then notes else concat_ws(E'\n',notes,aviso) end where id=e.id;
      end if;
    elsif s.open_amount>0 then
      insert into public.financial_entries(company_id,entry_type,origin,client_id,sale_id,description,total_amount,due_date)
        values(s.company_id,'receber','venda',s.client_id,s.id,'Saldo final da venda '||s.sale_number,s.open_amount,current_date+1);
    end if;
    insert into public.followups(company_id,client_id,sale_id,due_at,action,status,notes) values(s.company_id,s.client_id,s.id,now()+interval '3 days','Pós-venda da instalação','pendente','Gerado automaticamente');
  end if; return new;
end $$;

-- ───────────────────────── Links ─────────────────────────
create or replace function public.os_install_link(p_order_id uuid default null, p_service_id uuid default null, p_renew boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); t text; k text := case when p_order_id is null then 'servico' else 'instalacao' end;
begin
  if num_nonnulls(p_order_id, p_service_id) <> 1 then raise exception 'Informe o pedido ou o serviço'; end if;
  if c is null or not public.has_table_access(case when p_order_id is null then 'service_orders' else 'orders' end, case when p_renew then 'update' else 'select' end)
     or not exists(select 1 from public.orders where id = p_order_id and company_id = c union all select 1 from public.service_orders where id = p_service_id and company_id = c) then
    raise exception 'Registro não encontrado ou sem permissão' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('os-link' || coalesce(p_order_id, p_service_id)::text));
  if p_renew then update public.os_qr_links set revoked_at = now() where revoked_at is null and kind = k and (order_id = p_order_id or service_id = p_service_id); end if;
  select token into t from public.os_qr_links where revoked_at is null and kind = k and (order_id = p_order_id or service_id = p_service_id);
  if t is null then
    t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.os_qr_links(company_id, order_id, service_id, kind, token, created_by) values (c, p_order_id, p_service_id, k, t, auth.uid());
  end if;
  return t;
end $$;

create or replace function public.os_install_revoke(p_order_id uuid default null, p_service_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if num_nonnulls(p_order_id, p_service_id) <> 1 or not public.has_table_access(case when p_order_id is null then 'service_orders' else 'orders' end, 'update') then
    raise exception 'Sem permissão' using errcode = '42501'; end if;
  update public.os_qr_links set revoked_at = now() where revoked_at is null and kind <> 'fabrica' and company_id = public.current_company_id()
    and (order_id = p_order_id or service_id = p_service_id);
end $$;

-- Cancelar o link da fábrica não derruba o da instalação (cada um tem o seu botão).
create or replace function public.os_qr_revoke(p_order_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id);
begin
  update public.os_qr_links set revoked_at = now() where order_id = o.id and kind = 'fabrica' and revoked_at is null;
end $$;

-- Pedido ou serviço do link de instalação/manutenção, com as mesmas regras de validade.
create or replace function crm_private.os_job_from_token(p_token text, out company_id uuid, out order_id uuid, out service_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare l public.os_qr_links; o public.orders; s public.service_orders;
begin
  select * into l from public.os_qr_links x where x.token = p_token and x.revoked_at is null and x.kind in ('instalacao','servico');
  if l.id is null then raise exception 'LINK_INVALIDO'; end if;
  if l.order_id is not null then
    o := crm_private.os_order_from_token(p_token);
  else
    select * into s from public.service_orders v where v.id = l.service_id;
    if s.status = 'cancelado' then raise exception 'LINK_INVALIDO'; end if;
    if s.completed_at < now() - interval '7 days' then raise exception 'LINK_EXPIRADO'; end if;
  end if;
  company_id := l.company_id; order_id := l.order_id; service_id := l.service_id;
end $$;
revoke all on function crm_private.os_job_from_token(text) from public, anon, authenticated;

-- ───────────────────────── Estado (sem valores) ─────────────────────────
create or replace function crm_private.install_state(p_order uuid, p_service uuid, p_times boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  with base as (
    select o.company_id, o.order_number as number, 'pedido' as type, c.name as client, coalesce(nullif(c.whatsapp,''), c.phone) as phone,
      concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(concat_ws('/', nullif(c.city,''), nullif(c.state,'')),'')) as address,
      null::text as location_url, null::text as description, o.os_priority as priority, null::text as kind
    from public.orders o join public.clients c on c.id = o.client_id where o.id = p_order
    union all
    select v.company_id, v.service_number, 'servico', c.name, coalesce(nullif(v.phone,''), nullif(c.whatsapp,''), c.phone),
      concat_ws(', ', nullif(coalesce(nullif(v.address,''), c.address),''), nullif(coalesce(nullif(v.neighborhood,''), c.neighborhood),''), nullif(coalesce(nullif(v.city,''), c.city),'')),
      v.location_url, v.description, v.priority, v.kind
    from public.service_orders v join public.clients c on c.id = v.client_id where v.id = p_service
  ), numbers as (
    select 1::smallint as phase union all
    select 2::smallint where exists(select 1 from public.factory_sheets where order_id = p_order and split_phases)
  )
  select jsonb_build_object(
    'type', b.type, 'order_id', p_order, 'service_id', p_service, 'number', b.number, 'priority', b.priority, 'kind', b.kind, 'description', b.description,
    'client', jsonb_build_object('name', b.client, 'phone', b.phone, 'address', b.address, 'location_url', b.location_url),
    'factory', case when p_order is not null then (select (f.s - 'issues' - 'workers' - 'client' - 'missing' - 'phases')
        || jsonb_build_object('needs_paint', exists(select 1 from jsonb_array_elements(f.s->'phases') x where (x->>'needs_paint')::boolean))
        from (select crm_private.factory_state(p_order) as s) f) end,
    'phases', (select jsonb_agg(jsonb_build_object(
        'phase', n.phase,
        -- Pedido sem OS da fábrica preenchida (antigo) não depende dela.
        'ready', p_order is null or not exists(select 1 from public.factory_sheets where order_id = p_order)
          or exists(select 1 from public.factory_progress f where f.order_id = p_order and f.phase = n.phase and f.finished_at is not null),
        'checked', i.checked_at is not null, 'checked_by', i.checked_by,
        'scheduled_for', i.scheduled_for, 'scheduled_by', i.scheduled_by,
        'started', i.started_at is not null, 'started_by', i.started_by, 'eta', i.eta,
        'done', i.done_at is not null, 'done_by', i.done_by,
        'failed', i.failed_at is not null and i.done_at is null, 'failed_by', i.failed_by, 'fail_reason', i.fail_reason, 'fail_note', i.fail_note
      ) || case when p_times then jsonb_build_object('checked_at', i.checked_at, 'started_at', i.started_at, 'done_at', i.done_at, 'failed_at', i.failed_at) else '{}'::jsonb end
      order by n.phase) from numbers n left join public.install_progress i on i.phase = n.phase and (i.order_id = p_order or i.service_id = p_service)),
    'media', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.file_path, 'name', m.original_name, 'type', m.content_type) order by m.created_at)
      from public.os_media m where m.order_id = p_order or m.service_id = p_service), '[]'),
    'issues', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'description', f.description, 'worker', f.worker_name, 'resolved', f.resolved_at is not null, 'created_at', f.created_at) order by f.created_at desc)
      from public.factory_issues f where f.order_id = p_order or f.service_id = p_service), '[]'),
    'workers', coalesce((select jsonb_agg(w.name order by w.name) from public.field_workers w where w.company_id = b.company_id and w.active), '[]'),
    'company_id', b.company_id
  ) from base b
$$;
revoke all on function crm_private.install_state(uuid,uuid,boolean) from public, anon, authenticated;

create or replace function public.install_office_state(p_order_id uuid default null, p_service_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c uuid := public.current_company_id();
begin
  if num_nonnulls(p_order_id, p_service_id) <> 1 or not public.has_table_access(case when p_order_id is null then 'service_orders' else 'orders' end, 'select')
     or not exists(select 1 from public.orders where id = p_order_id and company_id = c union all select 1 from public.service_orders where id = p_service_id and company_id = c) then
    raise exception 'Registro não encontrado ou sem permissão' using errcode = '42501'; end if;
  return crm_private.install_state(p_order_id, p_service_id, public.has_role(array['administrador','gerente']::public.app_role[]));
end $$;

create or replace function public.install_qr_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare j record;
begin
  select * into j from crm_private.os_job_from_token(p_token);
  return crm_private.install_state(j.order_id, j.service_id, false);
end $$;

-- ───────────────────────── Etapas pelo QR ─────────────────────────
create or replace function crm_private.install_log(p_company uuid, p_order uuid, p_service uuid, p_phase smallint, p_step text, p_worker text, p_details jsonb default '{}', p_media text[] default '{}', p_key uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into public.install_events(company_id, order_id, service_id, phase, step, worker_name, details, media, client_key)
  values (p_company, p_order, p_service, p_phase, p_step, p_worker, coalesce(p_details,'{}'), coalesce(p_media,'{}'), p_key)
$$;
revoke all on function crm_private.install_log(uuid,uuid,uuid,smallint,text,text,jsonb,text[],uuid) from public, anon, authenticated;

-- Marca na Agenda a visita da instalação/manutenção (cria uma vez, depois só atualiza).
create or replace function crm_private.install_agenda(p_order uuid, p_service uuid, p_at timestamptz, p_status text, p_note text, p_move boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare ev uuid; s public.service_orders;
begin
  if p_service is not null then
    select * into s from public.service_orders where id = p_service for update;
    ev := s.agenda_event_id;
    if ev is not null and not exists(select 1 from public.operational_events where id = ev and status not in ('concluido','cancelado','reagendado')) then ev := null; end if;
  else
    select id into ev from public.operational_events where order_id = p_order and event_type = 'instalacao' and status not in ('concluido','cancelado','reagendado')
      order by starts_at desc limit 1;
  end if;
  if ev is not null then
    update public.operational_events set starts_at = case when p_move then coalesce(p_at, starts_at) else starts_at end, status = p_status, notes = concat_ws(E'\n', nullif(notes,''), p_note), updated_at = now() where id = ev;
  elsif p_at is not null then
    if p_service is not null then
      insert into public.operational_events(company_id, event_type, title, client_id, order_id, responsible_id, starts_at, address, phone, status, notes)
      select s.company_id, case when s.kind like 'instalacao%' then 'instalacao' when s.kind = 'visita_tecnica' then 'outro' else 'manutencao' end,
        case when s.kind like 'instalacao%' then 'Instalação' when s.kind = 'visita_tecnica' then 'Visita técnica' else 'Manutenção' end || ' - ' || s.service_number || ' - ' || c.name,
        s.client_id, s.order_id, s.responsible_id, p_at,
        nullif(concat_ws(', ', nullif(coalesce(s.address, c.address),''), nullif(coalesce(s.city, c.city),'')),''), coalesce(nullif(s.phone,''), nullif(c.whatsapp,''), c.phone), p_status, p_note
      from public.clients c where c.id = s.client_id returning id into ev;
    else
      insert into public.operational_events(company_id, event_type, title, client_id, order_id, starts_at, address, phone, status, notes)
      select o.company_id, 'instalacao', 'Instalação - ' || o.order_number || ' - ' || c.name, o.client_id, o.id, p_at,
        nullif(concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(c.city,'')),''), coalesce(nullif(c.whatsapp,''), c.phone), p_status, p_note
      from public.orders o join public.clients c on c.id = o.client_id where o.id = p_order returning id into ev;
    end if;
  end if;
  if p_service is not null and ev is not null then
    update public.service_orders set agenda_event_id = ev, scheduled_at = coalesce(p_at, scheduled_at) where id = p_service;
  end if;
end $$;
revoke all on function crm_private.install_agenda(uuid,uuid,timestamptz,text,text,boolean) from public, anon, authenticated;

-- Última fase instalada: registra a instalação no módulo que já existe (checklist, financeiro e pós-venda).
create or replace function crm_private.install_finish_order(p_order uuid, p_worker text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders; i uuid;
begin
  select * into o from public.orders where id = p_order for update;
  select id into i from public.installations where order_id = o.id and status not in ('cancelada','concluida') order by created_at desc limit 1;
  if i is null and not exists(select 1 from public.installations where order_id = o.id and status = 'concluida') then
    insert into public.installations(company_id, order_id, status, notes) values (o.company_id, o.id, 'em_andamento', 'Registrada pelo QR da OS') returning id into i;
  end if;
  if i is not null then
    update public.installation_checklists set completed = true, completed_at = now(), notes = concat_ws(E'\n', nullif(notes,''), 'Concluído pelo QR por ' || p_worker), updated_at = now()
      where installation_id = i and not completed;
    update public.installations set status = 'concluida', completed_at = coalesce(completed_at, now()) where id = i and status <> 'concluida';
  end if;
  update public.orders set installation_status = 'concluida', updated_at = now() where id = o.id and installation_status <> 'concluida';
  perform crm_private.factory_sync_production(o.id, 7);
end $$;
revoke all on function crm_private.install_finish_order(uuid,text) from public, anon, authenticated;

create or replace function public.install_qr_step(p_token text, p_step text, p_phase int, p_worker text, p_key uuid,
  p_checks text[] default '{}', p_at timestamptz default null, p_reason text default null, p_note text default null, p_media text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare j record; who text; p public.install_progress; s public.service_orders; st jsonb; ph jsonb; required text[];
  d text := nullif(left(btrim(coalesce(p_note,'')), 800), ''); final boolean := false; waiting_office boolean := false; entry uuid; amount numeric(14,2);
  reasons text[] := array['Chuva','Falta de peça','Cliente ausente','Ajuste de medida','Outro'];
begin
  select * into j from crm_private.os_job_from_token(p_token);
  who := crm_private.worker_name(j.company_id, p_worker);
  if p_key is null then raise exception 'Envio inválido'; end if;
  -- Um toque de cada vez por pedido/serviço; o reenvio do celular não repete a etapa.
  perform pg_advisory_xact_lock(hashtext('os-job' || coalesce(j.order_id, j.service_id)::text));
  if exists(select 1 from public.install_events where client_key = p_key) then return jsonb_build_object('repeated', true); end if;
  if j.order_id is not null and coalesce((select pickup from public.factory_sheets where order_id = j.order_id), false) then
    raise exception 'Este pedido é para retirada na empresa'; end if;
  st := crm_private.install_state(j.order_id, j.service_id, false);
  select x into ph from jsonb_array_elements(st->'phases') x where (x->>'phase')::int = p_phase;
  if ph is null then raise exception 'Fase inválida'; end if;
  if (ph->>'done')::boolean then return jsonb_build_object('repeated', true); end if;
  if not (ph->>'ready')::boolean then raise exception 'A fábrica ainda não finalizou as peças'; end if;
  if exists(select 1 from unnest(coalesce(p_media,'{}')) m where m not like j.company_id || '/' || coalesce(j.order_id, j.service_id) || '/campo/%') or cardinality(coalesce(p_media,'{}')) > 6 then
    raise exception 'Arquivo inválido'; end if;
  if j.service_id is not null then
    perform set_config('crm.service_rpc','1',true);
    select * into s from public.service_orders where id = j.service_id for update;
    if s.status = 'concluido' then return jsonb_build_object('repeated', true); end if;
  end if;

  insert into public.install_progress(company_id, order_id, service_id, phase)
  select j.company_id, j.order_id, j.service_id, p_phase
  where not exists(select 1 from public.install_progress where phase = p_phase and (order_id = j.order_id or service_id = j.service_id));
  select * into p from public.install_progress where phase = p_phase and (order_id = j.order_id or service_id = j.service_id) for update;

  if p_step = 'conferido' then
    required := case when j.order_id is not null then array['pecas','dobradas','conferencia','materiais','ferramentas'] else array['materiais','ferramentas'] end;
    if not required <@ coalesce(p_checks,'{}') then raise exception 'Marque todos os itens da conferência'; end if;
    update public.install_progress set checked_at = now(), checked_by = who where id = p.id;
  elsif p_step = 'agendar' then
    if p_at is null or p_at < now() - interval '1 hour' or p_at > now() + interval '1 year' then raise exception 'Informe um dia e horário a partir de agora'; end if;
    update public.install_progress set scheduled_for = p_at, scheduled_by = who, started_at = null, started_by = null, eta = null where id = p.id;
    perform crm_private.install_agenda(j.order_id, j.service_id, p_at, 'agendado', 'Agendado pelo QR por ' || who);
    if j.order_id is not null then update public.orders set installation_status = 'agendada', next_action = 'Instalação agendada', next_action_date = (p_at at time zone 'America/Sao_Paulo')::date where id = j.order_id;
    else update public.service_orders set status = 'visita_agendada' where id = j.service_id; end if;
  elsif p_step = 'saindo' then
    if p.checked_at is null then raise exception 'Faça a conferência antes de sair'; end if;
    update public.install_progress set started_at = now(), started_by = who, eta = p_at where id = p.id;
    -- Compromisso já marcado fica no horário combinado; sem compromisso, entra na Agenda agora.
    perform crm_private.install_agenda(j.order_id, j.service_id, now(), 'em_andamento', 'Equipe a caminho: ' || who, false);
    if j.order_id is not null then update public.orders set installation_status = 'em_andamento', next_action = 'Equipe na obra', next_action_date = current_date where id = j.order_id;
    else update public.service_orders set status = 'em_atendimento' where id = j.service_id; end if;
  elsif p_step = 'concluido' then
    if p.checked_at is null then raise exception 'Faça a conferência antes de concluir'; end if;
    if not exists(select 1 from unnest(coalesce(p_media,'{}')) m where m ~* '\.(jpg|jpeg|png|webp|heic)$') then raise exception 'Tire pelo menos uma foto do serviço pronto'; end if;
    update public.install_progress set done_at = now(), done_by = who where id = p.id;
    if j.order_id is not null then
      perform crm_private.install_agenda(j.order_id, null, null, 'concluido', 'Concluído pelo QR por ' || who);
      final := (select count(*) from jsonb_array_elements(st->'phases') x where (x->>'phase')::int <> p_phase and not (x->>'done')::boolean) = 0;
      if final then perform crm_private.install_finish_order(j.order_id, who);
      else update public.orders set installation_status = 'nao_agendada', next_action = 'Instalar a fase 2', next_action_date = current_date where id = j.order_id; end if;
    elsif s.billing = 'gratuito' or coalesce(s.expected_amount, 0) > 0 then
      -- Mesmas regras de "concluir serviço": uma única conta a receber, vencendo no dia seguinte.
      final := true; entry := s.financial_entry_id;
      amount := case when s.billing = 'cobrado' then round(s.expected_amount, 2) else 0 end;
      if amount > 0 and entry is null then
        insert into public.financial_entries(company_id, entry_type, origin, client_id, description, total_amount, due_date)
        values (s.company_id, 'receber', 'manual', s.client_id, 'Serviço ' || s.service_number, amount, current_date + 1) returning id into entry;
      end if;
      perform crm_private.install_agenda(null, s.id, null, 'concluido', 'Concluído pelo QR por ' || who);
      update public.service_orders set status = 'concluido', completed_at = now(), completion_notes = concat_ws(' · ', 'Concluído pelo QR por ' || who, d), final_amount = amount, financial_entry_id = entry where id = s.id;
    else
      -- Cobrado sem valor informado: o escritório informa o valor e conclui, para não perder a cobrança.
      waiting_office := true;
      perform crm_private.install_agenda(null, s.id, null, 'concluido', 'Executado: ' || who);
      update public.service_orders set status = 'em_atendimento', completion_notes = concat_ws(' · ', 'Executado, falta o escritório informar o valor e concluir. Por ' || who, d) where id = s.id;
    end if;
  elsif p_step = 'nao_concluido' then
    if p_reason is null or not p_reason = any(reasons) then raise exception 'Escolha o motivo'; end if;
    if p_reason = 'Outro' and d is null then raise exception 'Escreva o motivo'; end if;
    perform crm_private.install_agenda(j.order_id, j.service_id, null, 'reagendado', 'Não concluído (' || p_reason || '): ' || who);
    update public.install_progress set failed_at = now(), failed_by = who, fail_reason = p_reason, fail_note = d,
      checked_at = null, checked_by = null, scheduled_for = null, scheduled_by = null, started_at = null, started_by = null, eta = null where id = p.id;
    -- Nada muda no financeiro.
    if j.order_id is not null then update public.orders set installation_status = 'nao_agendada', next_action = 'Reagendar instalação: ' || p_reason, next_action_date = current_date where id = j.order_id;
    else update public.service_orders set status = 'necessita_retorno', agenda_event_id = null, scheduled_at = null where id = j.service_id; end if;
  else
    raise exception 'Etapa inválida';
  end if;
  perform crm_private.install_log(j.company_id, j.order_id, j.service_id, p_phase::smallint, p_step, who,
    jsonb_strip_nulls(jsonb_build_object('motivo', p_reason, 'observacao', d, 'horario', p_at)), p_media, p_key);
  if p_step in ('concluido','nao_concluido') then
    perform crm_private.notify_team(j.company_id, 'os-instalacao:' || p_key,
      case when p_step = 'concluido' then 'Instalação concluída' else 'Instalação não concluída' end || ' · ' || (st->>'number'),
      who || case when p_reason is not null then ': ' || p_reason else '' end,
      case when j.order_id is not null then '/ordens-servico/fabrica/' || j.order_id else '/servicos/' || j.service_id end);
  end if;
  return jsonb_build_object('repeated', false, 'final', final, 'waiting_office', waiting_office);
end $$;

create or replace function public.install_qr_issue(p_token text, p_worker text, p_kind text, p_description text, p_photos text[], p_client_key uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare j record; who text; issue uuid; num text; d text := nullif(left(btrim(coalesce(p_description,'')), 800), '');
begin
  select * into j from crm_private.os_job_from_token(p_token);
  who := crm_private.worker_name(j.company_id, p_worker);
  if p_kind = 'outro' and d is null then raise exception 'Escreva o que aconteceu'; end if;
  perform pg_advisory_xact_lock(hashtext('os-job' || coalesce(j.order_id, j.service_id)::text));
  if exists(select 1 from public.factory_issues where client_key = p_client_key and (order_id = j.order_id or service_id = j.service_id)) then return null; end if;
  if (select count(*) from public.factory_issues where (order_id = j.order_id or service_id = j.service_id) and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Muitos avisos neste pedido hoje. Fale com o escritório.'; end if;
  if exists(select 1 from unnest(coalesce(p_photos,'{}')) f where f not like j.company_id || '/' || coalesce(j.order_id, j.service_id) || '/%') or cardinality(coalesce(p_photos,'{}')) > 4 then
    raise exception 'Foto inválida'; end if;
  insert into public.factory_issues(company_id, order_id, service_id, kind, description, worker_name, photos, client_key)
  values (j.company_id, j.order_id, j.service_id, p_kind, d, who, coalesce(p_photos,'{}'), p_client_key) returning id into issue;
  num := coalesce((select order_number from public.orders where id = j.order_id), (select service_number from public.service_orders where id = j.service_id));
  perform crm_private.notify_team(j.company_id, 'os-problema:' || issue, 'Problema na instalação · ' || num, who || ': ' || coalesce(d, replace(p_kind,'_',' ')),
    case when j.order_id is not null then '/ordens-servico/fabrica/' || j.order_id else '/servicos/' || j.service_id end);
  return issue;
end $$;

create or replace function public.factory_resolve_issue(p_issue_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.factory_issues set resolved_at = now(), resolved_by = auth.uid()
   where id = p_issue_id and company_id = public.current_company_id() and resolved_at is null
     and public.has_table_access(case when order_id is null then 'service_orders' else 'orders' end, 'update');
  if not found then raise exception 'Problema não encontrado ou sem permissão' using errcode = '42501'; end if;
end $$;

-- ───────────────────────── Escritório ─────────────────────────
create or replace function public.set_os_priority(p_order_id uuid, p_priority text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id);
begin
  update public.orders set os_priority = p_priority where id = o.id;
end $$;

-- Retirada: o escritório entrega. Sempre libera, mesmo com saldo; registra quem levou e quanto ficou em aberto.
create or replace function public.os_pickup_handover(p_order_id uuid, p_received_by text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id); who text := (select full_name from public.profiles where id = auth.uid());
  person text := left(coalesce(crm_private.person_name(p_received_by), ''), 80); balance numeric; phase int;
begin
  if not public.os_is_office() then raise exception 'Somente o escritório libera a retirada' using errcode = '42501'; end if;
  if not coalesce((select pickup from public.factory_sheets where order_id = o.id), false) then raise exception 'Este pedido não está marcado como retirada'; end if;
  if length(person) < 2 then raise exception 'Informe quem retirou'; end if;
  if exists(select 1 from public.install_progress where order_id = o.id and done_at is not null) then return; end if;
  if exists(select 1 from (select 1 as n union all select 2 from public.factory_sheets where order_id = o.id and split_phases) x
      where not exists(select 1 from public.factory_progress f where f.order_id = o.id and f.phase = x.n and f.finished_at is not null)) then
    raise exception 'A fábrica ainda não marcou o pedido como pronto'; end if;
  select open_amount into balance from public.sales where id = o.sale_id;
  insert into public.install_progress(company_id, order_id, phase, done_at, done_by) values (o.company_id, o.id, 1, now(), person);
  update public.orders set installation_status = 'concluida', next_action = case when balance > 0 then 'Retirado: receber o saldo' else 'Retirado' end, next_action_date = current_date + 1, updated_at = now() where id = o.id;
  perform crm_private.factory_sync_production(o.id, 7);
  perform crm_private.install_log(o.company_id, o.id, null, 1::smallint, 'retirado', who,
    jsonb_strip_nulls(jsonb_build_object('retirado_por', person, 'saldo_em_aberto', balance, 'observacao', nullif(left(btrim(coalesce(p_note,'')),500),''))));
end $$;

do $$ declare f text; begin
  foreach f in array array['os_install_link(uuid,uuid,boolean)','os_install_revoke(uuid,uuid)','install_office_state(uuid,uuid)','set_os_priority(uuid,text)','os_pickup_handover(uuid,text,text)','factory_resolve_issue(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['install_qr_state(text)','install_qr_step(text,text,int,text,uuid,text[],timestamptz,text,text,text[])','install_qr_issue(text,text,text,text,text[],uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
