-- Contrato da obra e entrada. O modelo e os contratos ficam só no banco (têm valores e dados de clientes) e
-- quem acessa o Financeiro lê e edita. Pode ser rodada mais de uma vez.
begin;

create table if not exists public.contract_templates(
  company_id uuid primary key references public.companies(id) on delete cascade,
  title text not null default 'Contrato de fabricação e instalação de esquadrias de alumínio',
  contractor text not null default '',
  signer text not null default '',
  intro text not null default '',
  blocks jsonb not null default '[]'::jsonb check (jsonb_typeof(blocks) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);

create table if not exists public.contracts(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  version integer not null,
  status text not null default 'rascunho' check (status in ('rascunho','assinado','substituido')),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  total numeric(14,2) not null default 0 check (total >= 0),
  entry_amount numeric(14,2) not null default 0 check (entry_amount >= 0),
  signed_on date,
  signed_file_path text,
  signed_file_name text,
  signed_by uuid references public.profiles(id),
  launched_at timestamptz,
  launched_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  unique(order_id, version)
);
create unique index if not exists contracts_one_draft on public.contracts(order_id) where status = 'rascunho';
create unique index if not exists contracts_one_signed on public.contracts(order_id) where status = 'assinado';

alter table public.contract_templates enable row level security;
alter table public.contracts enable row level security;
-- Só leitura direta; toda gravação passa pelas funções abaixo.
revoke all on public.contract_templates, public.contracts from public, anon, authenticated;
grant select on public.contract_templates, public.contracts to authenticated;
drop policy if exists contract_templates_read on public.contract_templates;
create policy contract_templates_read on public.contract_templates for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('financial_entries','select')));
drop policy if exists contracts_read on public.contracts;
create policy contracts_read on public.contracts for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('financial_entries','select')));

create or replace function crm_private.require_contract_access() returns uuid
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.current_company_id() is null or not public.has_table_access('financial_entries','select') then
    raise exception 'Contratos são de quem tem acesso ao Financeiro' using errcode = '42501';
  end if;
  return public.current_company_id();
end $$;
revoke all on function crm_private.require_contract_access() from public, anon, authenticated;

create or replace function public.save_contract_template(p_payload jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := crm_private.require_contract_access();
begin
  if jsonb_typeof(p_payload->'blocks') is distinct from 'array' or jsonb_array_length(p_payload->'blocks') > 300
     or length(p_payload::text) > 300000 then
    raise exception 'Modelo inválido ou grande demais';
  end if;
  insert into public.contract_templates(company_id, title, contractor, signer, intro, blocks, updated_at, updated_by)
    values (c, coalesce(nullif(btrim(p_payload->>'title'),''), 'Contrato'), coalesce(p_payload->>'contractor',''),
      coalesce(p_payload->>'signer',''), coalesce(p_payload->>'intro',''), p_payload->'blocks', now(), auth.uid())
    on conflict (company_id) do update set title = excluded.title, contractor = excluded.contractor, signer = excluded.signer,
      intro = excluded.intro, blocks = excluded.blocks, updated_at = now(), updated_by = auth.uid();
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'contract_templates', c, 'CONTRATO_MODELO', jsonb_build_object('clausulas', jsonb_array_length(p_payload->'blocks')));
end $$;

