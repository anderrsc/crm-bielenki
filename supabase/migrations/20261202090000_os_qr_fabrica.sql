-- OS com QR code, parte 1 (fábrica): funcionários sem login, cores de pintura, link do QR,
-- preenchimento da OS, etapas internas, problemas relatados e painel de produção.
-- Aditiva e pode ser rodada mais de uma vez.
begin;
set local client_min_messages = warning;

-- ───────────────────────── Cadastros ─────────────────────────
create table if not exists public.field_workers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id() references public.companies(id),
  name text not null check (length(name) between 2 and 60),
  name_key text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists field_workers_name_key on public.field_workers(company_id, name_key);

create or replace function crm_private.name_key(p text) returns text language sql immutable as $$
  select translate(lower(btrim(regexp_replace(coalesce(p,''), '\s+', ' ', 'g'))),
    'áàâãäÁÀÂÃÄéèêëÉÈÊËíìîïÍÌÎÏóòôõöÓÒÔÕÖúùûüÚÙÛÜçÇñÑ', 'aaaaaaaaaaeeeeeeeeiiiiiiiioooooooooouuuuuuuuccnn')
$$;

-- "joão  DA silva" -> "João da Silva"
create or replace function crm_private.person_name(p text) returns text language sql immutable as $$
  select string_agg(case when n > 1 and lower(w) in ('de','da','do','das','dos','e') then lower(w)
      else translate(upper(left(w,1)), 'áàâãéêíóôõúüç', 'ÁÀÂÃÉÊÍÓÔÕÚÜÇ') || translate(lower(substr(w,2)), 'ÁÀÂÃÉÊÍÓÔÕÚÜÇ', 'áàâãéêíóôõúüç') end, ' ' order by n)
  from regexp_split_to_table(btrim(coalesce(p,'')), '\s+') with ordinality as t(w, n)
$$;

create or replace function crm_private.field_worker_normalize() returns trigger language plpgsql set search_path = public as $$
begin
  new.name := crm_private.person_name(new.name);
  new.name_key := crm_private.name_key(new.name);
  return new;
end $$;
drop trigger if exists field_worker_normalize on public.field_workers;
create trigger field_worker_normalize before insert or update on public.field_workers
  for each row execute function crm_private.field_worker_normalize();

