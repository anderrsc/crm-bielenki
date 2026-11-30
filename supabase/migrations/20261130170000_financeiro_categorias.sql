-- Números do financeiro (30/11/2026). Pode ser rodada mais de uma vez.
-- 1) Categoria automática nas contas novas: receita pelo tipo de venda, compra pelos itens.
-- 2) Contas antigas sem categoria: só SUGERE; quem grava é a pessoa, pela tela (nada é preenchido aqui).
-- 3) Transferência entre contas sai da DRE (não é receita nem despesa).
-- 4) Resumo executivo passa a mostrar tudo que está em aberto, inclusive o que vence depois.
begin;
set local client_min_messages = warning;

-- Duas categorias que faltavam, só para empresas que já usam categorias.
insert into public.financial_categories(company_id, name, entry_type, dre_group)
  select c.company_id, n.name, n.kind::public.financial_entry_type, n.grp
  from (select distinct company_id from public.financial_categories) c
  cross join (values ('Materiais diversos', 'pagar', 'custo'), ('Venda de estruturas e fachadas', 'receber', 'receita')) n(name, kind, grp)
  on conflict do nothing;

create or replace function public.seed_financial_classifications() returns void language plpgsql security invoker set search_path=public as $$
declare cid uuid:=public.current_company_id();
begin
  perform public.require_table_access('financial_entries','update');
  if cid is null then raise exception 'Empresa nao encontrada'; end if;
  insert into public.financial_categories(company_id,name,entry_type)
    select cid,n,'pagar'::public.financial_entry_type from unnest(array['Compra de bobinas','Compra de perfis','Compra de vidros','Compra de acessórios','Pintura','Ferramentas','Equipamentos','Combustível','Frete','Salários','Encargos trabalhistas','Comissões','Benefícios','Impostos','Aluguel','Energia','Água','Internet','Sistemas','Manutenção','Terceirizações','Despesas bancárias','Despesas administrativas']) n on conflict do nothing;
  insert into public.financial_categories(company_id,name,entry_type,dre_group)
    values (cid,'Materiais diversos','pagar','custo') on conflict do nothing;
  insert into public.financial_categories(company_id,name,entry_type)
    select cid,n,'receber'::public.financial_entry_type from unnest(array['Venda de calhas','Venda de esquadrias','Venda de estruturas e fachadas','Serviços','Outras receitas']) n on conflict do nothing;
  insert into public.financial_cost_centers(company_id,name)
    select cid,n from unnest(array['Administração','Comercial','Fábrica de calhas','Produção de esquadrias','Instalação de calhas','Instalação de esquadrias','Veículos e transporte','Manutenção','Estoque','Outros']) n on conflict do nothing;
end $$;

-- Categoria de receita de cada tipo de venda (editável em Categorias e centros de custos).
alter table public.sale_types add column if not exists revenue_category_id uuid references public.financial_categories(id) on delete set null;
update public.sale_types st set revenue_category_id = fc.id
  from public.financial_categories fc
  where st.revenue_category_id is null and fc.company_id = st.company_id and fc.entry_type = 'receber' and fc.active
    and lower(btrim(fc.name)) = lower(case
      when st.name ilike '%acess%' then 'Outras receitas'
      when st.name ilike '%calha%' then 'Venda de calhas'
      when st.name ilike any (array['%esquadria%', '%janela%', 'port%']) then 'Venda de esquadrias'
      when st.name ilike any (array['%estrutura%', '%fachada%']) then 'Venda de estruturas e fachadas'
      when st.name ilike any (array['%manuten%', '%servi%']) then 'Serviços'
      else 'Outras receitas' end);

create or replace function public.set_sale_type_revenue_category(p_sale_type uuid, p_category uuid default null)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare c uuid := public.current_company_id();
begin
  perform public.require_table_access('financial_entries', 'update');
  if p_category is not null and not exists (select 1 from public.financial_categories
      where id = p_category and company_id = c and entry_type = 'receber' and active) then
    raise exception 'Escolha uma categoria de receita ativa';
  end if;
  update public.sale_types set revenue_category_id = p_category where id = p_sale_type and company_id = c;
  if not found then raise exception 'Tipo de venda não encontrado'; end if;
end $$;
revoke all on function public.set_sale_type_revenue_category(uuid, uuid) from public, anon;
grant execute on function public.set_sale_type_revenue_category(uuid, uuid) to authenticated;