-- Grava o rascunho do pedido. Se a versão atual já está assinada, nasce uma versão nova e a assinada continua valendo.
create or replace function public.save_contract(p_order_id uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := crm_private.require_contract_access(); o public.orders; existing uuid; v_total numeric; v_entry numeric;
begin
  select * into o from public.orders where id = p_order_id and company_id = c for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  if o.operational_status = 'cancelado' then raise exception 'Pedido cancelado'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(p_data->'items') is distinct from 'array'
     or jsonb_typeof(p_data->'blocks') is distinct from 'array' or jsonb_typeof(p_data->'entry') is distinct from 'array'
     or jsonb_typeof(p_data->'balance') is distinct from 'array' or length(p_data::text) > 500000 then
    raise exception 'Contrato inválido ou grande demais';
  end if;
  if exists(select 1 from jsonb_array_elements((p_data->'entry') || (p_data->'balance')) x
            where coalesce((x->>'amount')::numeric, 0) < 0) then
    raise exception 'Valor de pagamento negativo';
  end if;
  v_total := round(coalesce((p_data->>'total')::numeric, 0), 2);
  select round(coalesce(sum((x->>'amount')::numeric), 0), 2) into v_entry from jsonb_array_elements(p_data->'entry') x;
  select id into existing from public.contracts where order_id = o.id and status = 'rascunho';
  if existing is null then
    insert into public.contracts(company_id, order_id, version, data, total, entry_amount, created_by, updated_by)
      values (c, o.id, (select coalesce(max(version), 0) + 1 from public.contracts where order_id = o.id), p_data, v_total, v_entry, auth.uid(), auth.uid())
      returning id into existing;
    insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
      values (c, auth.uid(), 'contracts', existing, 'CONTRATO_CRIADO', jsonb_build_object('pedido', o.id));
  else
    update public.contracts set data = p_data, total = v_total, entry_amount = v_entry, updated_at = now(), updated_by = auth.uid()
      where id = existing;
  end if;
  return existing;
end $$;

create or replace function public.delete_contract_draft(p_contract_id uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := crm_private.require_contract_access(); k public.contracts;
begin
  select * into k from public.contracts where id = p_contract_id and company_id = c for update;
  if k.id is null or k.status <> 'rascunho' then raise exception 'Só um rascunho pode ser apagado'; end if;
  delete from public.contracts where id = k.id;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'contracts', k.id, 'CONTRATO_RASCUNHO_APAGADO', jsonb_build_object('versao', k.version));
end $$;

-- Marca como assinado (com ou sem arquivo) ou troca o arquivo de um contrato já assinado.
create or replace function public.sign_contract(p_contract_id uuid, p_signed_on date, p_path text default null, p_name text default null) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := crm_private.require_contract_access(); k public.contracts;
begin
  select * into k from public.contracts where id = p_contract_id and company_id = c for update;
  if k.id is null then raise exception 'Contrato não encontrado'; end if;
  if k.status = 'substituido' then raise exception 'Esta versão foi substituída'; end if;
  if p_signed_on is null or p_signed_on > current_date + 1 then raise exception 'Informe a data da assinatura'; end if;
  if p_path is not null and p_path not like c::text || '/' || k.order_id::text || '/%' then raise exception 'Arquivo inválido'; end if;
  update public.contracts set status = 'substituido', updated_at = now(), updated_by = auth.uid()
    where order_id = k.order_id and status = 'assinado' and id <> k.id;
  update public.contracts set status = 'assinado', signed_on = p_signed_on,
      signed_file_path = coalesce(p_path, signed_file_path), signed_file_name = case when p_path is null then signed_file_name else left(p_name, 160) end,
      signed_by = auth.uid(), updated_at = now(), updated_by = auth.uid()
    where id = k.id;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'contracts', k.id, 'CONTRATO_ASSINADO', jsonb_build_object('versao', k.version, 'data', p_signed_on, 'com_arquivo', p_path is not null));
end $$;

-- Desfaz uma marcação errada. O arquivo continua guardado; a versão assinada anterior volta a valer.
create or replace function public.unsign_contract(p_contract_id uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := crm_private.require_contract_access(); k public.contracts; previous uuid;
begin
  select * into k from public.contracts where id = p_contract_id and company_id = c for update;
  if k.id is null or k.status <> 'assinado' then raise exception 'Este contrato não está assinado'; end if;
  if exists(select 1 from public.contracts where order_id = k.order_id and status = 'rascunho') then
    raise exception 'Apague o rascunho da versão nova antes de desfazer a assinatura';
  end if;
  update public.contracts set status = 'rascunho', signed_on = null, signed_by = null, signed_file_path = null, signed_file_name = null,
      launched_at = null, launched_by = null, updated_at = now(), updated_by = auth.uid()
    where id = k.id;
  select id into previous from public.contracts where order_id = k.order_id and status = 'substituido' and signed_on is not null
    order by version desc limit 1;
  update public.contracts set status = 'assinado', updated_at = now(), updated_by = auth.uid() where id = previous;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'contracts', k.id, 'CONTRATO_ASSINATURA_DESFEITA', jsonb_build_object('versao', k.version));
end $$;

-- Lança a entrada e o saldo do contrato assinado como parcelas da conta a receber da venda.
-- Não registra pagamento nenhum; o que já foi pago é distribuído pelas parcelas na ordem.
create or replace function public.launch_contract_installments(p_contract_id uuid) returns integer
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid := crm_private.require_contract_access(); k public.contracts; e public.financial_entries; o public.orders;
  part record; n integer := 0; total_parts numeric := 0; remaining numeric; part_paid numeric; first_open date; found_entries integer;