create table if not exists public.paint_colors (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id() references public.companies(id),
  name text not null check (length(btrim(name)) between 2 and 60),
  ral text check (ral is null or ral ~ '^[0-9]{4}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists paint_colors_name on public.paint_colors(company_id, lower(name));

create or replace function crm_private.seed_paint_colors() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.paint_colors(company_id, name, ral)
    values (new.id, 'Marrom (Caqui)', '8012'), (new.id, 'Preto', '9005'), (new.id, 'Branco', '9003')
    on conflict do nothing;
  return new;
end $$;
revoke all on function crm_private.seed_paint_colors() from public, anon, authenticated;
drop trigger if exists companies_seed_paint_colors on public.companies;
create trigger companies_seed_paint_colors after insert on public.companies
  for each row execute function crm_private.seed_paint_colors();
insert into public.paint_colors(company_id, name, ral)
  select c.id, v.name, v.ral from public.companies c
  cross join (values ('Marrom (Caqui)','8012'), ('Preto','9005'), ('Branco','9003')) v(name, ral)
  where not exists (select 1 from public.paint_colors p where p.company_id = c.id)
  on conflict do nothing;

-- Quem recebe no WhatsApp os avisos da produção (e, nas próximas partes, da instalação).
create table if not exists public.os_alert_phones (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id() references public.companies(id),
  label text not null check (length(btrim(label)) between 2 and 60),
  phone text not null check (phone ~ '^[0-9]{12,15}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, phone)
);
insert into public.os_alert_phones(company_id, label, phone)
  select company_id, label, phone from public.lia_command_phones
  where label ilike 'Anderson%' and phone ~ '^[0-9]{12,15}$'
  on conflict do nothing;

-- ───────────────────────── OS da fábrica ─────────────────────────
create table if not exists public.factory_sheets (
  order_id uuid primary key references public.orders(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  split_phases boolean not null default false,
  pickup boolean not null default false,
  needs_paint boolean,
  support_type text check (support_type is null or support_type in ('Grande','Médio','Torcido','Estrutura metálica','Especial')),
  screws text check (screws is null or screws in ('Inox','Zincado/Galvanizado','Não usa')),
  paint_color_id uuid references public.paint_colors(id),
  paint_notes text,
  headcaps text,
  chimney text,
  special_notes text,
  conductors jsonb not null default '[]'::jsonb check (jsonb_typeof(conductors) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

create table if not exists public.factory_progress (
  order_id uuid not null references public.orders(id) on delete cascade,
  phase smallint not null check (phase in (1,2)),
  company_id uuid not null references public.companies(id),
  cut_at timestamptz, cut_by text,
  checked_at timestamptz, checked_by text,
  paint_sent_at timestamptz, paint_sent_by text, paint_due date,
  paint_back_at timestamptz, paint_back_by text,
  finished_at timestamptz, finished_by text,
  primary key (order_id, phase)
);
create index if not exists factory_progress_company on public.factory_progress(company_id);

create table if not exists public.factory_events (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id),
  order_id uuid not null references public.orders(id) on delete cascade,
  phase smallint not null default 1,
  step text not null,
  worker_name text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists factory_events_order on public.factory_events(order_id, created_at);

create table if not exists public.factory_issues (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid not null references public.orders(id) on delete cascade,
  phase smallint not null default 1,
  kind text not null check (kind in ('medida_errada','falta_material','peca_amassada','corrigir_os','outro')),
  description text,
  worker_name text not null,
  photos text[] not null default '{}',
  client_key uuid not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  unique (order_id, client_key)
);
create index if not exists factory_issues_open on public.factory_issues(company_id) where resolved_at is null;

create table if not exists public.os_qr_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid not null references public.orders(id) on delete cascade,
  kind text not null default 'fabrica' check (kind in ('fabrica','instalacao')),
  token text not null unique check (length(token) >= 48),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz
);
create unique index if not exists os_qr_links_active on public.os_qr_links(order_id, kind) where revoked_at is null;

-- Leitura pela tela para quem vê pedidos; gravação só pelas funções abaixo.
do $$ declare t text; begin
  foreach t in array array['factory_sheets','factory_progress','factory_events','factory_issues','os_qr_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (company_id = (select public.current_company_id()) and (select public.has_table_access('orders','select')))$p$, t || '_select', t);
  end loop;
  -- Cadastros: todos da empresa veem; só administrador e gerente alteram.
  foreach t in array array['field_workers','paint_colors','os_alert_phones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for select to authenticated using (company_id = (select public.current_company_id()))', t || '_select', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador','gerente']::public.app_role[])))
      with check (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador','gerente']::public.app_role[])))$p$, t || '_write', t);
  end loop;
end $$;

-- Permissão "autorizar corte": nasce só para administrador e gerente; o dono libera outros cargos.
insert into public.permissions(role, resource, can_view, can_create, can_update, can_delete)
select r, 'cut_release', x, x, x, false
from unnest(enum_range(null::public.app_role)) r cross join lateral (select r::text in ('administrador','gerente') as x) v
on conflict (role, resource) do nothing;

-- ───────────────────────── Regras ─────────────────────────
-- Peças que entram na OS (linhas de serviço, frete e deslocamento ficam de fora).
create or replace function crm_private.os_items(p_order uuid)
returns table(id uuid, product text, description text, unit text, quantity numeric, phase smallint, painted boolean)
language sql stable security definer set search_path = public as $$
  select i.id, i.product, i.description, i.unit, i.quantity,
    (case when coalesce((select s.split_phases from public.factory_sheets s where s.order_id = p_order), false)
          and i.product not ilike 'calha%' then 2 else 1 end)::smallint,
    coalesce(i.description,'') ~* '(pintura\s+(branco|preto|marrom|cinza|personalizado)|cor:\s*(?!\s|alum|galvanizado)|\|\s*(branco|preto|marrom|cinza)\s*$)'
  from public.order_items i
  where i.order_id = p_order and i.product !~* '^(m[ãa]o de obra|deslocamento|frete)'
$$;
revoke all on function crm_private.os_items(uuid) from public, anon, authenticated;

create or replace function crm_private.os_needs_paint(p_order uuid, p_phase smallint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s.needs_paint from public.factory_sheets s where s.order_id = p_order),
    exists (select 1 from crm_private.os_items(p_order) i where i.phase = p_phase and i.painted))
$$;
revoke all on function crm_private.os_needs_paint(uuid, smallint) from public, anon, authenticated;

-- O que o escritório ainda precisa preencher antes de autorizar o corte.
create or replace function crm_private.os_missing(p_order uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when exists(select 1 from crm_private.os_items(p_order) where product ilike '%beiral%') and s.support_type is null then 'tipo de suporte' end,
    case when (crm_private.os_needs_paint(p_order, 1::smallint) or crm_private.os_needs_paint(p_order, 2::smallint) and coalesce(s.split_phases,false))
          and s.paint_color_id is null and s.paint_notes is null then 'cor (RAL) da pintura' end,
    case when exists(select 1 from crm_private.os_items(p_order)) and s.screws is null then 'tipo de parafuso' end
  ], null)
  from (select 1) one left join public.factory_sheets s on s.order_id = p_order
$$;
revoke all on function crm_private.os_missing(uuid) from public, anon, authenticated;

create or replace function crm_private.factory_log(p_order uuid, p_company uuid, p_phase smallint, p_step text, p_worker text, p_details jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.factory_events(company_id, order_id, phase, step, worker_name, details)
  values (p_company, p_order, p_phase, p_step, p_worker, coalesce(p_details, '{}'))
$$;
revoke all on function crm_private.factory_log(uuid,uuid,smallint,text,text,jsonb) from public, anon, authenticated;

-- Acompanha as etapas na Produção que já existe (só fluxo de calhas, só para frente).
create or replace function crm_private.factory_sync_production(p_order uuid, p_target int) returns void
language plpgsql security definer set search_path = public as $$
declare po record; s int; names text[] := array['Medicao','Corte','Dobra','Pintura','Agendamento','Instalacao','Pos-venda'];
begin
  for po in select id, company_id, current_step from public.production_orders
    where order_id = p_order and flow_type <> 'esquadrias' and status not in ('cancelado','finalizado') and current_step < p_target for update loop
    for s in po.current_step .. p_target - 1 loop
      insert into public.production_step_logs(company_id, production_order_id, step_number, step_name, started_at, completed_at, notes)
      values (po.company_id, po.id, s, names[s], now(), now(), 'Registrado pela OS da fábrica')
      on conflict (production_order_id, step_number) do nothing;
    end loop;
    update public.production_orders set current_step = p_target, status = 'em_producao', started_at = coalesce(started_at, now()) where id = po.id;
  end loop;
end $$;
revoke all on function crm_private.factory_sync_production(uuid,int) from public, anon, authenticated;

-- Liberação para corte (botão que já existia): exige a permissão e a OS preenchida.
create or replace function crm_private.factory_cut_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare missing text[];
begin
  if new.op_stage = 'liberado_corte' and old.op_stage is distinct from new.op_stage then
    if auth.uid() is not null and not public.has_table_access('cut_release','update') then
      raise exception 'Só quem tem a permissão do escritório autoriza o corte' using errcode = '42501';
    end if;
    missing := crm_private.os_missing(new.id);
    if cardinality(missing) > 0 then
      raise exception 'Preencha a OS da fábrica antes de autorizar o corte: %', array_to_string(missing, ', ');
    end if;
  end if;
  return new;
end $$;
revoke all on function crm_private.factory_cut_guard() from public, anon, authenticated;
drop trigger if exists factory_cut_guard on public.orders;
create trigger factory_cut_guard before update of op_stage on public.orders
  for each row execute function crm_private.factory_cut_guard();

create or replace function crm_private.factory_cut_record() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := (select full_name from public.profiles where id = auth.uid());
begin
  if new.op_stage = 'liberado_corte' and old.op_stage is distinct from new.op_stage then
    insert into public.factory_progress(order_id, phase, company_id, cut_at, cut_by)
    values (new.id, 1, new.company_id, coalesce(new.cut_released_at, now()), who)
    on conflict (order_id, phase) do update set cut_at = coalesce(factory_progress.cut_at, excluded.cut_at), cut_by = coalesce(factory_progress.cut_by, excluded.cut_by);
    perform crm_private.factory_log(new.id, new.company_id, 1::smallint, 'corte_autorizado', who);
  end if;
  return null;
end $$;
revoke all on function crm_private.factory_cut_record() from public, anon, authenticated;
drop trigger if exists factory_cut_record on public.orders;
create trigger factory_cut_record after update of op_stage on public.orders
  for each row execute function crm_private.factory_cut_record();

-- Pedidos já liberados antes desta atualização entram no painel como "corte autorizado".
insert into public.factory_progress(order_id, phase, company_id, cut_at, cut_by)
select o.id, 1, o.company_id, o.cut_released_at, p.full_name
from public.orders o left join public.profiles p on p.id = o.cut_released_by
where o.op_stage = 'liberado_corte' and o.cut_released_at is not null and o.operational_status not in ('finalizado','cancelado')
on conflict do nothing;

-- Autoriza o corte da 2ª fase (rufos) ou de pedidos antigos, que não passam pela conferência de medidas.
create or replace function public.factory_release_phase(p_order_id uuid, p_phase int) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id); missing text[];
  who text := (select full_name from public.profiles where id = auth.uid());
begin
  if not public.has_table_access('cut_release','update') then
    raise exception 'Só quem tem a permissão do escritório autoriza o corte' using errcode = '42501'; end if;
  if p_phase = 2 then
    if not coalesce((select split_phases from public.factory_sheets where order_id = o.id), false) then raise exception 'Este pedido não está dividido em fases'; end if;
    if not exists(select 1 from public.factory_progress where order_id = o.id and phase = 1 and cut_at is not null) then
      raise exception 'Autorize primeiro o corte da fase 1 (calhas)'; end if;
  elsif p_phase = 1 then
    if o.op_stage is not null and o.op_stage <> 'liberado_corte' then raise exception 'Confirme as medidas e libere o corte no quadro do pedido'; end if;
  else raise exception 'Fase inválida'; end if;
  missing := crm_private.os_missing(o.id);
  if cardinality(missing) > 0 then raise exception 'Preencha a OS da fábrica antes de autorizar o corte: %', array_to_string(missing, ', '); end if;
  if exists(select 1 from public.factory_progress where order_id = o.id and phase = p_phase and cut_at is not null) then return; end if;
  insert into public.factory_progress(order_id, phase, company_id, cut_at, cut_by) values (o.id, p_phase, o.company_id, now(), who)
  on conflict (order_id, phase) do update set cut_at = excluded.cut_at, cut_by = excluded.cut_by;
  perform crm_private.factory_log(o.id, o.company_id, p_phase::smallint, 'corte_autorizado', who);
  if p_phase = 1 then perform crm_private.factory_sync_production(o.id, 2); end if;
end $$;

-- Preenchimento da OS pelo escritório.
create or replace function public.save_factory_sheet(p_order_id uuid, p_data jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id);
  t text := ''; split boolean := coalesce((p_data->>'split_phases')::boolean, false);
  color uuid := nullif(p_data->>'paint_color_id','')::uuid;
  conductors jsonb := coalesce(p_data->'conductors', '[]');
begin
  if color is not null and not exists(select 1 from public.paint_colors where id = color and company_id = o.company_id) then raise exception 'Cor inválida'; end if;
  if jsonb_typeof(conductors) <> 'array' or jsonb_array_length(conductors) > 40 then raise exception 'Lista de condutores inválida'; end if;
  if split and not exists(select 1 from public.order_items where order_id = o.id and product ilike '%platibanda%') then
    raise exception 'A divisão em fases é só para pedidos com calha platibanda'; end if;
  if not split and exists(select 1 from public.factory_progress where order_id = o.id and phase = 2) then
    raise exception 'A fase 2 já começou: não dá para juntar as fases'; end if;
  insert into public.factory_sheets as s(order_id, company_id, split_phases, pickup, needs_paint, support_type, screws, paint_color_id, paint_notes, headcaps, chimney, special_notes, conductors, updated_at, updated_by)
  values (o.id, o.company_id, split, coalesce((p_data->>'pickup')::boolean, false), (p_data->>'needs_paint')::boolean,
    nullif(p_data->>'support_type',''), nullif(p_data->>'screws',''), color,
    nullif(left(btrim(coalesce(p_data->>'paint_notes', t)), 300), ''), nullif(left(btrim(coalesce(p_data->>'headcaps', t)), 300), ''),
    nullif(left(btrim(coalesce(p_data->>'chimney', t)), 300), ''), nullif(left(btrim(coalesce(p_data->>'special_notes', t)), 1000), ''),
    conductors, now(), auth.uid())
  on conflict (order_id) do update set split_phases = excluded.split_phases, pickup = excluded.pickup, needs_paint = excluded.needs_paint,
    support_type = excluded.support_type, screws = excluded.screws, paint_color_id = excluded.paint_color_id, paint_notes = excluded.paint_notes,
    headcaps = excluded.headcaps, chimney = excluded.chimney, special_notes = excluded.special_notes, conductors = excluded.conductors,
    updated_at = now(), updated_by = auth.uid();
  -- Mudança depois do corte autorizado fica registrada para a fábrica ver.
  if exists(select 1 from public.factory_progress where order_id = o.id and cut_at is not null) then
    perform crm_private.factory_log(o.id, o.company_id, 1::smallint, 'os_alterada', (select full_name from public.profiles where id = auth.uid()));
  end if;
end $$;

-- Tudo que as telas da OS mostram. Nunca inclui valores.
create or replace function crm_private.factory_state(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'number', o.order_number, 'sale_id', o.sale_id, 'op_stage', o.op_stage,
      'closed_at', coalesce(q.approved_at, o.created_at), 'deadline', q.installation_deadline, 'measurer', q.measurer_name),
    'client', jsonb_build_object('name', c.name, 'phone', coalesce(nullif(c.whatsapp,''), c.phone),
      'address', concat_ws(', ', nullif(c.address,''), nullif(c.neighborhood,''), nullif(concat_ws('/', nullif(c.city,''), nullif(c.state,'')),''))),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'description', i.description, 'unit', i.unit, 'quantity', i.quantity, 'phase', i.phase, 'painted', i.painted) order by i.phase, i.product, i.description) from crm_private.os_items(o.id) i), '[]'),
    'has_beiral', exists(select 1 from crm_private.os_items(o.id) where product ilike '%beiral%'),
    'has_platibanda', exists(select 1 from crm_private.os_items(o.id) where product ilike '%platibanda%'),
    'sheet', jsonb_build_object(
      'saved', s.order_id is not null, 'split_phases', coalesce(s.split_phases, false),
      'pickup', coalesce(s.pickup, coalesce(q.notes,'') like '%Orçamento pela tabela de retirada na empresa%'),
      'needs_paint', s.needs_paint, 'support_type', s.support_type, 'screws', s.screws, 'paint_color_id', s.paint_color_id,
      'paint_color', case when pc.id is not null then pc.name || coalesce(' · RAL ' || pc.ral, '') end,
      'paint_notes', s.paint_notes, 'headcaps', s.headcaps, 'chimney', s.chimney, 'special_notes', s.special_notes,
      'conductors', coalesce(s.conductors, '[]'), 'updated_at', s.updated_at),
    'missing', to_jsonb(crm_private.os_missing(o.id)),
    'phases', (select jsonb_agg(jsonb_build_object('phase', n.phase, 'needs_paint', crm_private.os_needs_paint(o.id, n.phase),
        'cut_at', p.cut_at, 'cut_by', p.cut_by, 'checked_at', p.checked_at, 'checked_by', p.checked_by,
        'paint_sent_at', p.paint_sent_at, 'paint_sent_by', p.paint_sent_by, 'paint_due', p.paint_due,
        'paint_back_at', p.paint_back_at, 'paint_back_by', p.paint_back_by, 'finished_at', p.finished_at, 'finished_by', p.finished_by) order by n.phase)
      from (select 1::smallint as phase union all select 2::smallint where coalesce(s.split_phases, false)) n
      left join public.factory_progress p on p.order_id = o.id and p.phase = n.phase),
    'issues', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'phase', f.phase, 'kind', f.kind, 'description', f.description, 'worker', f.worker_name, 'photos', f.photos, 'created_at', f.created_at, 'resolved_at', f.resolved_at) order by f.created_at desc) from public.factory_issues f where f.order_id = o.id), '[]'),
    'workers', coalesce((select jsonb_agg(w.name order by w.name) from public.field_workers w where w.company_id = o.company_id and w.active), '[]')
  )
  from public.orders o
  join public.clients c on c.id = o.client_id
  left join public.quotes q on q.sale_id = o.sale_id and q.company_id = o.company_id
  left join public.factory_sheets s on s.order_id = o.id
  left join public.paint_colors pc on pc.id = s.paint_color_id
  where o.id = p_order
  limit 1