-- Regra única, usada nas contas novas e na sugestão para as antigas.
-- Devolve null quando não dá para saber (despesa lançada à mão) ou não se aplica (transferência).
create or replace function crm_private.suggested_financial_category(p_entry uuid) returns uuid
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare e public.financial_entries; found_id uuid; wanted text;
begin
  select * into e from public.financial_entries where id = p_entry
    and (auth.uid() is null or company_id = public.current_company_id());
  if e.id is null or e.origin = 'ajuste' then return null; end if;
  if e.entry_type = 'receber' then
    select fc.id into found_id from public.sales s
      join public.sale_types st on st.id = s.sale_type_id and st.company_id = s.company_id
      join public.financial_categories fc on fc.id = st.revenue_category_id and fc.company_id = s.company_id
      where s.id = e.sale_id and s.company_id = e.company_id and fc.entry_type = 'receber' and fc.active;
    if found_id is not null then return found_id; end if;
    wanted := case when exists (select 1 from public.service_orders so where so.financial_entry_id = e.id and so.company_id = e.company_id)
      then 'Serviços' else 'Outras receitas' end;
  elsif e.purchase_order_id is not null then
    -- Categoria que soma o maior valor entre os itens da compra.
    select x.name into wanted from (
      select case
        when k.kind ~* 'bobina|chapas? de calha' then 'Compra de bobinas'
        when k.kind ~* 'perfil|perfis|cano' then 'Compra de perfis'
        when k.kind ~* 'vidro' then 'Compra de vidros'
        when k.kind ~* 'pintura' then 'Pintura'
        when k.kind ~* 'acess|componente|el[eé]tric|borracha|fechadura|rod[ií]zio|trilho|parafuso|silicone|^pu$|motor|ferrage' then 'Compra de acessórios'
        when k.description ~* 'gasolina|diesel|etanol|combust' then 'Combustível'
        else 'Materiais diversos' end as name, k.total
      from (
        select coalesce(nullif(nullif(btrim(i.category), ''), 'Outro'), mc.name, '') as kind, i.description, i.total
        from public.purchase_order_items i
        left join public.materials m on m.id = i.material_id and m.company_id = i.company_id
        left join public.material_categories mc on mc.id = m.category_id and mc.company_id = i.company_id
        where i.purchase_order_id = e.purchase_order_id and i.company_id = e.company_id
      ) k
    ) x group by x.name order by sum(x.total) desc, x.name limit 1;
  end if;
  if wanted is null then return null; end if;
  select id into found_id from public.financial_categories
    where company_id = e.company_id and entry_type = e.entry_type and active and lower(btrim(name)) = lower(wanted);
  return found_id;
end $$;
revoke all on function crm_private.suggested_financial_category(uuid) from public, anon;
grant usage on schema crm_private to authenticated;
grant execute on function crm_private.suggested_financial_category(uuid) to authenticated;

-- Preenche no fim da transação: aí a venda, o serviço e os itens da compra já existem.
create or replace function crm_private.categorize_new_entry() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare target uuid; category uuid;
begin
  if tg_table_name = 'purchase_order_items' then
    -- Só conta recém-criada: mexer numa compra antiga não classifica sem a pessoa confirmar.
    select id into target from public.financial_entries
      where purchase_order_id = new.purchase_order_id and company_id = new.company_id and category_id is null
        and created_at > now() - interval '1 hour' limit 1;
  else
    select id into target from public.financial_entries where id = new.id and category_id is null;
  end if;
  if target is null then return null; end if;
  category := crm_private.suggested_financial_category(target);
  if category is not null then
    update public.financial_entries set category_id = category where id = target and category_id is null;
  end if;
  return null;
end $$;
revoke all on function crm_private.categorize_new_entry() from public, anon, authenticated;
drop trigger if exists financial_entry_auto_category on public.financial_entries;
create constraint trigger financial_entry_auto_category after insert on public.financial_entries
  deferrable initially deferred for each row when (new.category_id is null) execute function crm_private.categorize_new_entry();
drop trigger if exists purchase_item_auto_category on public.purchase_order_items;
create constraint trigger purchase_item_auto_category after insert on public.purchase_order_items
  deferrable initially deferred for each row execute function crm_private.categorize_new_entry();

-- Contas antigas sem categoria, com a sugestão. Só leitura, com as mesmas regras de acesso da tela.
create or replace function public.financial_category_suggestions() returns jsonb
language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare c uuid := public.current_company_id(); result jsonb;
begin
  if c is null or not public.has_table_access('financial_entries', 'select') then
    raise exception 'Sem acesso financeiro' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.entry_type desc, q.competence, q.id), '[]'::jsonb) into result from (
    select e.id, e.description, e.entry_type::text as entry_type, e.total_amount as total,
      coalesce(e.competence_date, (e.created_at at time zone 'America/Sao_Paulo')::date) as competence,
      coalesce(cl.name, sp.name) as party, crm_private.suggested_financial_category(e.id) as category_id
    from public.financial_entries e
    left join public.clients cl on cl.id = e.client_id and cl.company_id = e.company_id
    left join public.suppliers sp on sp.id = e.supplier_id and sp.company_id = e.company_id
    where e.company_id = c and e.category_id is null and e.status::text <> 'cancelado' and e.origin <> 'ajuste'
    order by e.entry_type desc, 5, e.id limit 500
  ) q;
  return result;
