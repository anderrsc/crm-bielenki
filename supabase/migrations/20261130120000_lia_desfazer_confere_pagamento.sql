-- Auditoria 30/11/2026: /desfazer e /editar último não podem responder "desfeito" quando a conta
-- já foi paga pela tela (antes o cancelamento era pulado em silêncio e /editar criava conta em dobro).
-- Mesma função de 20261125130000, com a conferência no estorno e a /baixa mantendo juros, desconto e parcelas. Pode ser rodada mais de uma vez.
create or replace function public.lia_command_execute(p_company uuid, p_profile uuid, p_action jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  op text := p_action->>'op';
  v_type public.financial_entry_type;
  v_entry uuid; v_entry2 uuid; v_pay uuid; v_pay2 uuid;
  v_amount numeric; v_date date; v_method text; v_desc text; v_account uuid; v_account2 uuid;
  v_client uuid; v_supplier uuid; v_category uuid; v_due date;
  r record; out jsonb := '{}'::jsonb;
begin
  if not exists (select 1 from public.profiles where id = p_profile and company_id = p_company and status = 'ativo') then
    raise exception 'Usuário do comando inválido';
  end if;
  -- A partir daqui as funções do CRM enxergam este usuário (auth.uid()).
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_profile, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_profile::text, true);

  v_amount := round(nullif(p_action->>'valor', '')::numeric, 2);
  v_date := coalesce(nullif(p_action->>'data', '')::date, current_date);
  v_method := coalesce(nullif(p_action->>'metodo', ''), 'pix');
  v_desc := left(btrim(coalesce(p_action->>'descricao', '')), 200);
  v_account := nullif(p_action->>'conta_id', '')::uuid;
  v_account2 := nullif(p_action->>'conta_destino_id', '')::uuid;
  v_client := nullif(p_action->>'client_id', '')::uuid;
  v_supplier := nullif(p_action->>'supplier_id', '')::uuid;
  v_category := nullif(p_action->>'categoria_id', '')::uuid;
  v_due := nullif(p_action->>'vencimento', '')::date;

  -- Estorno (/desfazer) ou correção (/editar último): desfaz o que o comando anterior fez.
  -- Na correção acontece na mesma transação do novo lançamento: se o novo falhar, nada muda.
  if op = 'estornar' or p_action ? 'substituir' then
    for r in select value::uuid as id from jsonb_array_elements_text(coalesce(p_action->'substituir'->'payment_ids', p_action->'payment_ids', '[]'::jsonb)) loop
      if exists (select 1 from public.payments where id = r.id and company_id = p_company and reversed_at is null) then
        perform public.reverse_payment(r.id, coalesce(nullif(p_action->>'motivo', ''), 'Desfeito pela Lia (comando WhatsApp)'));
      end if;
    end loop;
    for r in select value::uuid as id from jsonb_array_elements_text(coalesce(p_action->'substituir'->'entry_ids', p_action->'entry_ids', '[]'::jsonb)) loop
      update public.financial_entries set status = 'cancelado', updated_at = now()
       where id = r.id and company_id = p_company and paid_amount = 0 and status <> 'cancelado';
      -- Conta que já recebeu pagamento pela tela não pode sumir em silêncio: avisa e não desfaz nada.
      if not found and exists (select 1 from public.financial_entries where id = r.id and company_id = p_company and status <> 'cancelado') then
        raise exception 'Este lançamento já tem pagamento registrado pela tela. Estorne o pagamento pelo Financeiro e depois desfaça.';
      end if;
    end loop;
    if op = 'estornar' then return jsonb_build_object('ok', true); end if;
  end if;

  if v_account is not null and not exists (select 1 from public.receiving_accounts where id = v_account and company_id = p_company) then
    raise exception 'Conta inválida'; end if;
  if v_account2 is not null and not exists (select 1 from public.receiving_accounts where id = v_account2 and company_id = p_company) then
    raise exception 'Conta de destino inválida'; end if;

  if op in ('entrada', 'saida') then
    if v_amount is null or v_amount <= 0 then raise exception 'Valor inválido'; end if;
    if v_account is null then raise exception 'Informe a conta'; end if;
    if v_desc = '' then v_desc := case when op = 'entrada' then 'Entrada via WhatsApp' else 'Saída via WhatsApp' end; end if;
    v_type := case when op = 'entrada' then 'receber' else 'pagar' end;
    perform public.require_table_access('financial_entries', 'insert');
    insert into public.financial_entries(company_id, entry_type, origin, client_id, supplier_id, description, total_amount, due_date, category_id, notes)
    values (p_company, v_type, 'manual',
      case when v_type = 'receber' then v_client end, case when v_type = 'pagar' then v_supplier end,
      v_desc, v_amount, v_date, v_category, 'Lançado pela Lia (comando WhatsApp)')
    returning id into v_entry;
    v_pay := public.register_payment_with_supplier_credit(v_entry, v_amount, v_date, v_method, 'Comando WhatsApp', 0, 0, 1, v_date, v_account);
    perform public.set_payment_account(v_pay, v_account);
    -- Entrada sem cliente (venda de balcão) não tem para quem mandar recibo.
    if v_client is null then delete from public.payment_receipts where payment_id = v_pay; end if;
    out := jsonb_build_object('entry_ids', jsonb_build_array(v_entry), 'payment_ids', jsonb_build_array(v_pay));

  elsif op = 'transferir' then
    if v_amount is null or v_amount <= 0 then raise exception 'Valor inválido'; end if;
    if v_account is null or v_account2 is null or v_account = v_account2 then raise exception 'Informe duas contas diferentes'; end if;
    perform public.require_table_access('financial_entries', 'insert');
    v_desc := coalesce(nullif(v_desc, ''), 'Transferência entre contas');
    insert into public.financial_entries(company_id, entry_type, origin, description, total_amount, due_date, notes)
    values (p_company, 'pagar', 'ajuste', v_desc || ' (saída)', v_amount, v_date, 'Transferência pela Lia (comando WhatsApp)') returning id into v_entry;
    v_pay := public.register_payment_with_supplier_credit(v_entry, v_amount, v_date, 'transferencia', 'Comando WhatsApp', 0, 0, 1, v_date, v_account);
    perform public.set_payment_account(v_pay, v_account);
    insert into public.financial_entries(company_id, entry_type, origin, description, total_amount, due_date, notes)
    values (p_company, 'receber', 'ajuste', v_desc || ' (entrada)', v_amount, v_date, 'Transferência pela Lia (comando WhatsApp)') returning id into v_entry2;
    v_pay2 := public.register_payment_with_supplier_credit(v_entry2, v_amount, v_date, 'transferencia', 'Comando WhatsApp', 0, 0, 1, v_date, v_account2);
    perform public.set_payment_account(v_pay2, v_account2);
    delete from public.payment_receipts where payment_id = v_pay2;
    out := jsonb_build_object('entry_ids', jsonb_build_array(v_entry, v_entry2), 'payment_ids', jsonb_build_array(v_pay, v_pay2));

  elsif op = 'baixa' then
    v_entry := nullif(p_action->>'entry_id', '')::uuid;
    if v_entry is null or not exists (select 1 from public.financial_entries where id = v_entry and company_id = p_company) then
      raise exception 'Conta a receber não encontrada'; end if;
    if v_amount is null or v_amount <= 0 then raise exception 'Valor inválido'; end if;
    -- Mantém juros, desconto e parcelamento que a conta já tem (os parâmetros são valores absolutos).
    select * into r from public.financial_entries where id = v_entry;
    v_pay := public.register_payment_with_supplier_credit(v_entry, v_amount, v_date, v_method, 'Baixa pela Lia (comando WhatsApp)',
      coalesce(r.interest_amount, 0), coalesce(r.discount_amount, 0), greatest(1, coalesce(r.installment_count, 1)),
      coalesce(r.first_installment_due_date, r.due_date, v_date), v_account);
    if v_account is not null then perform public.set_payment_account(v_pay, v_account); end if;
    out := jsonb_build_object('entry_ids', '[]'::jsonb, 'payment_ids', jsonb_build_array(v_pay), 'baixa_entry_id', v_entry);

  elsif op = 'compra' then
    if v_amount is null or v_amount <= 0 then raise exception 'Valor inválido'; end if;
    if v_supplier is null or not exists (select 1 from public.suppliers where id = v_supplier and company_id = p_company) then
      raise exception 'Fornecedor não encontrado'; end if;
    perform public.require_table_access('financial_entries', 'insert');
    insert into public.financial_entries(company_id, entry_type, origin, supplier_id, description, total_amount, due_date, payment_method, category_id, notes)
    values (p_company, 'pagar', 'manual', v_supplier, coalesce(nullif(v_desc, ''), 'Compra via WhatsApp'), v_amount, coalesce(v_due, v_date),
      nullif(p_action->>'metodo', ''), v_category, 'Compra registrada pela Lia (comando WhatsApp)')
    returning id into v_entry;
    out := jsonb_build_object('entry_ids', jsonb_build_array(v_entry), 'payment_ids', '[]'::jsonb);

  elsif op = 'reenviar_recibo' then
    v_pay := nullif(p_action->>'payment_id', '')::uuid;
    perform public.retry_payment_receipt(v_pay);
    out := jsonb_build_object('payment_ids', jsonb_build_array(v_pay));

  else
    raise exception 'Operação desconhecida: %', op;
  end if;
  return out;
end $$;
