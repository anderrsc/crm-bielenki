-- CRM-009/010/011: reserva da bobina na aprovação, baixa no corte, devolução de sobra e saldos por material.
-- Regra do dono (10/12/2026): bobina em kg; a baixa é pelos metros cortados convertidos em kg pelo peso por metro.
-- O peso por metro de cada corte vem da tabela da empresa (crm_private.aluminum_kg_per_meter, a mesma do custo do
-- alumínio), então o kg do estoque e o kg do custo do pedido são o mesmo número.
--
-- Uma função só (crm_private.stock_sync_order) deixa o estoque de um pedido no estado certo; todos os gatilhos a chamam:
--   * pedido aprovado ou reaberto: cria as reservas (a bobina mais próxima da largura do corte, mesma espessura);
--   * OP passou do corte (calhas: etapa 3; esquadrias: etapa 4), fase 2 dobrada no QR, pedido/OP finalizado: baixa;
--   * OP voltou para antes do corte: devolve o que foi baixado (menos a sobra já devolvida) e a reserva volta a valer;
--   * pedido cancelado: libera o que não foi cortado; pedido marcado como teste: libera e devolve tudo.
-- Pedidos que já tinham passado do corte antes desta migration ficam de fora (orders.estoque_automatico = false).
-- Erro no estoque nunca trava aprovação nem produção: fica registrado em audit_logs (ESTOQUE_ERRO).
begin;
set local client_min_messages = warning;

-- 1. Reservas ---------------------------------------------------------------------------------------------------
create table if not exists public.stock_reservations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid not null references public.orders(id) on delete cascade,
  line_key text not null,
  material_id uuid references public.materials(id),
  produto text not null,
  espessura_mm numeric(6,3),
  corte_mm integer,
  metros numeric(14,3) not null,
  kg_por_metro numeric(10,4),
  kg numeric(14,3) not null,
  status text not null default 'ativa' check (status in ('ativa', 'consumida', 'liberada', 'sem_material')),
  fase smallint,
  consumed_movement_id uuid,
  sobra_kg numeric(14,3) not null default 0,
  released_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, line_key)
);
create index if not exists stock_reservations_company on public.stock_reservations(company_id);
create index if not exists stock_reservations_material on public.stock_reservations(material_id);
create index if not exists stock_reservations_consumed on public.stock_reservations(consumed_movement_id);
create index if not exists stock_reservations_created_by on public.stock_reservations(created_by);
alter table public.stock_reservations enable row level security;
drop policy if exists stock_reservations_read on public.stock_reservations;
create policy stock_reservations_read on public.stock_reservations for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('stock_movements', 'select')));
revoke all on public.stock_reservations from public, anon, authenticated;
grant select on public.stock_reservations to authenticated;
grant all on public.stock_reservations to service_role;

alter table public.stock_movements add column if not exists production_order_id uuid references public.production_orders(id);
alter table public.stock_movements add column if not exists reservation_id uuid references public.stock_reservations(id);
create index if not exists stock_movements_production_order on public.stock_movements(production_order_id);
create index if not exists stock_movements_reservation on public.stock_movements(reservation_id);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'stock_reservations_consumed_movement_fkey') then
    alter table public.stock_reservations add constraint stock_reservations_consumed_movement_fkey
      foreign key (consumed_movement_id) references public.stock_movements(id);
  end if;
end $$;

-- Pedidos que já tinham passado do corte (ou fechado) antes desta mudança não ganham baixa retroativa.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'estoque_automatico') then
    alter table public.orders add column estoque_automatico boolean not null default true;
    update public.orders o set estoque_automatico = false
     where o.operational_status in ('cancelado', 'finalizado')
        or exists (select 1 from public.production_orders p where p.order_id = o.id
                    and (p.status = 'finalizado' or p.current_step >= case when p.flow_type = 'esquadrias' then 4 else 3 end));
  end if;
end $$;

-- 2. Leitura de medidas -------------------------------------------------------------------------------------------
-- Número escrito em pt-BR ("1.000", "2,5", "200,0 mm", "0.5mm"). Com p_milhar, ponto seguido de 3 dígitos é milhar.
create or replace function crm_private.num_br(p_text text, p_milhar boolean default true) returns numeric
language plpgsql immutable set search_path = pg_catalog as $$
declare t text := substring(coalesce(p_text, '') from '\d[\d.,]*');
begin
  if t is null then return null; end if;
  t := rtrim(t, '.,');
  if p_milhar and t ~ '^\d{1,3}(\.\d{3})+(,\d+)?$' then t := replace(replace(t, '.', ''), ',', '.');
  elsif t ~ '^\d+,\d+$' then t := replace(t, ',', '.');
  end if;
  if t !~ '^\d+(\.\d+)?$' then return null; end if;
  return t::numeric;
