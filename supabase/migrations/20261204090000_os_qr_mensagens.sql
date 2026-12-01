-- OS com QR code, parte 3: mensagens ao cliente (sempre com aprovação), confirmação de satisfação,
-- aguardando pagamento, conclusão do pedido e lembrete de 2 dias. Aditiva; pode ser rodada de novo.
begin;
set local client_min_messages = warning;

create table if not exists public.os_closings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid references public.orders(id) on delete cascade,
  service_id uuid references public.service_orders(id) on delete cascade,
  stage text not null default 'aguardando_confirmacao' check (stage in ('aguardando_confirmacao','aguardando_pagamento','concluido')),
  installed_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by text,
  without_reply boolean not null default false,
  finished_at timestamptz,
  reminded_at timestamptz,
  check (num_nonnulls(order_id, service_id) = 1)
);
create unique index if not exists os_closings_order on public.os_closings(order_id) where order_id is not null;
create unique index if not exists os_closings_service on public.os_closings(service_id) where service_id is not null;
create index if not exists os_closings_stage on public.os_closings(company_id, stage);

create table if not exists public.os_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  order_id uuid references public.orders(id) on delete cascade,
  service_id uuid references public.service_orders(id) on delete cascade,
  kind text not null check (kind in ('concluido','nao_concluido','pagamento')),
  status text not null default 'pendente' check (status in ('pendente','enviando','enviada','dispensada','falhou')),
  client_name text not null,
  phone text,
  reference text not null,
  body text not null check (length(btrim(body)) between 1 and 2000),
  source_key text not null unique,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz,
  error text,
  check (num_nonnulls(order_id, service_id) = 1)
);
create index if not exists os_messages_status on public.os_messages(company_id, status, created_at);

-- Só administrador e gerente veem; ninguém grava direto.
do $$ declare t text; begin
  foreach t in array array['os_closings','os_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador','gerente']::public.app_role[])))$p$, t || '_select', t);
  end loop;
end $$;

-- Quanto o cliente ainda deve neste pedido ou serviço.
create or replace function crm_private.os_balance(p_order uuid, p_service uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(f.open_amount), 0) from public.financial_entries f
  where f.entry_type = 'receber' and f.status <> 'cancelado' and (
    (p_order is not null and f.sale_id = (select sale_id from public.orders where id = p_order))
    or (p_service is not null and f.id = (select financial_entry_id from public.service_orders where id = p_service)))
$$;
revoke all on function crm_private.os_balance(uuid,uuid) from public, anon, authenticated;

