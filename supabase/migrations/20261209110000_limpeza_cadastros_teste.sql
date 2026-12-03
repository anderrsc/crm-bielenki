begin;
-- Limpeza aprovada pelo dono em 03/12/2026: os cadastros de teste "Cliente Teste Verificação" e
-- "Anderson Bielenki" (cliente) saem das contas e das filas, e o cartao repetido do Masterson sai do
-- Pipeline. Nada e apagado: vendas, pedidos, contas e orcamentos ficam cancelados, o pagamento de
-- teste fica estornado, os cartoes ficam escondidos e os clientes inativos. O estado anterior de cada
-- registro fica em audit_logs (acao LIMPEZA_TESTE). Em um banco sem esses cadastros, nada acontece.
do $$
declare
  motivo constant text := 'Cadastro de teste';
  log constant jsonb := jsonb_build_object('motivo', 'Limpeza de cadastros de teste aprovada em 03/12/2026');
  clientes uuid[]; orcamentos uuid[]; vendas uuid[]; pedidos uuid[]; contas uuid[]; cartoes uuid[];
begin
  select coalesce(array_agg(id), '{}') into clientes from public.clients
   where (id = '81f3e8d2-9370-4bf4-bf7f-fabb89c1ae18' and name = 'Cliente Teste Verificação')
      or (id = '26336727-b474-412a-a174-89fe11b16488' and name = 'Anderson Bielenki');
  select coalesce(array_agg(id), '{}') into orcamentos from public.quotes where client_id = any(clientes)
     and quote_number in ('ORC-2026-00001','ORC-2026-00002','ORC-2026-00003','ORC-2026-00004','ORC-2026-00005',
                          'ORC-2026-00215','ORC-2026-00216','ORC-2026-00222');
  select coalesce(array_agg(id), '{}') into vendas from public.sales where client_id = any(clientes)
     and sale_number in ('VEN-2026-00005','ORC-2026-00215','ORC-2026-00222');
  select coalesce(array_agg(id), '{}') into pedidos from public.orders where client_id = any(clientes)
     and order_number in ('PED-2026-00005','PED-2026-00044','PED-2026-00046');
  select coalesce(array_agg(id), '{}') into contas from public.financial_entries where sale_id = any(vendas);
  -- Cartoes dos dois cadastros de teste e o cartao vazio do Masterson, que ja tem o ganho.
  select coalesce(array_agg(l.id), '{}') into cartoes from public.leads l where l.deleted_at is null and (
       l.client_id = any(clientes)
    or (l.client_id = 'ce039726-3333-4cbe-8219-dad3f8f016b0' and l.status = 'aberto' and l.quote_id is null
        and coalesce(l.estimated_value, 0) = 0
        and exists (select 1 from public.leads g where g.client_id = l.client_id and g.status = 'ganho' and g.deleted_at is null)));

  -- Estado anterior, para poder recuperar.
  insert into public.audit_logs(company_id, table_name, record_id, action, old_data, new_data)
  select company_id, 'payments', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.payments x where financial_entry_id = any(contas) and reversed_at is null
  union all select company_id, 'financial_entries', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.financial_entries x where id = any(contas) and status <> 'cancelado'
  union all select company_id, 'sales', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.sales x where id = any(vendas) and operational_status <> 'cancelado'
  union all select company_id, 'orders', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.orders x where id = any(pedidos) and operational_status <> 'cancelado'
  union all select company_id, 'production_orders', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.production_orders x where order_id = any(pedidos) and status <> 'cancelado'
  union all select company_id, 'installations', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.installations x where order_id = any(pedidos) and status <> 'cancelada'
  union all select company_id, 'quotes', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.quotes x where id = any(orcamentos) and status <> 'cancelado'
  union all select company_id, 'measurements', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.measurements x
              where (order_id = any(pedidos) or (client_id = any(clientes) and measurement_number = 'MED-2026-00016')) and status <> 'cancelado'
  union all select company_id, 'operational_events', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.operational_events x
              where (client_id = any(clientes) or order_id = any(pedidos)) and status <> 'cancelado'
  union all select company_id, 'leads', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.leads x where id = any(cartoes)
  union all select company_id, 'clients', id, 'LIMPEZA_TESTE', to_jsonb(x), log from public.clients x where id = any(clientes) and status::text <> 'inativo';

  update public.payments set reversed_at = now(), reversal_notes = motivo where financial_entry_id = any(contas) and reversed_at is null;
  update public.financial_installments set paid_amount = 0 where financial_entry_id = any(contas) and paid_amount <> 0;
  update public.financial_entries set paid_amount = 0, paid_at = null, status = 'cancelado', notes = concat_ws(E'\n', notes, motivo)
   where id = any(contas) and status <> 'cancelado';
  update public.commissions set status = 'cancelado' where sale_id = any(vendas) and status = 'pendente' and paid_at is null;

  update public.orders set operational_status = 'cancelado', next_action = null, next_action_date = null, blocked_reason = null
   where id = any(pedidos) and operational_status <> 'cancelado';
  update public.production_orders set status = 'cancelado' where order_id = any(pedidos) and status <> 'cancelado';
  update public.installations set status = 'cancelada' where order_id = any(pedidos) and status <> 'cancelada';
  update public.sales set paid_amount = 0, operational_status = 'cancelado', financial_status = 'cancelado',
         next_action = null, next_action_date = null, notes = concat_ws(E'\n', notes, 'Cancelada: ' || motivo)
   where id = any(vendas) and operational_status <> 'cancelado';
  update public.quotes set status = 'cancelado' where id = any(orcamentos) and status <> 'cancelado';

  update public.order_measure_checks set status = 'cancelada' where order_id = any(pedidos) and status in ('pendente','agendada');
  update public.measurements set status = 'cancelado'
   where (order_id = any(pedidos) or (client_id = any(clientes) and measurement_number = 'MED-2026-00016')) and status <> 'cancelado';
  update public.operational_events set status = 'cancelado' where (client_id = any(clientes) or order_id = any(pedidos)) and status <> 'cancelado';

  update public.lead_followups set status = 'cancelado' where lead_id = any(cartoes) and status = 'pendente';
  update public.leads set deleted_at = now() where id = any(cartoes);
  update public.clients set status = 'inativo' where id = any(clientes) and status::text <> 'inativo';
end $$;
commit;
