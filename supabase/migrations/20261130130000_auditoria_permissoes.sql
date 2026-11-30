-- Auditoria geral de 30/11/2026: permissões. Aditiva e pode ser rodada mais de uma vez.
begin;
set local client_min_messages = warning;

-- 1. Contas de recebimento (chave Pix): todos da empresa veem; só quem mexe no financeiro altera.
drop policy if exists receiving_accounts_rls on public.receiving_accounts;
drop policy if exists receiving_accounts_select on public.receiving_accounts;
drop policy if exists receiving_accounts_write on public.receiving_accounts;
create policy receiving_accounts_select on public.receiving_accounts for select
  using (company_id = (select public.current_company_id()));
create policy receiving_accounts_write on public.receiving_accounts for all
  using (company_id = (select public.current_company_id()) and (select public.has_table_access('financial_entries','update')))
  with check (company_id = (select public.current_company_id()) and (select public.has_table_access('financial_entries','update')));

-- 2. Cargo de administrador: só administrador dá, troca ou tira (também pela API direta).
create or replace function crm_private.guard_admin_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and ((tg_op <> 'DELETE' and new.role = 'administrador') or (tg_op <> 'INSERT' and old.role = 'administrador'))
     and not public.has_role(array['administrador']::public.app_role[])
     -- Empresa ainda sem administrador (cadastro inicial): o primeiro entra.
     and exists (select 1 from public.user_roles x where x.company_id = coalesce(new.company_id, old.company_id) and x.role = 'administrador') then
    raise exception 'Só um administrador altera o cargo de administrador' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
revoke all on function crm_private.guard_admin_role() from public;
drop trigger if exists guard_admin_role on public.user_roles;
create trigger guard_admin_role before insert or update or delete on public.user_roles
  for each row execute function crm_private.guard_admin_role();

-- Funcionário desativado perde o cargo na hora (has_role passa a conferir o status).
create or replace function public.has_role(roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.user_roles ur join public.profiles p on p.id = ur.profile_id
                where ur.profile_id = auth.uid() and ur.role = any(roles) and p.status = 'ativo')
$$;

-- 3. Histórico não se edita nem se apaga pela tela.
drop policy if exists audit_logs_update on public.audit_logs;
drop policy if exists audit_logs_delete on public.audit_logs;