end $$;

-- Número para texto em pt-BR sem zeros sobrando: 10.000 -> "10", 0.500 -> "0,5".
create or replace function crm_private.num_txt(p numeric) returns text
language plpgsql immutable set search_path = pg_catalog as $$
declare t text := coalesce(p::text, '');
begin
  if t ~ '\.' then t := rtrim(rtrim(t, '0'), '.'); end if;
  return replace(t, '.', ',');
end $$;

-- Largura e espessura da bobina pelo nome ou pelo código: "BOB NAT 250X0,5" ou "Bobina de Alumínio 0.7mm C/800mm".
create or replace function crm_private.bobina_medidas(p_text text) returns numeric[]
language plpgsql immutable set search_path = pg_catalog as $$
declare m text[]; w numeric; t numeric;
begin
  m := regexp_match(coalesce(p_text, ''), '(\d+(?:[.,]\d+)?)\s*[xX]\s*(\d+(?:[.,]\d+)?)');
  if m is not null then
    w := replace(m[1], ',', '.')::numeric; t := replace(m[2], ',', '.')::numeric;
  else
    m := regexp_match(coalesce(p_text, ''), '(\d+(?:[.,]\d+)?)\s*mm\s*C/\s*(\d+(?:[.,]\d+)?)\s*mm', 'i');
    if m is null then return null; end if;
    t := replace(m[1], ',', '.')::numeric; w := replace(m[2], ',', '.')::numeric;
  end if;
  if w <= 0 or t <= 0 or w > 2000 or t > 5 then return null; end if;
  return array[w, t];
end $$;

-- Peso por metro de um corte: a tabela da empresa (0,5/0,6/0,7 mm até 1.200 mm); fora dela, a bobina proporcional
-- (kg/m da bobina × corte ÷ largura); sem bobina, a conta largura × espessura × 2,71 g/cm³ (mesma densidade da tabela).
create or replace function crm_private.kg_por_metro_corte(p_espessura numeric, p_corte integer, p_material uuid) returns numeric
language plpgsql stable set search_path = pg_catalog, public as $$
declare m public.materials; d numeric[];
begin
  if p_espessura is null or p_corte is null or p_espessura <= 0 or p_corte <= 0 then return null; end if;
  if p_espessura in (0.5, 0.6, 0.7) and p_corte <= 1200 then return crm_private.aluminum_kg_per_meter(p_espessura, p_corte); end if;
  -- 1 mm: os pesos da empresa no custo do alumínio (bobina de 1.000 mm = 2,75 kg/m; 1.200 mm = 3,30 kg/m).
  if p_espessura = 1.0 and p_corte <= 1200 then return round(p_corte / 1000.0 * 2.75, 4); end if;
  if p_material is not null then
    select * into m from public.materials where id = p_material;
    d := coalesce(crm_private.bobina_medidas(m.name), crm_private.bobina_medidas(m.sku));
    if m.kg_por_metro is not null and d is not null then return round(m.kg_por_metro * p_corte / d[1], 4); end if;
  end if;
  return round(p_corte / 1000.0 * p_espessura / 1000.0 * 2710, 4);
end $$;

-- Peso por metro da própria bobina, pela mesma régua (para "metros × kg_por_metro" bater com a tabela da empresa).
create or replace function crm_private.bobina_kg_por_metro_tabela(p_name text, p_sku text) returns numeric
language plpgsql stable set search_path = pg_catalog, public as $$
declare d numeric[] := coalesce(crm_private.bobina_medidas(p_name), crm_private.bobina_medidas(p_sku));
begin
  if d is null then return null; end if;
  return crm_private.kg_por_metro_corte(d[2], d[1]::integer, null);
end $$;

