-- Busca geral sem diferenciar acentos nem maiúsculas: "joao" encontra "João" e vice-versa.
-- Mesma regra da função accentPattern (lib/query.ts). O que foi digitado vale ao pé da letra.
create or replace function public.global_search(p_query text)
 returns table(entity_type text, entity_id uuid, title text, subtitle text, status text, href text, priority integer)
 language sql
 stable
 set search_path to 'public'
as $function$
  with term as (
    select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      regexp_replace(
        lower(translate(trim(p_query), 'áàâãäçéèêëíìîïñóòôõöúùûüÁÀÂÃÄÇÉÈÊËÍÌÎÏÑÓÒÔÕÖÚÙÛÜ', 'aaaaaceeeeiiiinooooouuuuaaaaaceeeeiiiinooooouuuu')),
        '([\\^$.*+?()\[\]{}|])', '\\\1', 'g'),
      'a', '[aáàâãä]', 'g'), 'c', '[cç]', 'g'), 'e', '[eéèêë]', 'g'), 'i', '[iíìîï]', 'g'),
      'n', '[nñ]', 'g'), 'o', '[oóòôõö]', 'g'), 'u', '[uúùûü]', 'g') as value
    where length(trim(p_query))>=2), matches as (
    select 'cliente'::text,c.id,c.name,
      concat_ws(' · ',nullif(c.whatsapp,''),nullif(c.phone,''),nullif(c.city,''))::text,
      c.status::text,('/clientes/'||c.id)::text,1
    from clients c,term where length(trim(p_query))>=2
      and (c.name ~* term.value or c.phone ~* term.value or c.whatsapp ~* term.value or c.email ~* term.value or c.tax_id ~* term.value)
    union all
    select 'pedido',o.id,o.order_number,concat_ws(' · ',c.name,st.name),
      o.operational_status,('/pedidos/'||o.id),2
    from orders o join clients c on c.id=o.client_id join sale_types st on st.id=o.sale_type_id,term
    where o.order_number ~* term.value or c.name ~* term.value or c.phone ~* term.value
    union all
    select 'orçamento',q.id,q.quote_number,concat_ws(' · ',c.name,st.name),
      q.status,('/orcamentos/'||q.id),3
    from quotes q join clients c on c.id=q.client_id join sale_types st on st.id=q.sale_type_id,term
    where q.quote_number ~* term.value or c.name ~* term.value or c.phone ~* term.value
    union all
    select 'venda',s.id,s.sale_number,concat_ws(' · ',c.name,st.name),
      s.financial_status::text,('/vendas/'||s.id),4
    from sales s join clients c on c.id=s.client_id join sale_types st on st.id=s.sale_type_id,term
    where s.sale_number ~* term.value or c.name ~* term.value or c.phone ~* term.value
    union all
    select 'compra',po.id,po.order_number,sup.name,
      po.status,('/compras/'||po.id),5
    from purchase_orders po join suppliers sup on sup.id=po.supplier_id,term
    where po.order_number ~* term.value or sup.name ~* term.value
    union all
    select 'fornecedor',s.id,s.name,concat_ws(' · ',s.city,s.state),
      s.status::text,('/fornecedores/'||s.id),6
    from suppliers s,term where s.name ~* term.value or s.tax_id ~* term.value or s.phone ~* term.value
    union all
    select 'material',m.id,m.name,concat_ws(' · ',m.sku,m.unit),
      case when m.active then 'ativo' else 'inativo' end,('/estoque?material='||m.id),7
    from materials m,term where m.name ~* term.value or m.sku ~* term.value
  ) select * from matches order by 7,3 limit 60
$function$;