-- 4. Preços: todos da empresa leem; só quem pode alterar a tabela de preços grava.
CREATE OR REPLACE FUNCTION public.bulk_save_prices(p_rows jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  row_data jsonb;
  v_cid uuid;
  v_cut integer;
  v_category text;
begin
  perform public.require_table_access('gutter_prices','update');
  v_cid := public.current_company_id();
  if v_cid is null then raise exception 'Empresa não encontrada'; end if;

  for row_data in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    v_cut := nullif(row_data->>'cut_mm','')::integer;
    v_category := coalesce(nullif(row_data->>'category',''), public.gutter_catalog_category(row_data->>'product'));

    if (row_data->>'id') is not null and (row_data->>'id') <> '' then
      update public.gutter_prices set
        product          = coalesce(nullif(row_data->>'product',''), product),
        category         = v_category,
        item_type        = coalesce(nullif(row_data->>'item_type',''), public.gutter_catalog_item_type(v_category)),
        thickness        = nullif(row_data->>'thickness',''),
        cut_mm           = v_cut,
        unit             = coalesce(nullif(row_data->>'unit',''), unit),
        color            = nullif(row_data->>'color',''),
        unit_price       = coalesce(nullif(row_data->>'unit_price','')::numeric, unit_price),
        labor_price      = coalesce(nullif(row_data->>'labor_price','')::numeric, labor_price),
        paint_price      = coalesce(nullif(row_data->>'paint_price','')::numeric, paint_price),
        install_price    = coalesce(nullif(row_data->>'install_price','')::numeric, install_price),
        freight_price    = coalesce(nullif(row_data->>'freight_price','')::numeric, freight_price),
        min_price        = coalesce(nullif(row_data->>'min_price','')::numeric, min_price),
        margin_pct       = coalesce(nullif(row_data->>'margin_pct','')::numeric, margin_pct),
        max_discount_pct = coalesce(nullif(row_data->>'max_discount_pct','')::numeric, max_discount_pct),
        notes            = nullif(row_data->>'notes',''),
        active           = coalesce(nullif(row_data->>'active','')::boolean, active),
        updated_at       = now()
      where id = (row_data->>'id')::uuid and company_id = v_cid;
    else
      insert into public.gutter_prices(
        company_id, product, category, item_type, thickness, cut_mm, unit, color,
        unit_price, labor_price, paint_price, install_price, freight_price,
        min_price, margin_pct, max_discount_pct, notes, active
      ) values (
        v_cid,
        row_data->>'product',
        v_category,
        coalesce(nullif(row_data->>'item_type',''), public.gutter_catalog_item_type(v_category)),
        nullif(row_data->>'thickness',''),
        v_cut,
        coalesce(nullif(row_data->>'unit',''),'Metro Linear (m)'),
        nullif(row_data->>'color',''),
        coalesce(nullif(row_data->>'unit_price','')::numeric,0),
        coalesce(nullif(row_data->>'labor_price','')::numeric,0),
        coalesce(nullif(row_data->>'paint_price','')::numeric,0),
        coalesce(nullif(row_data->>'install_price','')::numeric,0),
        coalesce(nullif(row_data->>'freight_price','')::numeric,0),
        coalesce(nullif(row_data->>'min_price','')::numeric,0),
        coalesce(nullif(row_data->>'margin_pct','')::numeric,0),
        coalesce(nullif(row_data->>'max_discount_pct','')::numeric,0),
        nullif(row_data->>'notes',''),
        coalesce(nullif(row_data->>'active','')::boolean,true)
      );
    end if;
  end loop;
end;
$function$;

do $$
declare t text;
begin
  foreach t in array array['pricing_paints','pricing_special_parts','pricing_services','pricing_commercial_tables','aluminum_price_matrix','document_templates'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || '_company', t);
    execute format('drop policy if exists tenant_aluminum_matrix on public.%I', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for select using (company_id = (select public.current_company_id()))', t || '_select', t);
    execute format($p$create policy %I on public.%I for all using (company_id = (select public.current_company_id()) and (select public.has_table_access('gutter_prices','update'))) with check (company_id = (select public.current_company_id()) and (select public.has_table_access('gutter_prices','update')))$p$, t || '_write', t);
  end loop;
end $$;
drop policy if exists pricing_change_log_company on public.pricing_change_log;
drop policy if exists pricing_change_log_select on public.pricing_change_log;
drop policy if exists pricing_change_log_insert on public.pricing_change_log;
create policy pricing_change_log_select on public.pricing_change_log for select using (company_id = (select public.current_company_id()));
create policy pricing_change_log_insert on public.pricing_change_log for insert with check (company_id = (select public.current_company_id()));

-- 5. Funções internas do WhatsApp.
CREATE OR REPLACE FUNCTION public.link_whatsapp_lid(p_company uuid, p_lid text, p_phone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare lid_conv record; phone_conv uuid;
begin
  if p_lid !~ '^[0-9]{5,25}@lid$' or p_phone !~ '^[0-9]{10,15}$' then return; end if;
  if auth.uid() is not null and p_company is distinct from public.current_company_id() then
    raise exception 'Empresa invalida' using errcode = '42501';
  end if;
  -- Pela tela só a gerência liga contato a número (importar histórico); o webhook usa o servidor.
  if auth.uid() is not null and not public.has_role(array['administrador','gerente']::public.app_role[]) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  insert into public.whatsapp_lid_map(company_id, lid, phone) values (p_company, p_lid, p_phone)
    on conflict (company_id, lid) do update set phone = excluded.phone, updated_at = now();
  perform pg_advisory_xact_lock(hashtextextended(p_company::text || p_phone, 0));
  for lid_conv in select id, channel_id from public.conversations where company_id = p_company and channel = 'whatsapp' and external_id = p_lid loop
    select id into phone_conv from public.conversations where company_id = p_company and channel = 'whatsapp' and external_id = p_phone
      and channel_id is not distinct from lid_conv.channel_id limit 1;
    if phone_conv is null then
      update public.conversations set external_id = p_phone, phone = p_phone where id = lid_conv.id;
    else
      update public.messages set conversation_id = phone_conv where conversation_id = lid_conv.id;
      update public.triage_sessions set conversation_id = phone_conv where conversation_id = lid_conv.id;
      update public.outbound_messages set conversation_id = phone_conv where conversation_id = lid_conv.id;
      update public.conversations p set
        last_message_at = greatest(p.last_message_at, l.last_message_at),
        last_message_preview = case when l.last_message_at > p.last_message_at then l.last_message_preview else p.last_message_preview end,
        unread_count = coalesce(p.unread_count, 0) + coalesce(l.unread_count, 0),
        contact_name = coalesce(p.contact_name, l.contact_name)
      from public.conversations l where p.id = phone_conv and l.id = lid_conv.id;
      delete from public.conversations where id = lid_conv.id;
    end if;
  end loop;
end $function$;
revoke execute on function public.record_whatsapp_connection_event(uuid,uuid,text,text,text,text,jsonb) from authenticated;

-- 6. PDF guardado do orçamento: só quem vê orçamentos.
drop policy if exists "company reads own quote pdfs" on storage.objects;
create policy "company reads own quote pdfs" on storage.objects for select
  using (bucket_id = 'quote-pdfs' and (storage.foldername(name))[1] = (public.current_company_id())::text and public.has_table_access('quotes','select'));

commit;