-- Bobina para um corte: mesma espessura, largura igual ao corte ou a menor que dê; empate, a de mais saldo.
create or replace function crm_private.escolher_bobina(p_company uuid, p_espessura numeric, p_corte integer) returns uuid
language sql stable set search_path = pg_catalog, public as $$
  select m.id
    from public.materials m
    join public.material_categories c on c.id = m.category_id and c.name = 'Alumínio bobina'
    cross join lateral (select coalesce(crm_private.bobina_medidas(m.name), crm_private.bobina_medidas(m.sku)) as d) x
   where m.company_id = p_company and m.active and m.controla_estoque
     and x.d is not null and x.d[2] = p_espessura and x.d[1] >= p_corte
   order by (x.d[1] = p_corte) desc, x.d[1],
     (select coalesce(sum(case when s.movement_type in ('entrada', 'devolucao', 'ajuste') then s.quantity else -abs(s.quantity) end), 0)
        from public.stock_movements s where s.material_id = m.id) desc,
     m.name, m.id
   limit 1
$$;

-- Linhas do pedido que consomem bobina: peças de calha/rufo/pingadeira do orçamento e a Chapa Lisa.
-- Aço (galvanizado, galvalume, inox) e linhas sem medida legível ficam de fora.
create or replace function crm_private.stock_order_lines(p_order uuid)
returns table (line_key text, produto text, espessura numeric, corte integer, metros numeric)
language sql stable set search_path = pg_catalog, public as $$
  with q as (
    select qt.id from public.orders o join public.quotes qt on qt.sale_id = o.sale_id and qt.company_id = o.company_id where o.id = p_order
  ), linhas as (
    select 'gq:' || i.id::text as line_key, i.product as produto, i.color as cor,
           crm_private.num_br(i.thickness, false) as espessura, crm_private.num_br(i.cut, true) as corte,
           i.quantity * i.meters as metros
      from q join public.gutter_quotes g on g.quote_id = q.id
      join public.gutter_quote_items i on i.gutter_quote_id = g.id
     where coalesce(i.item_type, 'fabricacao') = 'fabricacao'
    union all
    select 'qi:' || qi.id::text, qi.product, substring(qi.description from 'Cor:\s*([^·|]+)'),
           crm_private.num_br(substring(qi.description from 'Espessura\s*([^·|]+)'), false),
           crm_private.num_br(substring(qi.description from 'C/\s*([^·|]+)'), true),
           qi.quantity * coalesce(crm_private.num_br(substring(qi.description from 'Comprimento\s*([^·|]+)'), true), 0)
      from q join public.quote_items qi on qi.quote_id = q.id
     where lower(btrim(qi.product)) = 'chapa lisa'
  )
  select l.line_key, l.produto, l.espessura, l.corte::integer, l.metros
    from linhas l
   where coalesce(l.cor, '') !~* '(galvaniz|galvalume|inox)'
     and l.espessura > 0 and l.espessura <= 5 and l.corte >= 1 and l.corte <= 2000 and l.corte = trunc(l.corte)
     and l.metros > 0
$$;

-- 3. Movimentos ---------------------------------------------------------------------------------------------------
-- Local da baixa: onde há mais saldo desse material; sem saldo, o "Estoque principal".
create or replace function crm_private.stock_local_baixa(p_company uuid, p_material uuid) returns uuid
language sql stable set search_path = pg_catalog, public as $$
  select l.id from public.stock_locations l
   where l.company_id = p_company and l.active
   order by (select coalesce(sum(case when s.movement_type in ('entrada', 'devolucao', 'ajuste') then s.quantity else -abs(s.quantity) end), 0)
               from public.stock_movements s where s.material_id = p_material and s.location_id = l.id) desc,
            (lower(l.name) = 'estoque principal') desc, l.name, l.id
   limit 1
$$;

