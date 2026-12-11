begin;
-- QA-004: registro de teste nunca dispara mensagem externa. Baixas em dados de teste geravam recibo e tentativas de envio
-- por WhatsApp para número fictício; avisos de produção também saíam para pedido de teste.

-- Recibo: baixa de conta ou cliente de teste nasce cancelado, com a causa registrada (e sai da fila de envio).
create or replace function public.create_payment_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare e public.financial_entries; v_number integer; v_test boolean;
begin
  select * into e from public.financial_entries where id = new.financial_entry_id;
  if e.id is null or e.entry_type::text <> 'receber' then return new; end if;
  v_test := coalesce(e.is_test, false) or coalesce((select c.is_test from public.clients c where c.id = e.client_id), false);
  perform pg_advisory_xact_lock(hashtext('payment_receipt:' || new.company_id::text));
  select coalesce(max(receipt_number), 0) + 1 into v_number from public.payment_receipts where company_id = new.company_id;
  insert into public.payment_receipts(company_id, payment_id, financial_entry_id, client_id, receipt_number, status, last_error)
  values (new.company_id, new.id, e.id, e.client_id, v_number,
          case when v_test then 'cancelado' else 'pendente' end,
          case when v_test then 'Registro de teste: nenhum envio ao cliente.' end)
  on conflict (payment_id) do nothing;
  return new;
end $$;
revoke all on function public.create_payment_receipt() from public, anon, authenticated;

-- Recibos de teste que ainda estavam na fila (ou falharam e voltariam a tentar) saem dela.
update public.payment_receipts r
   set status = 'cancelado', last_error = 'Registro de teste: nenhum envio ao cliente.', updated_at = now()
 where r.status in ('pendente', 'falhou', 'processando')
   and (coalesce((select fe.is_test from public.financial_entries fe where fe.id = r.financial_entry_id), false)
     or coalesce((select c.is_test from public.clients c where c.id = r.client_id), false));

-- "Tentar de novo" num recibo cancelado diz o motivo real (estorno ou teste).
create or replace function public.retry_payment_receipt(p_payment uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payment_receipts;
begin
  perform public.require_table_access('payments', 'insert');
  select * into r from public.payment_receipts where payment_id = p_payment and company_id = public.current_company_id() for update;
  if r.id is null then raise exception using errcode = 'P0001', message = 'Recibo não encontrado.'; end if;
  if r.status = 'cancelado' then
    raise exception using errcode = 'P0001',
      message = case when r.last_error like 'Registro de teste%' then 'Registro de teste: o recibo não é enviado ao cliente.' else 'Pagamento estornado: o recibo foi cancelado.' end;
  end if;
  if r.status = 'processando' and r.locked_at > now() - interval '10 minutes' then
    raise exception using errcode = 'P0001', message = 'O recibo está sendo enviado agora. Aguarde um instante.'; end if;
  update public.payment_receipts set status = 'pendente', attempts = 0, last_error = null, locked_at = null, message_id = null,
    created_at = greatest(created_at, now() - interval '2 days'), updated_at = now()
   where id = r.id;
end $$;
revoke all on function public.retry_payment_receipt(uuid) from public, anon;
grant execute on function public.retry_payment_receipt(uuid) to authenticated;

-- Avisos de produção para a equipe: pedido de teste não avisa ninguém.
create or replace function crm_private.enqueue_production_whatsapp(p_order uuid, p_phase smallint, p_event text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; split boolean; pickup boolean; heading text; suffix text;
begin
  select * into o from public.orders where id=p_order;
  if not found or o.operational_status in ('cancelado','finalizado') or coalesce(o.is_test, false) then return; end if;
  select s.split_phases,s.pickup into split,pickup from public.factory_sheets s where s.order_id=o.id and s.company_id=o.company_id;
  if p_event='ready_fold' then heading:='Pronto para dobrar';
  elsif p_event='ready_delivery' then
    heading:=case when coalesce(pickup,false) then 'Pronto para retirada' else 'Pronto para agendar instalação' end;
  else return; end if;
  suffix:=case when coalesce(split,false) then ' · Fase ' || p_phase else '' end;
  insert into public.production_whatsapp_outbox(company_id,order_id,phase,event,phone,message)
  select o.company_id,o.id,p_phase,p_event,p.phone,
    'Produção — ' || heading || suffix || E'\nPedido: ' || o.order_number
  from public.os_alert_phones p
  where p.company_id=o.company_id and p.active
  on conflict (order_id,phase,event,phone) do nothing;
end $$;
revoke all on function crm_private.enqueue_production_whatsapp(uuid,smallint,text) from public,anon,authenticated;

update public.production_whatsapp_outbox
   set state = 'cancelled', last_error = 'Registro de teste: nenhum envio.'
 where state = 'pending' and order_id in (select id from public.orders where is_test);

commit;
