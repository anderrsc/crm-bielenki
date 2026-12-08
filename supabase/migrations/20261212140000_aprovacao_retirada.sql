-- CRM-006 (ajuste): venda para retirar na empresa não exige endereço de obra nem data de instalação.
-- Vale o que o tipo de venda diz: `requires_installation` e `requires_production`. Tipos sem a marcação seguem exigindo tudo.
begin;

create or replace function public.quote_approval_issues(p_quote_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q public.quotes; c public.clients; s public.client_sites; st public.sale_types; need_install boolean; need_prod boolean; digits text; out jsonb := '[]'::jsonb; balance numeric; entry numeric;
begin
  perform public.require_table_access('quotes','select');
  select * into q from public.quotes where id = p_quote_id and company_id = public.current_company_id();
  if q.id is null then raise exception 'Orçamento não encontrado'; end if;
  select * into st from public.sale_types where id = q.sale_type_id;
  -- Venda para retirar na empresa (sem instalação) não tem endereço de obra nem data de instalação.
  need_install := coalesce(st.requires_installation, true);
  need_prod := coalesce(st.requires_production, true);
  select * into c from public.clients where id = q.client_id;
  if q.client_site_id is not null then select * into s from public.client_sites where id = q.client_site_id; end if;

  if c.id is null or btrim(coalesce(c.name,'')) = '' then
    out := out || jsonb_build_object('campo','cliente','mensagem','Escolha o cliente do orçamento.');
  else
    digits := regexp_replace(coalesce(c.phone,''), '\D', '', 'g');
    if length(digits) > 11 and left(digits,2) = '55' then digits := substr(digits,3); end if;
    if length(digits) not in (10,11) or substr(digits,1,2)::int < 11 or (length(digits) = 11 and substr(digits,3,1) <> '9') then
      out := out || jsonb_build_object('campo','telefone','mensagem','Informe um telefone válido do cliente, com DDD (ex.: (47) 99999-0000).');
    end if;
  end if;
  if need_install and btrim(coalesce(s.address, c.address, '')) = '' then
    out := out || jsonb_build_object('campo','endereco','mensagem','Informe o endereço da obra (rua e número).');
  end if;
  if not exists (select 1 from public.quote_items i where i.quote_id = q.id and i.quantity > 0 and i.unit_price > 0) then
    out := out || jsonb_build_object('campo','itens','mensagem','Inclua ao menos um item com quantidade e preço maiores que zero.');
  elsif exists (select 1 from public.quote_items i where i.quote_id = q.id and (i.quantity <= 0 or i.unit_price <= 0)) then
    out := out || jsonb_build_object('campo','itens','mensagem','Há item com quantidade ou preço zerado. Corrija ou remova o item.');
  end if;
  if q.payment_method is null then
    out := out || jsonb_build_object('campo','payment_method','mensagem','Escolha uma única forma de pagamento (Pix, cartão, cheque, dinheiro ou transferência).');
  end if;
  if q.entry_percent is null then
    out := out || jsonb_build_object('campo','entry_percent','mensagem','Informe o percentual de entrada (use 0 se não houver entrada).');
  end if;
  entry := round(coalesce(q.total,0) * coalesce(q.entry_percent,0) / 100, 2);
  balance := coalesce(q.total,0) - entry;
  if coalesce(q.entry_percent,0) > 0 and q.entry_due_date is null then
    out := out || jsonb_build_object('campo','entry_due_date','mensagem','Informe a data de vencimento da entrada.');
  end if;
  if balance > 0 and coalesce(q.installments_count,0) < 1 then
    out := out || jsonb_build_object('campo','installments_count','mensagem','Informe em quantas parcelas será pago o saldo.');
  end if;
  if balance > 0 and q.first_due_date is null then
    out := out || jsonb_build_object('campo','first_due_date','mensagem','Informe o vencimento da primeira parcela do saldo.');
  end if;
  if need_prod and q.production_deadline is null then
    out := out || jsonb_build_object('campo','production_deadline','mensagem','Informe o prazo de produção (data de entrega da fábrica).');
  end if;
  if not need_install then
    null;
  elsif q.installation_date is null then
    out := out || jsonb_build_object('campo','installation_date','mensagem','Informe a data prevista de instalação.');
  elsif q.production_deadline is not null and q.installation_date < q.production_deadline then
    out := out || jsonb_build_object('campo','installation_date','mensagem','A instalação não pode ser antes do prazo de produção.');
  end if;
  return out;
end $$;

revoke all on function public.quote_approval_issues(uuid) from public, anon;
grant execute on function public.quote_approval_issues(uuid) to authenticated, service_role;

commit;
