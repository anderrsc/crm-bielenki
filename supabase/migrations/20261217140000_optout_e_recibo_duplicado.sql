begin;
-- QA-004: cliente pode não receber mensagens automáticas, e a mesma baixa lançada duas vezes seguidas não gera dois recibos.

alter table public.clients
  add column if not exists auto_messages_optout boolean not null default false,
  add column if not exists auto_messages_optout_at timestamptz;

-- Recibo: teste, opt-out do cliente ou baixa repetida (mesma conta, mesmo valor, até 10 min) nascem cancelados, com o motivo.
create or replace function public.create_payment_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare e public.financial_entries; v_number integer; v_reason text;
begin
  select * into e from public.financial_entries where id = new.financial_entry_id;
  if e.id is null or e.entry_type::text <> 'receber' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('payment_receipt:' || new.company_id::text));
  if coalesce(e.is_test, false) or coalesce((select c.is_test from public.clients c where c.id = e.client_id), false) then
    v_reason := 'Registro de teste: nenhum envio ao cliente.';
  elsif coalesce((select c.auto_messages_optout from public.clients c where c.id = e.client_id), false) then
    v_reason := 'Cliente optou por não receber mensagens automáticas.';
  elsif exists (
    select 1 from public.payment_receipts r join public.payments p on p.id = r.payment_id
     where r.financial_entry_id = e.id and p.amount = new.amount and p.id <> new.id
       and r.status <> 'cancelado' and r.created_at > now() - interval '10 minutes'
  ) then
    v_reason := 'Recibo duplicado: mesma conta e mesmo valor nos últimos 10 minutos.';
  end if;
  select coalesce(max(receipt_number), 0) + 1 into v_number from public.payment_receipts where company_id = new.company_id;
  insert into public.payment_receipts(company_id, payment_id, financial_entry_id, client_id, receipt_number, status, last_error)
  values (new.company_id, new.id, e.id, e.client_id, v_number,
          case when v_reason is null then 'pendente' else 'cancelado' end, v_reason)
  on conflict (payment_id) do nothing;
  return new;
end $$;
revoke all on function public.create_payment_receipt() from public, anon, authenticated;

-- Quem já estava na fila e agora tem opt-out sai dela.
update public.payment_receipts r
   set status = 'cancelado', last_error = 'Cliente optou por não receber mensagens automáticas.', updated_at = now()
 where r.status in ('pendente', 'falhou', 'processando')
   and exists (select 1 from public.clients c where c.id = r.client_id and c.auto_messages_optout);

-- Marcar o opt-out depois também tira da fila os recibos ainda não enviados.
create or replace function crm_private.clients_optout_cancel_receipts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.auto_messages_optout and not old.auto_messages_optout then
    new.auto_messages_optout_at := now();
    update public.payment_receipts set status = 'cancelado', last_error = 'Cliente optou por não receber mensagens automáticas.', updated_at = now()
     where client_id = new.id and status in ('pendente', 'falhou', 'processando');
  elsif not new.auto_messages_optout then
    new.auto_messages_optout_at := null;
  end if;
  return new;
end $$;
revoke all on function crm_private.clients_optout_cancel_receipts() from public, anon, authenticated;
drop trigger if exists clients_optout_cancel_receipts on public.clients;
create trigger clients_optout_cancel_receipts before update of auto_messages_optout on public.clients
  for each row execute function crm_private.clients_optout_cancel_receipts();

-- "Tentar de novo" explica o motivo real do cancelamento.
create or replace function public.retry_payment_receipt(p_payment uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payment_receipts;
begin
  perform public.require_table_access('payments', 'insert');
  select * into r from public.payment_receipts where payment_id = p_payment and company_id = public.current_company_id() for update;
  if r.id is null then raise exception using errcode = 'P0001', message = 'Recibo não encontrado.'; end if;
  if r.status = 'cancelado' then
    raise exception using errcode = 'P0001',
      message = case
        when r.last_error like 'Registro de teste%' then 'Registro de teste: o recibo não é enviado ao cliente.'
        when r.last_error like 'Cliente optou%' then 'Este cliente optou por não receber mensagens automáticas.'
        when r.last_error like 'Recibo duplicado%' then 'Recibo duplicado: já existe um recibo igual para esta conta.'
        else 'Pagamento estornado: o recibo foi cancelado.' end;
  end if;
  if r.status = 'processando' and r.locked_at > now() - interval '10 minutes' then
    raise exception using errcode = 'P0001', message = 'O recibo está sendo enviado agora. Aguarde um instante.'; end if;
  if exists (select 1 from public.clients c where c.id = r.client_id and c.auto_messages_optout) then
    raise exception using errcode = 'P0001', message = 'Este cliente optou por não receber mensagens automáticas.'; end if;
  update public.payment_receipts set status = 'pendente', attempts = 0, last_error = null, locked_at = null, message_id = null,
    created_at = greatest(created_at, now() - interval '2 days'), updated_at = now()
   where id = r.id;
end $$;
revoke all on function public.retry_payment_receipt(uuid) from public, anon;
grant execute on function public.retry_payment_receipt(uuid) to authenticated;

-- Pós-instalação: o envio consulta o cadastro do cliente antes de mandar (só o servidor chama).
create or replace function public.os_message_client_optout(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(bool_or(c.auto_messages_optout), false)
    from public.os_messages m
    left join public.service_orders s on s.id = m.service_id
    left join public.orders o on o.id = coalesce(m.order_id, s.order_id)
    join public.clients c on c.id = coalesce(s.client_id, o.client_id)
   where m.id = p_id;
$$;
revoke all on function public.os_message_client_optout(uuid) from public, anon, authenticated;
grant execute on function public.os_message_client_optout(uuid) to service_role;

commit;