-- Coloca uma mensagem na fila de aprovação. source_key impede repetir a mesma.
create or replace function crm_private.os_queue_message(p_order uuid, p_service uuid, p_kind text, p_key text, p_reason text default null, p_body text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t record; first text; body text; reason text; msg uuid;
begin
  select o.company_id, o.order_number as number, 'pedido ' || o.order_number as reference, c.name, coalesce(nullif(c.whatsapp,''), c.phone) as phone,
      coalesce(nullif(co.trade_name,''), co.name) as company into t
    from public.orders o join public.clients c on c.id = o.client_id join public.companies co on co.id = o.company_id where o.id = p_order;
  if p_service is not null then
    select s.company_id, s.service_number as number, 'serviço ' || s.service_number as reference, c.name, coalesce(nullif(s.phone,''), nullif(c.whatsapp,''), c.phone) as phone,
        coalesce(nullif(co.trade_name,''), co.name) as company into t
      from public.service_orders s join public.clients c on c.id = s.client_id join public.companies co on co.id = s.company_id where s.id = p_service;
  end if;
  if t.company_id is null then return null; end if;
  first := split_part(btrim(t.name), ' ', 1);
  if first = '' or first ~* '^contato$' then first := null; end if;
  reason := case p_reason when 'Chuva' then ' por causa das condições do tempo' when 'Falta de peça' then ', pois precisamos providenciar uma peça'
    when 'Cliente ausente' then ', pois não conseguimos atendimento no local' when 'Ajuste de medida' then ', pois será necessário um ajuste de medida' else '' end;
  body := coalesce(p_body, case when first is null then 'Olá!' else 'Olá, ' || first || '!' end || ' Aqui é da ' || t.company || '.' || E'\n\n' ||
    case p_kind
      when 'concluido' then 'Informamos que o ' || case when p_order is null then 'seu serviço' else 'serviço do seu pedido' end || ' (' || t.number || ') foi concluído. Recomendamos que faça uma vistoria para verificar se tudo ficou como esperado.'
        || E'\n\n' || 'Pedimos, por gentileza, que nos confirme por aqui se está tudo certo, para registrarmos a sua satisfação e finalizarmos o atendimento. Caso note algo que precise de ajuste, é só responder esta mensagem.' || E'\n\n' || 'Agradecemos a confiança!'
      else 'O ' || case when p_order is null then 'seu serviço' else 'serviço do seu pedido' end || ' (' || t.number || ') ainda não pôde ser concluído' || reason || '. Não se preocupe: em breve vamos combinar o nosso retorno para finalizá-lo.'
        || E'\n\n' || 'Contamos com a sua compreensão e estamos à disposição.'
    end);
  -- Uma mensagem nova torna sem sentido as pendentes anteriores sobre o mesmo pedido.
  update public.os_messages set status = 'dispensada'
    where status in ('pendente','falhou') and (order_id = p_order or service_id = p_service) and source_key <> p_key
      and (kind = p_kind or (p_kind = 'concluido' and kind = 'nao_concluido'));
  insert into public.os_messages(company_id, order_id, service_id, kind, client_name, phone, reference, body, source_key)
  values (t.company_id, p_order, p_service, p_kind, t.name, t.phone, t.reference, body, p_key)
  on conflict (source_key) do nothing returning id into msg;
  return msg;
end $$;
revoke all on function crm_private.os_queue_message(uuid,uuid,text,text,text,text) from public, anon, authenticated;

create or replace function crm_private.os_finish(p_closing uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.os_closings;
begin
  update public.os_closings set stage = 'concluido', finished_at = now() where id = p_closing and stage <> 'concluido' returning * into c;
  if c.id is null then return; end if;
  update public.os_messages set status = 'dispensada' where status in ('pendente','falhou') and (order_id = c.order_id or service_id = c.service_id) and kind <> 'concluido';
  if c.order_id is not null then
    update public.orders set operational_status = 'finalizado', next_action = null, next_action_date = null, updated_at = now() where id = c.order_id and operational_status <> 'cancelado';
  end if;
end $$;
revoke all on function crm_private.os_finish(uuid) from public, anon, authenticated;

-- Instalação, retirada ou serviço concluído: abre o acompanhamento.
create or replace function crm_private.os_start_closing(p_order uuid, p_service uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.os_closings; pickup boolean := coalesce((select s.pickup from public.factory_sheets s where s.order_id = p_order), false); comp uuid;
begin
  comp := coalesce((select company_id from public.orders where id = p_order), (select company_id from public.service_orders where id = p_service));
  insert into public.os_closings(company_id, order_id, service_id, stage)
  select comp, p_order, p_service, case when pickup then 'aguardando_pagamento' else 'aguardando_confirmacao' end
  where not exists(select 1 from public.os_closings where order_id = p_order or service_id = p_service)
  returning * into c;
  if c.id is null then return; end if;
  if pickup then
    -- Retirada: sem pesquisa; só falta o pagamento (clientes com carteira ficam aguardando).
    if crm_private.os_balance(p_order, null) <= 0 then perform crm_private.os_finish(c.id); end if;
  else
    perform crm_private.os_queue_message(p_order, p_service, 'concluido', 'concluido:' || coalesce(p_order, p_service));
    if p_order is not null then update public.orders set next_action = 'Aguardando o cliente confirmar o serviço', next_action_date = current_date + 2 where id = p_order; end if;
  end if;
end $$;
revoke all on function crm_private.os_start_closing(uuid,uuid) from public, anon, authenticated;

create or replace function crm_private.os_order_installed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.installation_status = 'concluida' and old.installation_status is distinct from new.installation_status and new.operational_status <> 'cancelado' then
    perform crm_private.os_start_closing(new.id, null);
  end if;
  return null;
end $$;
revoke all on function crm_private.os_order_installed() from public, anon, authenticated;
-- Adiado para o fim da operação: o saldo e o lançamento final já estão gravados.
drop trigger if exists os_order_installed on public.orders;
create constraint trigger os_order_installed after update on public.orders deferrable initially deferred
  for each row execute function crm_private.os_order_installed();

create or replace function crm_private.os_service_done() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'concluido' and old.status is distinct from new.status then perform crm_private.os_start_closing(null, new.id); end if;
  return null;
end $$;
revoke all on function crm_private.os_service_done() from public, anon, authenticated;
drop trigger if exists os_service_done on public.service_orders;
create constraint trigger os_service_done after update on public.service_orders deferrable initially deferred
  for each row execute function crm_private.os_service_done();

-- "Não concluído" no QR: mensagem para o cliente, sem a anotação interna. Nada muda no financeiro.
create or replace function crm_private.os_not_done() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.step = 'nao_concluido' then
    perform crm_private.os_queue_message(new.order_id, new.service_id, 'nao_concluido', 'nao_concluido:' || new.id, new.details->>'motivo');
  end if;
  return null;
end $$;
revoke all on function crm_private.os_not_done() from public, anon, authenticated;
drop trigger if exists os_not_done on public.install_events;
create trigger os_not_done after insert on public.install_events for each row execute function crm_private.os_not_done();

-- Baixa no financeiro: saldo zerado conclui; estorno volta para aguardando pagamento.
create or replace function crm_private.os_payment_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.os_closings;
begin
  for c in select * from public.os_closings x where
      (new.sale_id is not null and x.order_id in (select id from public.orders where sale_id = new.sale_id))
      or x.service_id in (select id from public.service_orders where financial_entry_id = new.id) loop
    if c.stage = 'aguardando_pagamento' and crm_private.os_balance(c.order_id, c.service_id) <= 0 then
      perform crm_private.os_finish(c.id);
    elsif c.stage = 'concluido' and new.paid_amount < old.paid_amount and crm_private.os_balance(c.order_id, c.service_id) > 0 then
      update public.os_closings set stage = 'aguardando_pagamento', finished_at = null where id = c.id;
      if c.order_id is not null then update public.orders set next_action = 'Pagamento estornado: receber o saldo', next_action_date = current_date where id = c.order_id; end if;
    end if;
  end loop;
  return null;
end $$;
revoke all on function crm_private.os_payment_changed() from public, anon, authenticated;
drop trigger if exists os_payment_changed on public.financial_entries;
create trigger os_payment_changed after update of paid_amount, total_amount, status on public.financial_entries
  for each row execute function crm_private.os_payment_changed();

-- ───────────────────────── Ações (tela: gerência; Lia: servidor) ─────────────────────────
create or replace function crm_private.os_confirm(p_closing uuid, p_company uuid, p_who text, p_without_reply boolean) returns text
language plpgsql security definer set search_path = public as $$
declare c public.os_closings;
begin
  select * into c from public.os_closings where id = p_closing and company_id = p_company for update;
  if c.id is null then raise exception 'Acompanhamento não encontrado'; end if;
  if c.stage <> 'aguardando_confirmacao' then return c.stage; end if;
  update public.os_closings set stage = 'aguardando_pagamento', confirmed_at = now(), confirmed_by = p_who, without_reply = p_without_reply where id = c.id;
  update public.os_messages set status = 'dispensada' where status in ('pendente','falhou') and kind = 'concluido' and (order_id = c.order_id or service_id = c.service_id);
  if crm_private.os_balance(c.order_id, c.service_id) <= 0 then
    perform crm_private.os_finish(c.id); return 'concluido';
  end if;
  if c.order_id is not null then update public.orders set next_action = 'Aguardando pagamento: enviar os dados ao cliente', next_action_date = current_date where id = c.order_id; end if;
  return 'aguardando_pagamento';
end $$;
revoke all on function crm_private.os_confirm(uuid,uuid,text,boolean) from public, anon, authenticated;

create or replace function crm_private.os_require_manager() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if public.current_company_id() is null or not public.has_role(array['administrador','gerente']::public.app_role[]) then
    raise exception 'Somente a gerência faz isso' using errcode = '42501'; end if;
  return public.current_company_id();
end $$;
revoke all on function crm_private.os_require_manager() from public, anon, authenticated;

create or replace function public.os_confirm_satisfaction(p_closing_id uuid, p_without_reply boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid := crm_private.os_require_manager();
begin
  return crm_private.os_confirm(p_closing_id, c, (select full_name from public.profiles where id = auth.uid()), p_without_reply);
end $$;

create or replace function public.os_add_payment_message(p_closing_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid := crm_private.os_require_manager(); x public.os_closings;
begin
  select * into x from public.os_closings where id = p_closing_id and company_id = c for update;
  if x.id is null or x.stage <> 'aguardando_pagamento' then raise exception 'Este atendimento não está aguardando pagamento'; end if;
  return crm_private.os_queue_message(x.order_id, x.service_id, 'pagamento', 'pagamento:' || x.id || ':' || gen_random_uuid(), null, left(btrim(p_body), 2000));
end $$;

-- Trava a mensagem para envio: dois cliques (ou tela e Lia juntas) não enviam duas vezes.
create or replace function crm_private.os_claim(p_id uuid, p_company uuid, p_profile uuid, p_body text) returns public.os_messages
language plpgsql security definer set search_path = public as $$
declare m public.os_messages;
begin
  update public.os_messages set status = 'enviando', claimed_at = now(), decided_by = p_profile, error = null,
      body = coalesce(nullif(left(btrim(p_body), 2000), ''), body)
    where id = p_id and company_id = p_company
      and (status in ('pendente','falhou') or (status = 'enviando' and claimed_at < now() - interval '10 minutes'))
    returning * into m;
  return m;
end $$;
revoke all on function crm_private.os_claim(uuid,uuid,uuid,text) from public, anon, authenticated;

create or replace function public.os_claim_message(p_id uuid, p_body text default null) returns public.os_messages
language plpgsql security definer set search_path = public as $$
declare c uuid := crm_private.os_require_manager();
begin return crm_private.os_claim(p_id, c, auth.uid(), p_body); end $$;

create or replace function public.os_dismiss_message(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid := crm_private.os_require_manager();
begin
  update public.os_messages set status = 'dispensada', decided_by = auth.uid() where id = p_id and company_id = c and status in ('pendente','falhou');
end $$;

create or replace function public.os_lia_claim_message(p_company uuid, p_profile uuid, p_id uuid) returns public.os_messages
language sql security definer set search_path = public as $$ select (crm_private.os_claim(p_id, p_company, p_profile, null)).* $$;

create or replace function public.os_lia_confirm(p_company uuid, p_profile uuid, p_closing_id uuid) returns text
language sql security definer set search_path = public as $$
  select crm_private.os_confirm(p_closing_id, p_company, coalesce((select full_name from public.profiles where id = p_profile and company_id = p_company), 'Lia'), false)
$$;

create or replace function public.os_message_result(p_id uuid, p_error text default null) returns void
language sql security definer set search_path = public as $$
  update public.os_messages set status = case when p_error is null then 'enviada' else 'falhou' end,
    sent_at = case when p_error is null then now() end, error = left(p_error, 400) where id = p_id and status = 'enviando'
$$;

-- Aviso "instalação concluída" vindo das telas antigas (produção): só enfileira para aprovação.
create or replace function public.os_queue_installed(p_order_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from public.os_closings where order_id = p_order_id) or not exists(select 1 from public.orders where id = p_order_id) then return false; end if;
  perform crm_private.os_start_closing(p_order_id, null);
  return true;
end $$;

-- Sem resposta em 2 dias: devolve (uma vez) para o sistema avisar a gerência.
create or replace function public.os_collect_reminders() returns table(company_id uuid, reference text, client_name text, message_sent boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare r record; ref text; who text; sent timestamptz;
begin
  for r in select x.* from public.os_closings x where x.stage = 'aguardando_confirmacao' and x.reminded_at is null
      and coalesce((select max(m.sent_at) from public.os_messages m where m.kind = 'concluido' and (m.order_id = x.order_id or m.service_id = x.service_id)), x.installed_at) < now() - interval '2 days'
    order by x.installed_at limit 20 for update skip locked loop
    select max(m.sent_at) into sent from public.os_messages m where m.kind = 'concluido' and (m.order_id = r.order_id or m.service_id = r.service_id);
    select coalesce('pedido ' || o.order_number, ''), c.name into ref, who from public.orders o join public.clients c on c.id = o.client_id where o.id = r.order_id;
    if r.service_id is not null then
      select 'serviço ' || s.service_number, c.name into ref, who from public.service_orders s join public.clients c on c.id = s.client_id where s.id = r.service_id;
    end if;
    update public.os_closings set reminded_at = now() where id = r.id;
    perform crm_private.notify_team(r.company_id, 'os-sem-resposta:' || r.id, 'Cliente sem resposta há 2 dias', who || ' · ' || ref, '/ordens-servico/pos-instalacao');
    company_id := r.company_id; reference := ref; client_name := who; message_sent := sent is not null; return next;
  end loop;
end $$;

-- Painel da tela de pós-instalação (com o saldo de cada um).
create or replace function public.os_closing_board() returns table(id uuid, order_id uuid, service_id uuid, sale_id uuid, stage text, reference text, client_name text,
  installed_at timestamptz, confirmed_at timestamptz, confirmed_by text, without_reply boolean, finished_at timestamptz, balance numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare c uuid := crm_private.os_require_manager();
begin
  return query
  select x.id, x.order_id, x.service_id, o.sale_id, x.stage, coalesce('pedido ' || o.order_number, 'serviço ' || s.service_number),
    cl.name, x.installed_at, x.confirmed_at, x.confirmed_by, x.without_reply, x.finished_at, crm_private.os_balance(x.order_id, x.service_id)
  from public.os_closings x
  left join public.orders o on o.id = x.order_id
  left join public.service_orders s on s.id = x.service_id
  join public.clients cl on cl.id = coalesce(o.client_id, s.client_id)
  where x.company_id = c and (x.stage <> 'concluido' or x.finished_at > now() - interval '15 days')
  order by x.installed_at;
end $$;

do $$ declare f text; begin
  foreach f in array array['os_confirm_satisfaction(uuid,boolean)','os_add_payment_message(uuid,text)','os_claim_message(uuid,text)','os_dismiss_message(uuid)','os_closing_board()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['os_lia_claim_message(uuid,uuid,uuid)','os_lia_confirm(uuid,uuid,uuid)','os_message_result(uuid,text)','os_queue_installed(uuid)','os_collect_reminders()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