$$;
revoke all on function crm_private.factory_state(uuid) from public, anon, authenticated;

create or replace function public.factory_order_state(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_table_access('orders','select') or not exists(select 1 from public.orders where id = p_order_id and company_id = public.current_company_id()) then
    raise exception 'Pedido não encontrado ou sem permissão' using errcode = '42501'; end if;
  return crm_private.factory_state(p_order_id);
end $$;

-- Link do QR: um ativo por pedido; "novo link" cancela o anterior.
create or replace function public.os_qr_link(p_order_id uuid, p_renew boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare o record; t text;
begin
  select id, company_id into o from public.orders where id = p_order_id and company_id = public.current_company_id() for update;
  if o.id is null or not public.has_table_access('orders', case when p_renew then 'update' else 'select' end) then
    raise exception 'Pedido não encontrado ou sem permissão' using errcode = '42501'; end if;
  if p_renew then update public.os_qr_links set revoked_at = now() where order_id = o.id and kind = 'fabrica' and revoked_at is null; end if;
  select token into t from public.os_qr_links where order_id = o.id and kind = 'fabrica' and revoked_at is null;
  if t is null then
    t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.os_qr_links(company_id, order_id, kind, token, created_by) values (o.company_id, o.id, 'fabrica', t, auth.uid());
  end if;
  return t;
end $$;

create or replace function public.os_qr_revoke(p_order_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id);
begin
  update public.os_qr_links set revoked_at = now() where order_id = o.id and revoked_at is null;
end $$;

-- Pedido do link. Expira 7 dias depois de instalado/finalizado; pedido cancelado não abre.
create or replace function crm_private.os_order_from_token(p_token text) returns public.orders
language plpgsql stable security definer set search_path = public as $$
declare o public.orders; done_at timestamptz;
begin
  select ord.* into o from public.os_qr_links l join public.orders ord on ord.id = l.order_id
   where l.token = p_token and l.revoked_at is null;
  if o.id is null or o.operational_status = 'cancelado'
     or exists(select 1 from public.sales s where s.id = o.sale_id and s.operational_status = 'cancelado') then
    raise exception 'LINK_INVALIDO'; end if;
  select max(completed_at) into done_at from public.installations where order_id = o.id and status = 'concluida';
  if done_at is null and (o.operational_status = 'finalizado' or o.installation_status = 'concluida') then done_at := o.updated_at; end if;
  if done_at < now() - interval '7 days' then raise exception 'LINK_EXPIRADO'; end if;
  return o;
end $$;
revoke all on function crm_private.os_order_from_token(text) from public, anon, authenticated;

-- Nome digitado no celular: usa a grafia do cadastro quando existir.
create or replace function crm_private.worker_name(p_company uuid, p_name text) returns text
language plpgsql stable security definer set search_path = public as $$
declare n text := left(coalesce(crm_private.person_name(p_name), ''), 60);
begin
  if length(n) < 2 then raise exception 'Informe o seu nome'; end if;
  return coalesce((select name from public.field_workers where company_id = p_company and name_key = crm_private.name_key(n)), n);
end $$;
revoke all on function crm_private.worker_name(uuid,text) from public, anon, authenticated;

-- Funções da página do QR: chamadas só pelo servidor (service_role), nunca direto do navegador.
create or replace function public.factory_qr_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o public.orders := crm_private.os_order_from_token(p_token);
begin
  return crm_private.factory_state(o.id) || jsonb_build_object('company_id', o.company_id);
end $$;

create or replace function public.factory_qr_step(p_token text, p_step text, p_phase int, p_worker text, p_checks text[] default '{}', p_paint_due date default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.os_order_from_token(p_token); p public.factory_progress; who text; required text[]; paint boolean; beiral boolean;
begin
  who := crm_private.worker_name(o.company_id, p_worker);
  select * into p from public.factory_progress where order_id = o.id and phase = p_phase for update;
  if p.order_id is null or p.cut_at is null then raise exception 'O escritório ainda não autorizou o corte'; end if;
  if p_phase = 2 and not coalesce((select split_phases from public.factory_sheets where order_id = o.id), false) then raise exception 'Fase inválida'; end if;
  paint := crm_private.os_needs_paint(o.id, p_phase::smallint);
  beiral := exists(select 1 from crm_private.os_items(o.id) i where i.phase = p_phase and i.product ilike '%beiral%');

  if p_step = 'dobrado' then
    if p.checked_at is not null then return; end if; -- toque repetido
    required := array['pecas','espessura','cor','cabeceira','entrega','especiais'] || case when beiral then array['suporte'] else '{}'::text[] end
      || array['condutores','parafusos'];
    if not required <@ coalesce(p_checks, '{}') then raise exception 'Marque todos os itens da conferência'; end if;
    update public.factory_progress set checked_at = now(), checked_by = who where order_id = o.id and phase = p_phase;
    if p_phase = 1 then perform crm_private.factory_sync_production(o.id, 3); end if;
  elsif p_step = 'pintura_enviada' then
    if not paint then raise exception 'Este pedido não vai para pintura'; end if;
    if p.checked_at is null then raise exception 'Confira as peças dobradas antes de mandar para a pintura'; end if;
    if p.paint_back_at is not null then return; end if;
    if p_paint_due is null or p_paint_due < current_date then raise exception 'Informe a data prevista para voltar da pintura'; end if;
    -- Reenviar atualiza a previsão sem apagar quando saiu.
    update public.factory_progress set paint_sent_at = coalesce(paint_sent_at, now()), paint_sent_by = coalesce(paint_sent_by, who), paint_due = p_paint_due
      where order_id = o.id and phase = p_phase;
    if p_phase = 1 then perform crm_private.factory_sync_production(o.id, 4); end if;
  elsif p_step = 'pintura_voltou' then
    if p.paint_sent_at is null then raise exception 'Registre primeiro a saída para a pintura'; end if;
    if p.paint_back_at is not null then return; end if;
    update public.factory_progress set paint_back_at = now(), paint_back_by = who where order_id = o.id and phase = p_phase;
  elsif p_step = 'finalizar' then
    if p.finished_at is not null then return; end if;
    if p.checked_at is null then raise exception 'Confira as peças dobradas antes de finalizar'; end if;
    if paint and p.paint_back_at is null then raise exception 'As peças ainda não voltaram da pintura'; end if;
    required := array['cabeceira','cor','espessura'] || case when beiral then array['suporte'] else '{}'::text[] end;
    if not required <@ coalesce(p_checks, '{}') then raise exception 'Marque todos os itens antes de finalizar'; end if;
    update public.factory_progress set finished_at = now(), finished_by = who where order_id = o.id and phase = p_phase;
    if p_phase = 1 then perform crm_private.factory_sync_production(o.id, 5); end if;
  else
    raise exception 'Etapa inválida';
  end if;
  perform crm_private.factory_log(o.id, o.company_id, p_phase::smallint, p_step, who,
    jsonb_strip_nulls(jsonb_build_object('conferido', to_jsonb(p_checks), 'previsao', p_paint_due)));
end $$;

-- "Reportar problema". client_key evita duplicar quando o celular reenvia. Devolve null se já existia.
create or replace function public.factory_qr_issue(p_token text, p_phase int, p_worker text, p_kind text, p_description text, p_photos text[], p_client_key uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.os_order_from_token(p_token); who text; issue uuid; d text := nullif(left(btrim(coalesce(p_description,'')), 800), '');
begin
  who := crm_private.worker_name(o.company_id, p_worker);
  if p_kind = 'outro' and d is null then raise exception 'Escreva o que aconteceu'; end if;
  if exists(select 1 from public.factory_issues where order_id = o.id and client_key = p_client_key) then return null; end if;
  if (select count(*) from public.factory_issues where order_id = o.id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Muitos avisos neste pedido hoje. Fale com o escritório.'; end if;
  if exists(select 1 from unnest(coalesce(p_photos,'{}')) f where f not like o.company_id || '/' || o.id || '/%') or cardinality(coalesce(p_photos,'{}')) > 4 then
    raise exception 'Foto inválida'; end if;
  insert into public.factory_issues(company_id, order_id, phase, kind, description, worker_name, photos, client_key)
  values (o.company_id, o.id, case when p_phase = 2 then 2 else 1 end, p_kind, d, who, coalesce(p_photos,'{}'), p_client_key)
  on conflict (order_id, client_key) do nothing returning id into issue;
  if issue is not null then
    perform crm_private.factory_log(o.id, o.company_id, case when p_phase = 2 then 2 else 1 end::smallint, 'problema', who, jsonb_build_object('tipo', p_kind));
    perform crm_private.notify_team(o.company_id, 'os-problema:' || issue, 'Problema na produção · ' || o.order_number,
      who || ': ' || coalesce(d, replace(p_kind, '_', ' ')), '/ordens-servico/fabrica/' || o.id);
  end if;
  return issue;
end $$;

create or replace function public.factory_resolve_issue(p_issue_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.factory_issues set resolved_at = now(), resolved_by = auth.uid()
   where id = p_issue_id and company_id = public.current_company_id() and public.has_table_access('orders','update') and resolved_at is null;
  if not found then raise exception 'Problema não encontrado ou sem permissão' using errcode = '42501'; end if;
end $$;

-- Painel: uma linha por pedido em aberto (e fase) que está na fábrica ou esperando o corte.
create or replace function public.factory_board() returns table(
  order_id uuid, order_number text, client_name text, phase smallint, split boolean, stage text, since timestamptz,
  paint_due date, paint_late boolean, open_issues bigint, deadline text, closed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.order_number, c.name, n.phase, coalesce(s.split_phases, false),
    case when p.finished_at is not null then 'finalizado'
      when p.paint_sent_at is not null and p.paint_back_at is null then 'na_pintura'
      when p.paint_back_at is not null then 'voltou_pintura'
      when p.checked_at is not null then case when crm_private.os_needs_paint(o.id, n.phase) then 'aguardando_pintura' else 'conferido' end
      when p.cut_at is not null then 'corte_dobra'
      else 'aguardando_autorizacao' end,
    coalesce(p.finished_at, p.paint_back_at, p.paint_sent_at, p.checked_at, p.cut_at, o.created_at),
    p.paint_due, coalesce(p.paint_due < current_date and p.paint_back_at is null, false),
    (select count(*) from public.factory_issues f where f.order_id = o.id and f.phase = n.phase and f.resolved_at is null),
    q.installation_deadline, coalesce(q.approved_at, o.created_at)
  from public.orders o
  join public.clients c on c.id = o.client_id
  left join public.factory_sheets s on s.order_id = o.id
  cross join lateral (select 1::smallint as phase union all select 2::smallint where coalesce(s.split_phases, false)) n
  left join public.factory_progress p on p.order_id = o.id and p.phase = n.phase
  left join public.quotes q on q.sale_id = o.sale_id and q.company_id = o.company_id
  where o.company_id = public.current_company_id() and public.has_table_access('orders','select')
    and o.operational_status not in ('finalizado','cancelado') and o.installation_status <> 'concluida'
    and (o.op_stage is not null or p.order_id is not null or s.order_id is not null)
  order by o.created_at
$$;

do $$ declare f text; begin
  foreach f in array array['factory_release_phase(uuid,int)','save_factory_sheet(uuid,jsonb)','factory_order_state(uuid)',
    'os_qr_link(uuid,boolean)','os_qr_revoke(uuid)','factory_resolve_issue(uuid)','factory_board()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['factory_qr_state(text)','factory_qr_step(text,text,int,text,text[],date)','factory_qr_issue(text,int,text,text,text,text[],uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Fotos dos problemas: privadas. O servidor grava; a equipe logada da empresa vê.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('factory-photos', 'factory-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists factory_photos_select on storage.objects;
create policy factory_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'factory-photos' and (storage.foldername(name))[1] = (select public.current_company_id())::text and (select public.has_table_access('orders','select')));

commit;
