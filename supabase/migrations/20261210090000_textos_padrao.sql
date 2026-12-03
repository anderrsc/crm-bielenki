-- Textos padrão do sistema, editados pelo dono em Configurações. O texto original fica no código: aqui só o
-- que foi mudado. Não altera orçamentos nem mensagens que já existem. Pode ser rodada mais de uma vez.
begin;

create table if not exists public.system_texts(
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null check (key ~ '^[a-z_]{3,40}$'),
  value text not null check (length(btrim(value)) between 1 and 3000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  primary key (company_id, key)
);
alter table public.system_texts enable row level security;
-- Toda a equipe lê (os formulários usam); só se grava pela função abaixo.
revoke all on public.system_texts from public, anon, authenticated;
grant select on public.system_texts to authenticated;
grant all on public.system_texts to service_role;
drop policy if exists system_texts_read on public.system_texts;
create policy system_texts_read on public.system_texts for select to authenticated
  using (company_id = (select public.current_company_id()));

-- Texto vazio apaga a mudança (volta o original). Validade, rodapé e QR code continuam no cadastro da empresa.
create or replace function public.save_system_texts(p_values jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := public.current_company_id(); item record; v text; before public.companies; after public.companies;
begin
  if c is null or not public.has_role(array['administrador','gerente']::public.app_role[]) then
    raise exception 'Só administrador ou gerente muda os textos padrão' using errcode = '42501';
  end if;
  if jsonb_typeof(p_values) is distinct from 'object' then raise exception 'Dados inválidos'; end if;
  select * into before from public.companies where id = c for update;
  for item in select * from jsonb_each_text(p_values) loop
    v := btrim(replace(coalesce(item.value, ''), E'\r', ''), E' \n\t');
    if length(v) > 3000 then raise exception 'Texto grande demais'; end if;
    if item.key = 'validade_dias' then
      if v !~ '^[0-9]{1,3}$' or v::int not between 1 and 365 then raise exception 'A validade deve ser de 1 a 365 dias'; end if;
      update public.companies set default_validity_days = v::int where id = c;
    elsif item.key = 'rodape_orcamento' then
      update public.companies set quote_footer = v where id = c;
    elsif item.key = 'qr_link' then
      if v <> '' and v !~* '^https?://' then raise exception 'O link do QR code deve começar com http:// ou https://'; end if;
      update public.companies set qr_code_url = nullif(v, '') where id = c;
    elsif item.key = 'qr_legenda' then
      update public.companies set qr_code_label = coalesce(nullif(v, ''), 'Acesse nosso portfólio completo') where id = c;
    elsif item.key in ('prazo_calhas','prazo_esquadrias','prazo_retirada','observacoes_calhas','observacoes_esquadrias',
        'observacao_retirada','formas_pagamento','msg_pix','msg_recibo','msg_recibo_agradecimento','msg_concluido',
        'msg_nao_concluido','msg_pagamento') then
      if v = '' then
        delete from public.system_texts where company_id = c and key = item.key;
      else
        insert into public.system_texts(company_id, key, value, updated_at, updated_by) values (c, item.key, v, now(), auth.uid())
          on conflict (company_id, key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
      end if;
    else
      raise exception 'Texto desconhecido: %', item.key;
    end if;
  end loop;
  -- Rodapé e QR code entram no desenho do impresso: os PDFs guardados precisam ser gerados de novo.
  select * into after from public.companies where id = c;
  if (before.quote_footer, before.qr_code_url, before.qr_code_label) is distinct from (after.quote_footer, after.qr_code_url, after.qr_code_label) then
    update public.quotes set pdf_generated_at = null where company_id = c and pdf_generated_at is not null;
  end if;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'system_texts', c, 'TEXTOS_PADRAO', p_values);
end $$;
revoke all on function public.save_system_texts(jsonb) from public, anon;
grant execute on function public.save_system_texts(jsonb) to authenticated;

create or replace function crm_private.system_text(p_company uuid, p_key text) returns text
language sql stable security definer set search_path=pg_catalog,public as $$
  select value from public.system_texts where company_id = p_company and key = p_key
$$;
revoke all on function crm_private.system_text(uuid,text) from public, anon, authenticated;

-- Orçamento novo, venha de onde vier (tela, Lia, medição), sai com o prazo padrão e as formas já marcadas.
create or replace function crm_private.quote_text_defaults() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare window_frame boolean; methods text;
begin
  if coalesce(btrim(new.installation_deadline), '') = '' then
    select exists(select 1 from public.sale_types where id = new.sale_type_id and name ilike '%esquadr%') into window_frame;
    new.installation_deadline := coalesce(crm_private.system_text(new.company_id,
      case when window_frame then 'prazo_esquadrias' else 'prazo_calhas' end), 'A combinar');
  end if;
  if coalesce(new.payment_methods, '[]'::jsonb) = '[]'::jsonb then
    methods := crm_private.system_text(new.company_id, 'formas_pagamento');
    if methods is not null then new.payment_methods := to_jsonb(string_to_array(methods, ',')); end if;
  end if;
  return new;
end $$;
revoke all on function crm_private.quote_text_defaults() from public, anon, authenticated;
drop trigger if exists quotes_text_defaults on public.quotes;
create trigger quotes_text_defaults before insert on public.quotes
  for each row execute function crm_private.quote_text_defaults();

-- Igual à versão de 20261204090000, agora usando o texto editado quando houver.
create or replace function crm_private.os_queue_message(p_order uuid, p_service uuid, p_kind text, p_key text, p_reason text default null, p_body text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t record; first text; body text; reason text; msg uuid; custom text; hello text; what text;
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
  hello := case when first is null then 'Olá!' else 'Olá, ' || first || '!' end;
  what := case when p_order is null then 'seu serviço' else 'serviço do seu pedido' end;
  body := coalesce(p_body, hello || ' Aqui é da ' || t.company || '.' || E'\n\n' ||
    case p_kind
      when 'concluido' then 'Informamos que o ' || what || ' (' || t.number || ') foi concluído. Recomendamos que faça uma vistoria para verificar se tudo ficou como esperado.'
        || E'\n\n' || 'Pedimos, por gentileza, que nos confirme por aqui se está tudo certo, para registrarmos a sua satisfação e finalizarmos o atendimento. Caso note algo que precise de ajuste, é só responder esta mensagem.' || E'\n\n' || 'Agradecemos a confiança!'
      else 'O ' || what || ' (' || t.number || ') ainda não pôde ser concluído' || reason || '. Não se preocupe: em breve vamos combinar o nosso retorno para finalizá-lo.'
        || E'\n\n' || 'Contamos com a sua compreensão e estamos à disposição.'
    end);
  if p_body is null then
    custom := crm_private.system_text(t.company_id, 'msg_' || p_kind);
    if custom is not null then
      if first is null then custom := regexp_replace(custom, '\{nome\},?[ \t]*', '', 'g'); end if;
      body := left(replace(replace(replace(replace(replace(replace(custom, '{saudacao}', hello), '{nome}', coalesce(first, '')),
        '{empresa}', t.company), '{servico}', what), '{numero}', t.number), '{motivo}', reason), 2000);
    end if;
  end if;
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

commit;