begin
  perform public.require_table_access('financial_entries','update');
  select * into k from public.contracts where id = p_contract_id and company_id = c for update;
  if k.id is null or k.status <> 'assinado' then raise exception 'Marque o contrato como assinado antes de lançar as parcelas'; end if;
  select * into o from public.orders where id = k.order_id and company_id = c;
  select count(*) into found_entries from public.financial_entries
    where company_id = c and sale_id = o.sale_id and entry_type = 'receber' and origin = 'venda' and status <> 'cancelado';
  if found_entries <> 1 then raise exception 'A venda precisa ter uma única conta a receber; ajuste no Financeiro'; end if;
  select * into e from public.financial_entries
    where company_id = c and sale_id = o.sale_id and entry_type = 'receber' and origin = 'venda' and status <> 'cancelado' for update;

  select coalesce(sum(round((x.value->>'amount')::numeric, 2)), 0), count(*) into total_parts, n
    from jsonb_array_elements((k.data->'entry') || (k.data->'balance')) x where coalesce((x.value->>'amount')::numeric, 0) > 0;
  if n = 0 or n > 60 then raise exception 'Informe de 1 a 60 parcelas no contrato'; end if;
  if abs(total_parts - e.total_amount) > 0.005 then
    raise exception 'As parcelas do contrato somam % e a conta a receber é de %. Ajuste o contrato ou a venda.', total_parts, e.total_amount;
  end if;
  if exists(select 1 from jsonb_array_elements(k.data->'balance') x
            where coalesce((x->>'amount')::numeric, 0) > 0 and nullif(x->>'due', '') is null) then
    raise exception 'Informe o vencimento previsto de cada parcela do saldo';
  end if;

  delete from public.financial_installments where financial_entry_id = e.id;
  remaining := e.paid_amount; n := 0;
  for part in
    select round((x.value->>'amount')::numeric, 2) as amount, coalesce(nullif(x.value->>'due', '')::date, k.signed_on) as due
      from jsonb_array_elements((k.data->'entry') || (k.data->'balance')) with ordinality x(value, position)
      where coalesce((x.value->>'amount')::numeric, 0) > 0
      order by x.position
  loop
    n := n + 1;
    part_paid := least(part.amount, greatest(remaining, 0)); remaining := remaining - part_paid;
    if part_paid < part.amount then first_open := least(first_open, part.due); end if;
    insert into public.financial_installments(company_id, financial_entry_id, installment_number, amount, due_date, paid_amount, status)
      values (c, e.id, n, part.amount, part.due, part_paid,
        case when part_paid >= part.amount then 'paga' when part_paid > 0 then 'parcial' when part.due < current_date then 'vencida' else 'aberta' end);
  end loop;
  update public.financial_entries set installment_count = n,
      first_installment_due_date = (select due_date from public.financial_installments where financial_entry_id = e.id and installment_number = 1),
      due_date = coalesce(first_open, due_date)
    where id = e.id;
  update public.contracts set launched_at = now(), launched_by = auth.uid(), updated_at = now(), updated_by = auth.uid() where id = k.id;
  insert into public.audit_logs(company_id,profile_id,table_name,record_id,action,new_data)
    values (c, auth.uid(), 'contracts', k.id, 'CONTRATO_PARCELAS', jsonb_build_object('parcelas', n, 'conta', e.id));
  return n;
end $$;

revoke all on function public.save_contract_template(jsonb), public.save_contract(uuid,jsonb), public.delete_contract_draft(uuid),
  public.sign_contract(uuid,date,text,text), public.unsign_contract(uuid), public.launch_contract_installments(uuid) from public, anon;
grant execute on function public.save_contract_template(jsonb), public.save_contract(uuid,jsonb), public.delete_contract_draft(uuid),
  public.sign_contract(uuid,date,text,text), public.unsign_contract(uuid), public.launch_contract_installments(uuid) to authenticated;

-- Arquivo do contrato assinado: pasta empresa/pedido, só para quem acessa o Financeiro.
insert into storage.buckets(id,name,public,file_size_limit)
values('contracts','contracts',false,10485760)
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit;

drop policy if exists contract_storage_read on storage.objects;
create policy contract_storage_read on storage.objects for select to authenticated
using(bucket_id='contracts' and (storage.foldername(name))[1]=(select public.current_company_id())::text and (select public.has_table_access('financial_entries','select')));
drop policy if exists contract_storage_add on storage.objects;
create policy contract_storage_add on storage.objects for insert to authenticated
with check(bucket_id='contracts' and (storage.foldername(name))[1]=(select public.current_company_id())::text and (select public.has_table_access('financial_entries','select'))
  and exists(select 1 from public.orders o where o.id::text=(storage.foldername(name))[2] and o.company_id=(select public.current_company_id())));
