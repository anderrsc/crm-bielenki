begin;
-- Numeros iguais no Dashboard, nos Relatorios e no Pipeline:
-- * venda cancelada nao conta nos Relatorios (o Dashboard ja ignorava);
-- * o funil mostra ganhas e perdidas dos ultimos 60 dias, como o Pipeline;
-- * o mes e o dia sao os de Brasilia nos dois paineis;
-- * oportunidade excluida nao conta, e conta vencida segue a mesma regra nos dois.
CREATE OR REPLACE FUNCTION public.reporting_summary(p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with vendas as (
  select s.*,(s.created_at at time zone 'America/Sao_Paulo') as local_em from sales s where s.operational_status<>'cancelado'
), hoje as (select (now() at time zone 'America/Sao_Paulo')::date as dia)
select jsonb_build_object(
  'sales_total',coalesce((select sum(total) from vendas where local_em::date between p_start and p_end),0),
  'sales_count',(select count(*) from vendas where local_em::date between p_start and p_end),
  'average_ticket',coalesce((select avg(total) from vendas where local_em::date between p_start and p_end),0),
  'received',coalesce((select sum(p.amount) from payments p join financial_entries f on f.id=p.financial_entry_id where f.entry_type='receber' and p.reversed_at is null and p.paid_at between p_start and p_end),0),
  'paid',coalesce((select sum(p.amount) from payments p join financial_entries f on f.id=p.financial_entry_id where f.entry_type='pagar' and p.reversed_at is null and p.payment_method is distinct from 'credito_fornecedor' and p.paid_at between p_start and p_end),0)+coalesce((select sum(sc.amount) from supplier_credits sc where sc.company_id=public.current_company_id() and sc.kind in ('excedente','adiantamento') and sc.account_id is not null and sc.moved_at between p_start and p_end),0),
  'receivable',coalesce((select sum(open_amount) from financial_entries where entry_type='receber' and status not in ('pago','cancelado')),0),
  'payable',coalesce((select sum(open_amount) from financial_entries where entry_type='pagar' and status not in ('pago','cancelado')),0),
  'overdue_receivable',coalesce((select sum(open_amount) from financial_entries,hoje where entry_type='receber' and open_amount>0 and due_date<hoje.dia and status not in ('pago','cancelado')),0),
  'late_purchases',(select count(*) from purchase_orders,hoje where expected_at<hoje.dia and status not in ('recebido_completo','conferido','liberado_para_producao','cancelado')),
  'blocked_orders',(select count(*) from orders where blocked_reason is not null and operational_status not in ('finalizado','cancelado')),
  'waiting_materials',(select count(*) from production_orders where status='aguardando_material'),
  'quotes_open',(select count(*) from quotes where status not in ('aprovado','recusado','cancelado','perdido') and (created_at at time zone 'America/Sao_Paulo')::date between p_start and p_end),
  'sales_by_type',coalesce((select jsonb_agg(x order by x.total desc) from (select st.name,sum(s.total) total,count(*) quantity from vendas s join sale_types st on st.id=s.sale_type_id where s.local_em::date between p_start and p_end group by st.name) x),'[]'::jsonb),
  'quotes_by_status',coalesce((select jsonb_agg(x order by x.quantity desc) from (select status,count(*) quantity,coalesce(sum(total),0) total from quotes where (created_at at time zone 'America/Sao_Paulo')::date between p_start and p_end group by status) x),'[]'::jsonb),
  'pipeline_by_stage',coalesce((select jsonb_agg(x order by x.sort_order) from (select ps.name,ps.color,ps.sort_order,count(l.id) quantity,coalesce(sum(l.estimated_value),0) total from pipeline_stages ps left join leads l on l.stage_id=ps.id and l.deleted_at is null and case when ps.is_won or ps.is_lost then l.stage_changed_at>=now()-interval '60 days' else l.status='aberto' end group by ps.id,ps.name,ps.color,ps.sort_order) x),'[]'::jsonb),
  'monthly_sales',coalesce((select jsonb_agg(x order by x.mes) from (select date_trunc('month',local_em)::date mes,sum(total) total,count(*) quantity from vendas where local_em>=date_trunc('month',p_end::timestamp)-interval '5 months' and local_em<date_trunc('month',p_end::timestamp)+interval '1 month' group by 1) x),'[]'::jsonb)
)
$function$;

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
    'taxa_conversao', (
      SELECT CASE WHEN leads_tot > 0 THEN ROUND((vendas_tot::NUMERIC / leads_tot * 100)::NUMERIC, 1) ELSE 0 END
      FROM (
        SELECT
          (SELECT COUNT(*) FROM public.leads WHERE company_id = v_cid AND deleted_at IS NULL AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim) AS leads_tot,
          (SELECT COUNT(*) FROM public.sales WHERE company_id = v_cid AND operational_status<>'cancelado' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim) AS vendas_tot
      ) sub
    ),
    -- Orçamentos
    'orcamentos_mes',       (SELECT COUNT(*) FROM public.quotes WHERE company_id = v_cid AND (created_at AT TIME ZONE 'America/Sao_Paulo')::DATE BETWEEN v_inicio AND v_fim),
    'orcamentos_pendentes', (SELECT COUNT(*) FROM public.quotes WHERE company_id = v_cid AND status NOT IN ('aprovado','recusado','cancelado','perdido')),
    -- Operação
    'em_producao',        (SELECT COUNT(*) FROM public.production_orders WHERE company_id = v_cid AND status NOT IN ('concluido','finalizado','cancelado','recebido_completo','conferido','liberado_para_producao')),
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
commit;
