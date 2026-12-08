-- CRM-003/004 (passo 1): estágio oficial do pedido, calculado, e cancelamento com motivo e regra de permissão.
-- Não cria estado novo para gravar: o estágio é lido das colunas que já existem (op_stage, production_status, ordens de
-- produção, instalação), então não pode divergir delas. Histórico: audit_logs (order_operations) com autor, data e motivo.
begin;

create or replace function public.order_stage(p_order_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare o public.orders; has_po boolean; open_po boolean; running boolean; waiting boolean;
begin
  perform public.require_table_access('orders','select');
  select * into o from public.orders where id = p_order_id and company_id = public.current_company_id();
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  if o.operational_status = 'cancelado' then return 'cancelado'; end if;
  if o.operational_status = 'finalizado' then return 'finalizado'; end if;
  select count(*) > 0,
         count(*) filter (where status not in ('concluida','concluido','finalizado')) > 0,
         count(*) filter (where status = 'em_producao') > 0,
         count(*) filter (where status = 'aguardando_material') > 0
    into has_po, open_po, running, waiting
    from public.production_orders where order_id = o.id and status not in ('cancelado','cancelada');
  if o.installation_status in ('agendada','em_andamento') then return 'em_instalacao'; end if;
  if has_po and not open_po then return 'pronto'; end if;
  if running or o.production_status = 'em_producao' or o.op_stage = 'liberado_corte' then return 'em_producao'; end if;
  if o.production_status = 'liberado' or o.op_stage = 'aguardando_liberacao_corte' then return 'liberado_producao'; end if;
  if waiting or o.purchase_status in ('pedido_enviado_ao_fornecedor','recebido_parcial') then return 'aguardando_material'; end if;
  return 'novo';
end $$;
revoke all on function public.order_stage(uuid) from public, anon;
grant execute on function public.order_stage(uuid) to authenticated, service_role;

-- Cancelar pedido: até "em produção" quem pode editar pedidos; depois, só gerente/administrador. Sempre com motivo.
-- Pedido com pagamento recebido não cancela: o estorno é feito antes, no financeiro.
create or replace function public.order_cancel(p_order_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare o public.orders; st text; reason text := nullif(btrim(coalesce(p_reason,'')), '');
begin
  perform public.require_table_access('orders','update');
  if reason is null or length(reason) < 5 then raise exception 'Informe o motivo do cancelamento (pelo menos 5 letras).'; end if;
  select * into o from public.orders where id = p_order_id and company_id = public.current_company_id() for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  st := public.order_stage(o.id);
  if st = 'cancelado' then return; end if; -- clique repetido
  if st = 'finalizado' then raise exception 'Pedido finalizado não pode ser cancelado.'; end if;
  if st in ('em_producao','pronto','em_instalacao') and not public.has_role(array['gerente','administrador']::public.app_role[]) then
    raise exception 'Depois que a produção começa, só o gerente cancela o pedido.' using errcode = '42501';
  end if;
  if exists (select 1 from public.payments p join public.financial_entries f on f.id = p.financial_entry_id
              where f.sale_id = o.sale_id and p.reversed_at is null) then
    raise exception 'Já há pagamento recebido neste pedido. Estorne os pagamentos no financeiro antes de cancelar.';
  end if;

  update public.financial_entries set status = 'cancelado', notes = concat_ws(E'\n', notes, 'Pedido cancelado: ' || reason)
   where sale_id = o.sale_id and status <> 'cancelado';
  update public.commissions set status = 'cancelado' where sale_id = o.sale_id and status = 'pendente' and paid_at is null;
  update public.production_orders set status = 'cancelado' where order_id = o.id and status not in ('cancelado','cancelada','concluida','concluido','finalizado');
  update public.installations set status = 'cancelada' where order_id = o.id and status not in ('cancelada','concluida');
  update public.order_measure_checks set status = 'cancelada' where order_id = o.id and status in ('pendente','agendada');
  update public.orders set operational_status = 'cancelado', next_action = null, next_action_date = null, blocked_reason = null where id = o.id;
  update public.sales set operational_status = 'cancelado', financial_status = 'cancelado', next_action = null, next_action_date = null,
         notes = concat_ws(E'\n', notes, 'Cancelada: ' || reason) where id = o.sale_id;
  perform crm_private.order_op_log(o.id, o.company_id, 'PEDIDO_CANCELADO', jsonb_build_object('estagio', st),
    jsonb_build_object('motivo', reason, 'cancelado_por', auth.uid()));
end $$;
revoke all on function public.order_cancel(uuid, text) from public, anon;
grant execute on function public.order_cancel(uuid, text) to authenticated, service_role;

commit;
