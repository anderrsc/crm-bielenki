begin;
-- CRM-012: prazos reais. O prazo de produção é informado na aprovação do orçamento (quotes.production_deadline),
-- mas a ordem de produção nascia sem data (planned_end), então a tela mostrava "Sem prazo definido" e os alertas
-- de atraso (Pendências, painel) nunca disparavam. A data agora segue o orçamento aprovado.

-- Prazo de produção do orçamento da venda: o aprovado primeiro; sem ele, o mais recente que tenha prazo.
create or replace function crm_private.order_production_deadline(p_order uuid) returns date
language sql stable security definer set search_path = pg_catalog, public as $$
  select q.production_deadline
    from public.orders o
    join public.quotes q on q.sale_id = o.sale_id and q.company_id = o.company_id
   where o.id = p_order and q.production_deadline is not null
   order by (q.status = 'aprovado') desc, q.created_at desc
   limit 1
$$;
revoke all on function crm_private.order_production_deadline(uuid) from public, anon, authenticated;

-- OP nova herda o prazo do orçamento, a menos que já venha com data.
create or replace function crm_private.op_prazo_do_orcamento() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.planned_end is null then
    new.planned_end := crm_private.order_production_deadline(new.order_id);
  end if;
  return new;
end $$;
revoke all on function crm_private.op_prazo_do_orcamento() from public, anon, authenticated;
drop trigger if exists production_orders_prazo on public.production_orders;
create trigger production_orders_prazo before insert on public.production_orders
  for each row execute function crm_private.op_prazo_do_orcamento();

-- Prazo do orçamento mudou (ou o orçamento acabou de ser ligado à venda, o que na aprovação acontece depois de a OP nascer): as OPs abertas que seguiam o prazo antigo (ou estavam sem data) acompanham.
-- Data ajustada à mão na OP, diferente da do orçamento, não é sobrescrita.
create or replace function crm_private.quote_prazo_para_ops() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.production_deadline is null or new.sale_id is null then return new; end if;
  update public.production_orders po
     set planned_end = new.production_deadline
    from public.orders o
   where o.id = po.order_id and o.sale_id = new.sale_id and o.company_id = new.company_id
     and po.status not in ('cancelado', 'cancelada', 'concluida', 'concluido', 'finalizado')
     and (po.planned_end is null or po.planned_end is not distinct from old.production_deadline)
     and po.planned_end is distinct from new.production_deadline;
  return new;
end $$;
revoke all on function crm_private.quote_prazo_para_ops() from public, anon, authenticated;
drop trigger if exists quotes_prazo_para_ops on public.quotes;
create trigger quotes_prazo_para_ops after update of production_deadline, sale_id on public.quotes
  for each row when (new.production_deadline is distinct from old.production_deadline or new.sale_id is distinct from old.sale_id)
  execute function crm_private.quote_prazo_para_ops();

-- OPs abertas que já estavam sem data passam a ter a do orçamento (as que não têm prazo em orçamento nenhum seguem vazias).
update public.production_orders po
   set planned_end = crm_private.order_production_deadline(po.order_id)
 where po.planned_end is null
   and po.status not in ('cancelado', 'cancelada', 'concluida', 'concluido', 'finalizado')
   and crm_private.order_production_deadline(po.order_id) is not null;

commit;
