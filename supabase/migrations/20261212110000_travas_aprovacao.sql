-- CRM-006: travas de aprovação do orçamento. Nada é aprovado incompleto e nenhum vencimento é inventado.
-- A conta a receber nasce com a entrada e as parcelas combinadas no orçamento.
-- Banco de testes: `alter database ... set app.pular_travas_aprovacao = 'on'` libera a trava para as
-- baterias antigas; em produção essa configuração não existe, então a trava vale sempre.
begin;

alter table public.quotes add column if not exists payment_method text
  check (payment_method in ('pix','cartao','cheque','dinheiro','transferencia'));
alter table public.quotes add column if not exists entry_percent numeric(5,2) check (entry_percent between 0 and 100);
alter table public.quotes add column if not exists entry_due_date date;
alter table public.quotes add column if not exists installments_count integer check (installments_count between 0 and 60);
alter table public.quotes add column if not exists first_due_date date;
alter table public.quotes add column if not exists production_deadline date;
alter table public.quotes add column if not exists installation_date date;

-- A parcela de entrada é marcada: é ela que libera o corte (CRM-005).
alter table public.financial_installments add column if not exists is_entry boolean not null default false;

-- O que falta para aprovar: lista de {campo, mensagem}. Vazia = pode aprovar.
create or replace function public.quote_approval_issues(p_quote_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q public.quotes; c public.clients; s public.client_sites; digits text; out jsonb := '[]'::jsonb; balance numeric; entry numeric;
begin
  perform public.require_table_access('quotes','select');
  select * into q from public.quotes where id = p_quote_id and company_id = public.current_company_id();
  if q.id is null then raise exception 'Orçamento não encontrado'; end if;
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
  if btrim(coalesce(s.address, c.address, '')) = '' then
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
  if q.production_deadline is null then
    out := out || jsonb_build_object('campo','production_deadline','mensagem','Informe o prazo de produção (data de entrega da fábrica).');
  end if;
  if q.installation_date is null then
    out := out || jsonb_build_object('campo','installation_date','mensagem','Informe a data prevista de instalação.');
  elsif q.production_deadline is not null and q.installation_date < q.production_deadline then
    out := out || jsonb_build_object('campo','installation_date','mensagem','A instalação não pode ser antes do prazo de produção.');
  end if;
  return out;
end $$;
revoke all on function public.quote_approval_issues(uuid) from public, anon;
grant execute on function public.quote_approval_issues(uuid) to authenticated, service_role;

-- Aprovação com travas. Orçamento ainda não enviado só aprova com a confirmação de que o cliente aprovou fora do sistema.
drop function if exists public.approve_quote(uuid, date);
create or replace function public.approve_quote(p_quote_id uuid, p_due_date date default null, p_external_confirmed boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare q public.quotes; issues jsonb; s uuid; entry numeric; balance numeric; parts integer; each_amount numeric; allocated numeric := 0;
  n integer := 0; e uuid; k integer; skip boolean := coalesce(current_setting('app.pular_travas_aprovacao', true), '') = 'on';
begin
  perform public.require_table_access('quotes','update');
  perform public.require_table_access('sales','insert');
  select * into q from public.quotes where id = p_quote_id and company_id = public.current_company_id() for update;
  if q.id is null then raise exception 'Orçamento não encontrado'; end if;
  if q.status = 'aprovado' then return q.sale_id; end if;   -- clique duplo: não gera nada de novo

  if not skip then
    issues := public.quote_approval_issues(p_quote_id);
    if jsonb_array_length(issues) > 0 then
      raise exception 'Faltam dados para aprovar: %', (select string_agg(x->>'mensagem', ' ') from jsonb_array_elements(issues) x);
    end if;
    if q.sent_at is null and not p_external_confirmed then
      raise exception 'Este orçamento ainda não foi enviado ao cliente. Marque como enviado ou confirme que o cliente aprovou fora do sistema.';
    end if;
  end if;

  s := public.approve_quote_unchecked(p_quote_id, p_due_date);

  if q.sent_at is null and p_external_confirmed then
    insert into public.audit_logs(company_id, profile_id, table_name, record_id, action, new_data)
      values (q.company_id, auth.uid(), 'quotes', q.id, 'APROVACAO_FORA_DO_SISTEMA', jsonb_build_object('confirmado_por', auth.uid()));
  end if;

  -- Conta a receber exatamente como combinado: entrada + parcelas do saldo, com os vencimentos informados.
  if q.payment_method is not null and q.entry_percent is not null then
    select id into e from public.financial_entries where sale_id = s and entry_type = 'receber' and origin = 'venda' and status <> 'cancelado' order by created_at limit 1;
    if e is not null then
      entry := round(coalesce(q.total,0) * q.entry_percent / 100, 2);
      balance := coalesce(q.total,0) - entry;
      parts := case when balance > 0 then greatest(coalesce(q.installments_count,1),1) else 0 end;
      delete from public.financial_installments where financial_entry_id = e;
      if entry > 0 then
        n := n + 1;
        insert into public.financial_installments(company_id, financial_entry_id, installment_number, amount, due_date, is_entry)
          values (q.company_id, e, n, entry, coalesce(q.entry_due_date, p_due_date, current_date), true);
      end if;
      if parts > 0 then
        each_amount := trunc(balance / parts, 2);
        for k in 1..parts loop
          n := n + 1;
          insert into public.financial_installments(company_id, financial_entry_id, installment_number, amount, due_date)
            values (q.company_id, e, n, case when k = parts then balance - allocated else each_amount end,
                    (coalesce(q.first_due_date, current_date) + ((k - 1) * interval '1 month'))::date);
          allocated := allocated + each_amount;
        end loop;
      end if;
      update public.financial_entries set installment_count = n,
        first_installment_due_date = (select min(due_date) from public.financial_installments where financial_entry_id = e),
        due_date = (select min(due_date) from public.financial_installments where financial_entry_id = e)
        where id = e;
    end if;
  end if;
  return s;
end $$;
revoke all on function public.approve_quote(uuid, date, boolean) from public, anon;
grant execute on function public.approve_quote(uuid, date, boolean) to authenticated, service_role;

commit;