end $$;
revoke all on function public.financial_category_suggestions() from public, anon;
grant execute on function public.financial_category_suggestions() to authenticated;

-- Grava o que a pessoa conferiu. Nunca troca categoria já preenchida.
create or replace function public.apply_financial_categories(p_items jsonb) returns integer
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare changed integer;
begin
  perform public.require_table_access('financial_entries', 'update');
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'Selecione de 1 a 500 contas'; end if;
  update public.financial_entries e set category_id = x.category_id
    from jsonb_to_recordset(p_items) as x(id uuid, category_id uuid)
    where e.id = x.id and x.category_id is not null and e.company_id = public.current_company_id()
      and e.category_id is null and e.status::text <> 'cancelado';
  get diagnostics changed = row_count;
  return changed;
end $$;
revoke all on function public.apply_financial_categories(jsonb) from public, anon;
grant execute on function public.apply_financial_categories(jsonb) to authenticated;

-- DRE: igual à de 20261113100000, sem as transferências entre contas (origem 'ajuste').
create or replace function public.financial_dre_lines(p_start date, p_end date, p_sale_type uuid default null)
returns table(month date, grp text, category text, amount numeric)
language sql stable security invoker set search_path=pg_catalog,public as $$
  with e as (
    select fe.id, fe.entry_type::text as kind, fe.total_amount, coalesce(fe.interest_amount,0) as interest, coalesce(fe.discount_amount,0) as discount,
      date_trunc('month', coalesce(fe.competence_date, (fe.created_at at time zone 'America/Sao_Paulo')::date))::date as month,
      fc.name as category, fc.dre_group, sl.sale_type_id,
      exists(select 1 from public.financial_entry_allocations a where a.entry_id=fe.id) as allocated
    from public.financial_entries fe
    left join public.financial_categories fc on fc.id=fe.category_id and fc.company_id=fe.company_id
    left join public.sales sl on sl.id=fe.sale_id and sl.company_id=fe.company_id
    where fe.company_id=(select public.current_company_id()) and fe.status::text<>'cancelado' and fe.origin<>'ajuste'
      and coalesce(fe.competence_date, (fe.created_at at time zone 'America/Sao_Paulo')::date) between p_start and p_end
  ), share as (
    -- Parte da conta que pertence ao tipo de venda pedido (1 = inteira).
    select e.*, case
      when p_sale_type is null then 1::numeric
      when e.allocated then coalesce((select sum(a.amount) filter (where o.sale_type_id=p_sale_type) / nullif(sum(a.amount),0)
        from public.financial_entry_allocations a left join public.orders o on o.id=a.order_id where a.entry_id=e.id),0)
      when e.sale_type_id=p_sale_type then 1::numeric else 0::numeric end as part
    from e
  ), lines as (
    select month, case when kind='receber' then coalesce(dre_group,'receita') else coalesce(dre_group,'outras') end as grp,
      coalesce(category, case when kind='receber' then 'Receitas sem categoria' else 'Despesas sem categoria' end) as category,
      round((total_amount - interest + discount) * part, 2)
        * case when kind='pagar' and coalesce(dre_group,'outras')='financeiro' then -1 else 1 end as amount from share where part > 0
    union all
    select month, 'deducao', 'Descontos concedidos', round(discount * part, 2) from share where kind='receber' and discount > 0 and part > 0
    union all
    select month, 'financeiro', 'Juros recebidos', round(interest * part, 2) from share where kind='receber' and interest > 0 and part > 0
    union all
    select month, 'financeiro', 'Juros pagos', round(-interest * part, 2) from share where kind='pagar' and interest > 0 and part > 0
    union all
    select month, 'financeiro', 'Descontos obtidos', round(discount * part, 2) from share where kind='pagar' and discount > 0 and part > 0
  )
  select month, grp, category, sum(amount) from lines group by month, grp, category having sum(amount) <> 0;
$$;

-- Relatórios: igual à de 20261117172000; só o "executivo" muda (sem recorte por vencimento).
-- Mantém as chaves antigas no topo para a tela anterior continuar funcionando durante a publicação.
do $$ declare definition text; updated text; begin
  select pg_get_functiondef('public.financial_report_data(text,date,date,uuid,integer)'::regprocedure) into definition;
  if position('''receber'', public.financial_control_totals' in definition) > 0 then return; end if;
  updated := replace(definition,
    'return public.financial_control_totals(p_from=>p_start,p_to=>p_end,p_sale_type=>p_sale_type);',
    'return public.financial_control_totals(p_sale_type=>p_sale_type) || jsonb_build_object(
    ''receber'', public.financial_control_totals(p_type=>''receber'',p_sale_type=>p_sale_type),
    ''pagar'', public.financial_control_totals(p_type=>''pagar'',p_sale_type=>p_sale_type));');
  if updated = definition then raise exception 'financial_report_data diferente do esperado: revisar o resumo executivo'; end if;
  execute updated;
end $$;

commit;