-- Baixa de uma reserva (1 movimento por linha do pedido).
create or replace function crm_private.stock_consume(p_reservation uuid, p_op uuid, p_fase smallint) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.stock_reservations; o public.orders; loc uuid; mv uuid; who text;
begin
  select * into r from public.stock_reservations where id = p_reservation for update;
  if r.id is null or r.status <> 'ativa' or r.material_id is null or round(r.kg, 3) <= 0 then return; end if;
  select * into o from public.orders where id = r.order_id;
  loc := crm_private.stock_local_baixa(r.company_id, r.material_id);
  if loc is null then return; end if; -- sem local de estoque: a reserva continua valendo
  perform pg_advisory_xact_lock(hashtext('estoque:' || r.material_id || ':' || loc));
  if auth.uid() is null then
    select coalesce(f.checked_by, f.finished_by) into who from public.factory_progress f where f.order_id = r.order_id and f.phase = p_fase;
  end if;
  insert into public.stock_movements(company_id, material_id, location_id, movement_type, quantity, order_id, production_order_id, reservation_id, notes, created_by)
  values (r.company_id, r.material_id, loc, 'baixa_producao', round(r.kg, 3), r.order_id, p_op, r.id,
          left(format('Corte %s: %s — %s m (C/%s mm, %s mm)%s', o.order_number, r.produto, crm_private.num_txt(r.metros),
                      r.corte_mm, crm_private.num_txt(r.espessura_mm), coalesce(' — ' || who, '')), 500),
          auth.uid())
  returning id into mv;
  update public.stock_reservations set status = 'consumida', fase = p_fase, consumed_movement_id = mv, sobra_kg = 0, updated_at = now()
   where id = r.id;
end $$;

-- Desfaz a baixa de uma reserva: devolve o que ainda está baixado (o consumido menos a sobra já devolvida).
create or replace function crm_private.stock_unconsume(p_reservation uuid, p_reason text, p_status text) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.stock_reservations; m public.stock_movements; net numeric;
begin
  select * into r from public.stock_reservations where id = p_reservation for update;
  if r.id is null or r.status <> 'consumida' then return; end if;
  select * into m from public.stock_movements where id = r.consumed_movement_id;
  net := round(coalesce(m.quantity, 0) - r.sobra_kg, 3);
  if m.id is not null and net > 0 and not exists (select 1 from public.stock_movements x where x.reverses_movement_id = m.id) then
    perform pg_advisory_xact_lock(hashtext('estoque:' || m.material_id || ':' || m.location_id));
    insert into public.stock_movements(company_id, material_id, location_id, movement_type, quantity, order_id, production_order_id, reservation_id, reverses_movement_id, notes, created_by)
    values (m.company_id, m.material_id, m.location_id, 'devolucao', net, m.order_id, m.production_order_id, r.id, m.id, left(p_reason, 500), auth.uid());
  end if;
  update public.stock_reservations
     set status = p_status, fase = null, consumed_movement_id = null, sobra_kg = 0,
         released_reason = case when p_status = 'liberada' then left(p_reason, 200) end, updated_at = now()
   where id = r.id;
end $$;

