begin;
-- QA-007: números do dashboard que fecham com as listas.
-- * Funil por coorte (leads do mês → com orçamento → com venda): nunca passa de 100% (antes dividia orçamentos e vendas
--   do mês pelos leads do mês e chegava a 110%).
-- * "Em produção" conta os pedidos na etapa "Produção: ...", a mesma que a lista de Pedidos mostra.
-- * order_etapa_counts(): pedidos ativos por etapa (cada pedido em exatamente uma), para o dashboard e a lista usarem a mesma conta.

CREATE OR REPLACE FUNCTION public.dashboard_executivo()
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cid UUID;
  v_result JSON;
  v_hoje    DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::DATE;
  v_inicio  DATE := DATE_TRUNC('month', v_hoje)::DATE;
  v_fim     DATE := (DATE_TRUNC('month', v_hoje) + INTERVAL '1 month - 1 day')::DATE;
  v_ant_ini DATE := (DATE_TRUNC('month', v_hoje) - INTERVAL '1 month')::DATE;
  v_ant_fim DATE := (DATE_TRUNC('month', v_hoje) - INTERVAL '1 day')::DATE;
BEGIN
  SELECT company_id INTO v_cid FROM public.profiles WHERE id = auth.uid();
  IF v_cid IS NULL THEN RETURN '{}'::JSON; END IF;

  -- Funil por coorte: dos leads criados no mês, quantos já têm orçamento / venda (pelo cliente). Nunca passa de 100%.
  WITH funil AS (
    SELECT COUNT(*)::INT AS leads,
           COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.quotes q WHERE q.company_id = v_cid AND q.client_id = l.client_id AND q.status <> 'cancelado')
                              OR EXISTS (SELECT 1 FROM public.sales s WHERE s.company_id = v_cid AND s.client_id = l.client_id AND s.operational_status <> 'cancelado'))::INT AS com_orcamento,
           COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.sales s WHERE s.company_id = v_cid AND s.client_id = l.client_id AND s.operational_status <> 'cancelado'))::INT AS com_venda
      FROM public.leads l
     WHERE l.company_id = v_cid AND l.deleted_at IS NULL AND l.client_id IS NOT NULL
       AND (l.created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim
  )
  SELECT json_build_object(
    -- Leads
    'leads_mes',      (SELECT COUNT(*) FROM public.leads WHERE company_id = v_cid AND deleted_at IS NULL AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim),
    'leads_mes_ant',  (SELECT COUNT(*) FROM public.leads WHERE company_id = v_cid AND deleted_at IS NULL AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_ant_ini AND v_ant_fim),
    -- Vendas
    'vendas_mes',     (SELECT COALESCE(SUM(total),0) FROM public.sales WHERE company_id = v_cid AND operational_status<>'cancelado' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim),
    'vendas_mes_ant', (SELECT COALESCE(SUM(total),0) FROM public.sales WHERE company_id = v_cid AND operational_status<>'cancelado' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_ant_ini AND v_ant_fim),
    'qtd_vendas_mes', (SELECT COUNT(*) FROM public.sales WHERE company_id = v_cid AND operational_status<>'cancelado' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim),
    -- Ticket médio
    'ticket_medio',   (SELECT COALESCE(AVG(total),0) FROM public.sales WHERE company_id = v_cid AND operational_status<>'cancelado' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim),
    -- Taxa de conversão
    'taxa_conversao', (SELECT CASE WHEN f.leads > 0 THEN ROUND(f.com_venda::NUMERIC / f.leads * 100, 1) ELSE 0 END FROM funil f),
    'funil_leads',      (SELECT leads FROM funil),
    'funil_orcamentos', (SELECT com_orcamento FROM funil),
    'funil_vendas',     (SELECT com_venda FROM funil),
    -- Orçamentos
    'orcamentos_mes',       (SELECT COUNT(*) FROM public.quotes WHERE company_id = v_cid AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim),
    'orcamentos_pendentes', (SELECT COUNT(*) FROM public.quotes WHERE company_id = v_cid AND status NOT IN ('aprovado','recusado','cancelado','perdido')),
    -- Operação
    'em_producao',        (SELECT COUNT(*) FROM public.v_order_overview WHERE company_id = v_cid AND operational_status NOT IN ('finalizado','cancelado') AND etapa LIKE 'Produção:%'),
    'instalacoes_hoje',   (SELECT COUNT(*) FROM public.installations WHERE company_id = v_cid AND status IN ('agendada','em_andamento') AND (scheduled_at AT TIME ZONE 'America/Sao_Paulo')::DATE = v_hoje),
    'compras_pendentes',  (SELECT COUNT(*) FROM public.purchase_orders WHERE company_id = v_cid AND status NOT IN ('concluido','finalizado','cancelado','recebido_completo','conferido','liberado_para_producao')),
    -- Financeiro
    'receitas_abertas',   (SELECT COALESCE(SUM(open_amount),0) FROM public.financial_entries WHERE company_id = v_cid AND entry_type = 'receber' AND status NOT IN ('pago','cancelado')),
    'despesas_abertas',   (SELECT COALESCE(SUM(open_amount),0) FROM public.financial_entries WHERE company_id = v_cid AND entry_type = 'pagar'  AND status NOT IN ('pago','cancelado')),
    'receitas_mes',       (SELECT COALESCE(SUM(amount),0) FROM public.payments p JOIN public.financial_entries fe ON fe.id = p.financial_entry_id WHERE fe.company_id = v_cid AND fe.entry_type = 'receber' AND p.reversed_at IS NULL AND p.paid_at BETWEEN v_inicio AND v_fim),
    'despesas_mes',       (SELECT COALESCE(SUM(amount),0) FROM public.payments p JOIN public.financial_entries fe ON fe.id = p.financial_entry_id WHERE fe.company_id = v_cid AND fe.entry_type = 'pagar'  AND p.reversed_at IS NULL AND p.paid_at BETWEEN v_inicio AND v_fim),
    'overdue_receivable', (SELECT COALESCE(SUM(open_amount),0) FROM public.financial_entries WHERE company_id = v_cid AND entry_type = 'receber' AND status NOT IN ('pago','cancelado') AND open_amount > 0 AND due_date < v_hoje),
    'overdue_payable',    (SELECT COALESCE(SUM(open_amount),0) FROM public.financial_entries WHERE company_id = v_cid AND entry_type = 'pagar'  AND status NOT IN ('pago','cancelado') AND open_amount > 0 AND due_date < v_hoje),
    'due_today',          (SELECT COUNT(*) FROM public.financial_entries WHERE company_id = v_cid AND status NOT IN ('pago','cancelado') AND open_amount > 0 AND due_date = v_hoje),
    -- Top vendedores do mês
    'top_vendedores', (
      SELECT COALESCE(json_agg(row_to_json(t) ORDER BY (row_to_json(t)->>'total_vendido')::NUMERIC DESC), '[]'::JSON)
      FROM (
        SELECT
          COALESCE(p.full_name, 'Sem vendedor')   AS nome,
          COUNT(*)::INT                              AS qtd_vendas,
          COALESCE(SUM(s.total), 0)                 AS total_vendido
        FROM public.sales s
        LEFT JOIN public.profiles p ON p.id=s.seller_id AND p.company_id=s.company_id
        WHERE s.company_id = v_cid AND s.operational_status<>'cancelado'
          AND (s.created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim
        GROUP BY COALESCE(p.full_name, 'Sem vendedor')
        ORDER BY total_vendido DESC
        LIMIT 5
      ) t
    )
  ) INTO v_result;
  RETURN v_result;
END;
$function$;

create or replace function public.order_etapa_counts() returns table (etapa text, quantidade integer)
language sql stable security invoker set search_path = public as $$
  select coalesce(v.etapa, 'Sem etapa'), count(*)::integer
    from public.v_order_overview v
   where v.company_id = public.current_company_id() and v.operational_status not in ('finalizado','cancelado')
   group by 1
$$;
revoke all on function public.order_etapa_counts() from public, anon;
grant execute on function public.order_etapa_counts() to authenticated, service_role;

commit;