drop policy if exists contract_storage_remove on storage.objects;
create policy contract_storage_remove on storage.objects for delete to authenticated
using(bucket_id='contracts' and (storage.foldername(name))[1]=(select public.current_company_id())::text and (select public.has_table_access('financial_entries','select'))
  and not exists(select 1 from public.contracts k where k.signed_file_path=name));

-- Trilha: contrato assinado conclui a etapa 2; com contrato assinado, a entrada se conclui no valor combinado.
create or replace function crm_private.sync_work_stages(p_order uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.orders; paid numeric; total numeric; bought boolean; glass boolean; received boolean;
  produced boolean; producing boolean; agreed numeric; signed boolean; drafting boolean;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado') then return; end if;
  if not exists(select 1 from public.order_checklist_items where order_id = o.id and stage_key is not null) then return; end if;
  select s.paid_amount, s.total into paid, total from public.sales s where s.id = o.sale_id;
  select coalesce(bool_or(k.status = 'assinado'), false), coalesce(bool_or(k.status = 'rascunho'), false),
         max(k.entry_amount) filter (where k.status = 'assinado')
    into signed, drafting, agreed from public.contracts k where k.order_id = o.id;
  select coalesce(bool_or(lower(coalesce(i.category,'')) not like 'vidro%'), false),
         coalesce(bool_or(lower(coalesce(i.category,'')) like 'vidro%'), false),
         coalesce(bool_or(i.received_quantity > 0 and lower(coalesce(i.category,'')) not like 'vidro%'), false)
    into bought, glass, received
    from public.purchase_order_items i join public.purchase_orders po on po.id = i.purchase_order_id
    where coalesce(i.order_id, po.order_id) = o.id and po.company_id = o.company_id
      and po.status not in ('cancelado','cancelada') and i.status not in ('cancelado','cancelada');
  select count(*) > 0 and bool_and(p.current_step > case when p.flow_type = 'esquadrias' then 9 else 7 end),
         coalesce(bool_or(p.current_step > 1 or p.started_at is not null), false)
    into produced, producing
    from public.production_orders p where p.order_id = o.id and p.status <> 'cancelado';

  with evidence(stage_key, target) as (values
    ('contrato', case when signed then 'concluido' when drafting then 'em_andamento' else 'pendente' end),
    ('entrada', case
      when coalesce(agreed,0) > 0 then case when paid >= agreed - 0.005 then 'concluido' when coalesce(paid,0) > 0 then 'em_andamento' else 'pendente' end
      when coalesce(total,0) > 0 and paid >= total * 0.5 - 0.005 then 'concluido' when coalesce(paid,0) > 0 then 'em_andamento' else 'pendente' end),
    ('medidas', case when o.op_stage in ('aguardando_liberacao_corte','liberado_corte') then 'concluido'
      when o.op_stage in ('aguardando_conferencia','aguardando_validacao','revisar_orcamento') then 'em_andamento' else 'pendente' end),
    ('compra', case when bought then 'em_andamento' else 'pendente' end),
    ('conferencia_material', case when received then 'em_andamento' else 'pendente' end),
    ('vidros', case when glass then 'em_andamento' else 'pendente' end),
    ('producao', case when produced then 'concluido' when producing then 'em_andamento' else 'pendente' end),
    ('pronto_instalar', case when produced then 'em_andamento' else 'pendente' end),
    ('instalado', case when o.installation_status = 'concluida' then 'concluido' when o.installation_status = 'em_andamento' then 'em_andamento' else 'pendente' end)
  )
  update public.order_checklist_items i set
      status = e.target::public.checklist_status,
      state_source = case when e.target = 'pendente' then null else 'auto' end,
      completed_at = case when e.target = 'concluido' then coalesce(i.completed_at, now()) end,
      completed_by = null, waiting_reason = null, waiting_note = null, waiting_until = null
    from evidence e
    where i.order_id = o.id and i.stage_key = e.stage_key and not i.skipped and i.status::text <> e.target
      and (i.state_source is distinct from 'manual' or (i.status::text in ('em_andamento','bloqueado') and e.target = 'concluido'));
end $$;
revoke all on function crm_private.sync_work_stages(uuid) from public, anon, authenticated;

create or replace function crm_private.contract_work_sync() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op = 'DELETE' then perform crm_private.sync_work_stages(old.order_id);
  else perform crm_private.sync_work_stages(new.order_id); end if;
  return null;
end $$;
revoke all on function crm_private.contract_work_sync() from public, anon, authenticated;
drop trigger if exists contracts_work_sync on public.contracts;
create trigger contracts_work_sync after insert or delete or update of status, entry_amount on public.contracts
  for each row execute function crm_private.contract_work_sync();

commit;