-- 4. Conciliação do pedido ----------------------------------------------------------------------------------------
create or replace function crm_private.stock_sync_order(p_order uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare o public.orders; op public.production_orders; r public.stock_reservations; ln record;
  test boolean; past_cut boolean; fin boolean; split boolean; p2_done boolean; ph smallint; mat uuid; kgm numeric;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or not o.estoque_automatico then return; end if;
  perform pg_advisory_xact_lock(hashtext('reserva:' || o.id));
  test := o.is_test
    or exists (select 1 from public.sales s where s.id = o.sale_id and s.is_test)
    or exists (select 1 from public.quotes q where q.sale_id = o.sale_id and q.is_test)
    or exists (select 1 from public.clients c where c.id = o.client_id and c.is_test);

  if test then
    for r in select * from public.stock_reservations where order_id = o.id and status = 'consumida' loop
      perform crm_private.stock_unconsume(r.id, 'Pedido marcado como teste: baixa desfeita', 'liberada');
    end loop;
    update public.stock_reservations set status = 'liberada', released_reason = 'Pedido de teste', updated_at = now()
     where order_id = o.id and status in ('ativa', 'sem_material');
    return;
  end if;
  if o.operational_status = 'cancelado' then
    -- Cortado, cancelado e marcado como teste por engano: ao desmarcar, a baixa volta (o material foi cortado).
    for r in select * from public.stock_reservations where order_id = o.id and status = 'liberada' and released_reason = 'Pedido marcado como teste: baixa desfeita' loop
      select * into op from public.production_orders where order_id = o.id order by created_at desc, id limit 1;
      update public.stock_reservations set status = 'ativa', released_reason = null, updated_at = now() where id = r.id;
      if op.id is not null then perform crm_private.stock_consume(r.id, op.id, 1::smallint); end if;
    end loop;
    update public.stock_reservations set status = 'liberada', released_reason = 'Pedido cancelado', updated_at = now()
     where order_id = o.id and status in ('ativa', 'sem_material');
    return;
  end if;

  -- Volta a valer o que foi liberado por teste ou cancelamento que não vale mais.
  update public.stock_reservations set status = case when material_id is null then 'sem_material' else 'ativa' end,
         released_reason = null, updated_at = now()
   where order_id = o.id and status = 'liberada' and released_reason in ('Pedido de teste', 'Pedido cancelado', 'Pedido marcado como teste: baixa desfeita');

  for ln in select * from crm_private.stock_order_lines(o.id) loop
    mat := crm_private.escolher_bobina(o.company_id, ln.espessura, ln.corte);
    kgm := crm_private.kg_por_metro_corte(ln.espessura, ln.corte, mat);
    if kgm is null or round(ln.metros * kgm, 3) <= 0 then continue; end if;
    insert into public.stock_reservations(company_id, order_id, line_key, material_id, produto, espessura_mm, corte_mm, metros, kg_por_metro, kg, status, created_by)
    values (o.company_id, o.id, ln.line_key, mat, left(ln.produto, 200), ln.espessura, ln.corte, round(ln.metros, 3), kgm, round(ln.metros * kgm, 3),
            case when mat is null then 'sem_material' else 'ativa' end, auth.uid())
    on conflict (order_id, line_key) do nothing;
  end loop;

  select * into op from public.production_orders where order_id = o.id and status <> 'cancelado' order by created_at desc, id limit 1;
  fin := (op.id is not null and op.status = 'finalizado') or o.operational_status = 'finalizado';
  past_cut := fin or (op.id is not null and op.current_step >= case when op.flow_type = 'esquadrias' then 4 else 3 end);
  split := coalesce((select f.split_phases from public.factory_sheets f where f.order_id = o.id), false);
  p2_done := exists (select 1 from public.factory_progress f where f.order_id = o.id and f.phase = 2 and (f.checked_at is not null or f.finished_at is not null));

  -- A OP voltou para antes do corte: a linha que tinha sido cortada sem bobina cadastrada volta a ficar pendente.
  if not past_cut then
    update public.stock_reservations set status = 'sem_material', released_reason = null, updated_at = now()
     where order_id = o.id and status = 'liberada' and released_reason = 'Cortado sem bobina cadastrada';
  end if;

  -- Bobina cadastrada depois: a linha pendente passa a reservar. Se já foi cortada sem bobina no cadastro, a
  -- pendência é encerrada (a bobina que chegou depois não pode pagar por um corte antigo).
  for r in select * from public.stock_reservations where order_id = o.id and status = 'sem_material' loop
    ph := case when split and r.produto !~* '^\s*calha' then 2 else 1 end;
    if (ph = 1 and past_cut) or (ph = 2 and (p2_done or fin)) then
      update public.stock_reservations set status = 'liberada', released_reason = 'Cortado sem bobina cadastrada', updated_at = now() where id = r.id;
      continue;
    end if;
    mat := crm_private.escolher_bobina(o.company_id, r.espessura_mm, r.corte_mm);
    if mat is not null then
      kgm := crm_private.kg_por_metro_corte(r.espessura_mm, r.corte_mm, mat);
      update public.stock_reservations set material_id = mat, kg_por_metro = kgm, kg = round(r.metros * kgm, 3), status = 'ativa', updated_at = now()
       where id = r.id;
    end if;
  end loop;

  if op.id is null then return; end if;

  for r in select * from public.stock_reservations where order_id = o.id and status = 'ativa' order by created_at, line_key loop
    ph := case when split and r.produto !~* '^\s*calha' then 2 else 1 end;
    if (ph = 1 and past_cut) or (ph = 2 and (p2_done or fin)) then
      perform crm_private.stock_consume(r.id, op.id, ph);
    end if;
  end loop;

  -- A OP voltou para antes do corte: a baixa da fase 1 é desfeita e a reserva volta a valer.
  if not past_cut then
    for r in select * from public.stock_reservations where order_id = o.id and status = 'consumida' and fase = 1 loop
      perform crm_private.stock_unconsume(r.id, 'Produção voltou para antes do corte: baixa desfeita', 'ativa');
    end loop;
  end if;
end $$;

-- Nos gatilhos, um erro do estoque nunca desfaz a aprovação ou a etapa: fica registrado para conferir.
create or replace function crm_private.stock_sync_order_safe(p_order uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare c uuid;
begin
  begin
    perform crm_private.stock_sync_order(p_order);
  exception when others then
    select company_id into c from public.orders where id = p_order;
    if c is not null then
      insert into public.audit_logs(company_id, profile_id, table_name, record_id, action, new_data)
      values (c, auth.uid(), 'stock_reservations', p_order, 'ESTOQUE_ERRO', jsonb_build_object('erro', sqlerrm, 'codigo', sqlstate));
    end if;
  end;
end $$;

-- 5. Gatilhos -----------------------------------------------------------------------------------------------------
create or replace function crm_private.stock_sync_from_order() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform crm_private.stock_sync_order_safe(new.id);
  return null;
end $$;

create or replace function crm_private.stock_sync_from_production() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform crm_private.stock_sync_order_safe(new.order_id);
  return null;
end $$;

create or replace function crm_private.stock_sync_from_sale() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare oid uuid;
begin
  for oid in select o.id from public.orders o where o.sale_id = new.sale_id loop
    perform crm_private.stock_sync_order_safe(oid);
  end loop;
  return null;
end $$;

create or replace function crm_private.stock_sync_from_sale_row() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare oid uuid;
begin
  for oid in select o.id from public.orders o where o.sale_id = new.id loop
    perform crm_private.stock_sync_order_safe(oid);
  end loop;
  return null;
end $$;

create or replace function crm_private.stock_sync_from_client() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare oid uuid;
begin
  for oid in select o.id from public.orders o where o.client_id = new.id loop
    perform crm_private.stock_sync_order_safe(oid);
  end loop;
  return null;
end $$;

-- Aprovação: no fim da transação, quando os itens do orçamento e o pedido já estão gravados.
drop trigger if exists orders_stock_reserve on public.orders;
create constraint trigger orders_stock_reserve after insert on public.orders
  deferrable initially deferred for each row execute function crm_private.stock_sync_from_order();
drop trigger if exists orders_stock_sync on public.orders;
create trigger orders_stock_sync after update of operational_status, is_test on public.orders
  for each row when (old.operational_status is distinct from new.operational_status or old.is_test is distinct from new.is_test)
  execute function crm_private.stock_sync_from_order();
drop trigger if exists production_orders_stock_sync on public.production_orders;
create trigger production_orders_stock_sync after update of current_step, status on public.production_orders
  for each row when (old.current_step is distinct from new.current_step or old.status is distinct from new.status)
  execute function crm_private.stock_sync_from_production();
drop trigger if exists factory_progress_stock_sync on public.factory_progress;
create trigger factory_progress_stock_sync after insert or update of checked_at, finished_at on public.factory_progress
  for each row execute function crm_private.stock_sync_from_production();
drop trigger if exists factory_sheets_stock_sync on public.factory_sheets;
create trigger factory_sheets_stock_sync after insert or update of split_phases on public.factory_sheets
  for each row execute function crm_private.stock_sync_from_production();
drop trigger if exists quotes_stock_sync on public.quotes;
create trigger quotes_stock_sync after update of is_test on public.quotes
  for each row when (old.is_test is distinct from new.is_test and new.sale_id is not null)
  execute function crm_private.stock_sync_from_sale();
drop trigger if exists sales_stock_sync on public.sales;
create trigger sales_stock_sync after update of is_test on public.sales
  for each row when (old.is_test is distinct from new.is_test)
  execute function crm_private.stock_sync_from_sale_row();
drop trigger if exists clients_stock_sync on public.clients;
create trigger clients_stock_sync after update of is_test on public.clients
  for each row when (old.is_test is distinct from new.is_test)
  execute function crm_private.stock_sync_from_client();

-- 6. Sobra devolvida (CRM-010) ------------------------------------------------------------------------------------
-- Reparte a quantidade entre as linhas já cortadas desse material no pedido; nunca devolve mais do que foi baixado.
create or replace function public.stock_return_leftover(p_order uuid, p_material uuid, p_quantity numeric, p_reason text)
returns numeric language plpgsql security definer set search_path = pg_catalog, public as $$
declare c uuid := public.current_company_id(); o public.orders; mt public.materials; r record; rest numeric; part numeric; total numeric := 0; motivo text := btrim(coalesce(p_reason, ''));
begin
  perform public.require_table_access('stock_movements', 'update');
  select * into o from public.orders where id = p_order and company_id = c;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  select * into mt from public.materials where id = p_material and company_id = c;
  if mt.id is null then raise exception 'Material não encontrado'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Informe quanto sobrou'; end if;
  if length(motivo) < 3 then raise exception 'Informe o motivo da sobra'; end if;
  perform pg_advisory_xact_lock(hashtext('reserva:' || o.id));
  select coalesce(sum(m.quantity - s.sobra_kg), 0) into rest
    from public.stock_reservations s join public.stock_movements m on m.id = s.consumed_movement_id
   where s.order_id = o.id and s.material_id = mt.id and s.status = 'consumida';
  if round(p_quantity, 3) > round(rest, 3) then
    raise exception 'A sobra passa do que foi baixado deste material para o pedido (% %)', crm_private.num_txt(round(rest, 3)), mt.unit;
  end if;
  rest := round(p_quantity, 3);
  for r in select s.id, m.location_id, m.production_order_id, round(m.quantity - s.sobra_kg, 3) as livre
             from public.stock_reservations s join public.stock_movements m on m.id = s.consumed_movement_id
            where s.order_id = o.id and s.material_id = mt.id and s.status = 'consumida' and m.quantity - s.sobra_kg > 0
            order by s.created_at, s.line_key for update of s loop
    exit when rest <= 0;
    part := least(rest, r.livre);
    perform pg_advisory_xact_lock(hashtext('estoque:' || mt.id || ':' || r.location_id));
    insert into public.stock_movements(company_id, material_id, location_id, movement_type, quantity, order_id, production_order_id, reservation_id, notes, created_by)
    values (c, mt.id, r.location_id, 'devolucao', part, o.id, r.production_order_id, r.id, left('Sobra devolvida: ' || motivo, 500), auth.uid());
    update public.stock_reservations set sobra_kg = sobra_kg + part, updated_at = now() where id = r.id;
    rest := rest - part; total := total + part;
  end loop;
  insert into public.audit_logs(company_id, profile_id, table_name, record_id, action, new_data)
  values (c, auth.uid(), 'stock_movements', o.id, 'SOBRA_DEVOLVIDA', jsonb_build_object('material_id', mt.id, 'quantidade', total, 'motivo', motivo));
  return total;
end $$;
revoke all on function public.stock_return_leftover(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.stock_return_leftover(uuid, uuid, numeric, text) to authenticated;

-- 7. Saldos por material (tela de Estoque) e pendências de bobina ------------------------------------------------
-- Quanto há para chegar de cada material: só a soma por material da empresa de quem pergunta (sem preço nem
-- fornecedor), para quem vê o estoque sem acesso a Compras não receber sugestão de comprar o que já foi comprado.
create or replace function crm_private.estoque_a_chegar() returns table(material_id uuid, q numeric)
language sql stable security definer set search_path = pg_catalog, public as $$
  select i.material_id, sum(i.pending_quantity)
    from public.purchase_order_items i join public.purchase_orders p on p.id = i.purchase_order_id
   where i.material_id is not null and p.status <> 'cancelado' and i.status <> 'cancelado'
     and p.company_id = public.current_company_id()
     and public.has_table_access('stock_movements', 'select')
   group by i.material_id
$$;
revoke all on function crm_private.estoque_a_chegar() from public, anon;
grant execute on function crm_private.estoque_a_chegar() to authenticated, service_role;
create or replace view public.v_estoque_saldos with (security_invoker = true) as
with fis as (
  select s.material_id, sum(case when s.movement_type in ('entrada', 'devolucao') then s.quantity when s.movement_type = 'ajuste' then s.quantity else -abs(s.quantity) end) as q
    from public.stock_movements s group by s.material_id
), res as (
  select r.material_id, sum(r.kg) as q from public.stock_reservations r where r.status = 'ativa' and r.material_id is not null group by r.material_id
), cheg as (
  select a.material_id, a.q from crm_private.estoque_a_chegar() a
)
select m.id, m.company_id, m.sku, m.name, mc.name as category, m.unit,
       round(coalesce(fis.q, 0), 3) as fisico,
       round(coalesce(res.q, 0), 3) as reservado,
       round(coalesce(fis.q, 0) - coalesce(res.q, 0), 3) as disponivel,
       m.minimum_stock as minimo,
       round(coalesce(cheg.q, 0), 3) as a_chegar,
       round(greatest(m.minimum_stock - (coalesce(fis.q, 0) - coalesce(res.q, 0)) - coalesce(cheg.q, 0), 0), 3) as comprar,
       m.kg_por_metro
  from public.materials m
  left join public.material_categories mc on mc.id = m.category_id
  left join fis on fis.material_id = m.id
  left join res on res.material_id = m.id
  left join cheg on cheg.material_id = m.id
 where m.controla_estoque;
revoke all on public.v_estoque_saldos from public, anon;
grant select on public.v_estoque_saldos to authenticated;

-- Pedidos com corte sem bobina cadastrada (ex.: 1,0 mm, ou largura maior que as bobinas).
create or replace view public.v_bobinas_sem_cadastro with (security_invoker = true) as
select r.company_id, r.espessura_mm, r.corte_mm, round(sum(r.kg), 3) as kg, round(sum(r.metros), 3) as metros, count(distinct r.order_id) as pedidos
  from public.stock_reservations r
 where r.status = 'sem_material'
 group by r.company_id, r.espessura_mm, r.corte_mm;
revoke all on public.v_bobinas_sem_cadastro from public, anon;
grant select on public.v_bobinas_sem_cadastro to authenticated;

-- 8. Peso por metro das bobinas pela tabela da empresa (o mesmo número do custo do alumínio) --------------------
update public.materials m set kg_por_metro = crm_private.bobina_kg_por_metro_tabela(m.name, m.sku)
  from public.material_categories c
 where c.id = m.category_id and c.name = 'Alumínio bobina'
   and crm_private.bobina_kg_por_metro_tabela(m.name, m.sku) is not null
   and (m.kg_por_metro is null or m.kg_por_metro = coalesce(crm_private.bobina_kg_por_metro(m.name), crm_private.bobina_kg_por_metro(m.sku)));

-- Bobina nova (compra, chegada de material) já entra com o peso por metro.
create or replace function crm_private.material_bobina_peso() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.kg_por_metro is null and exists (select 1 from public.material_categories c where c.id = new.category_id and c.name = 'Alumínio bobina') then
    new.kg_por_metro := crm_private.bobina_kg_por_metro_tabela(new.name, new.sku);
  end if;
  return new;
end $$;
drop trigger if exists materials_bobina_peso on public.materials;
create trigger materials_bobina_peso before insert or update of name, sku, category_id, kg_por_metro on public.materials
  for each row execute function crm_private.material_bobina_peso();

revoke all on function crm_private.num_br(text, boolean) from public, anon, authenticated;
revoke all on function crm_private.num_txt(numeric) from public, anon, authenticated;
revoke all on function crm_private.bobina_medidas(text) from public, anon, authenticated;
revoke all on function crm_private.kg_por_metro_corte(numeric, integer, uuid) from public, anon, authenticated;
revoke all on function crm_private.bobina_kg_por_metro_tabela(text, text) from public, anon, authenticated;
revoke all on function crm_private.escolher_bobina(uuid, numeric, integer) from public, anon, authenticated;
revoke all on function crm_private.stock_order_lines(uuid) from public, anon, authenticated;
revoke all on function crm_private.stock_local_baixa(uuid, uuid) from public, anon, authenticated;
revoke all on function crm_private.stock_consume(uuid, uuid, smallint) from public, anon, authenticated;
revoke all on function crm_private.stock_unconsume(uuid, text, text) from public, anon, authenticated;
revoke all on function crm_private.stock_sync_order(uuid) from public, anon, authenticated;
revoke all on function crm_private.stock_sync_order_safe(uuid) from public, anon, authenticated;
revoke all on function crm_private.stock_sync_from_order() from public, anon, authenticated;
revoke all on function crm_private.stock_sync_from_production() from public, anon, authenticated;
revoke all on function crm_private.stock_sync_from_sale() from public, anon, authenticated;
revoke all on function crm_private.stock_sync_from_sale_row() from public, anon, authenticated;
revoke all on function crm_private.stock_sync_from_client() from public, anon, authenticated;
revoke all on function crm_private.material_bobina_peso() from public, anon, authenticated;

-- 9. Pedidos em aberto que ainda não foram cortados passam a reservar agora.
do $$
declare oid uuid;
begin
  for oid in select o.id from public.orders o
              where o.estoque_automatico and o.operational_status not in ('cancelado', 'finalizado')
              order by o.created_at loop
    perform crm_private.stock_sync_order_safe(oid);
  end loop;
end $$;

commit;
