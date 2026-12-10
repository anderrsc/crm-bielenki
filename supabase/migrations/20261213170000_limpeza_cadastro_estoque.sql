-- CRM-013: limpeza do cadastro de estoque. Pode ser rodada mais de uma vez.
--  1. Duplicados do mesmo material (mesmo nome sem o código, mesma unidade, mesmo código) viram um só.
--  2. Catálogo de venda e serviços (calhas, rufos, mão de obra, frete...) deixam de contar como estoque (controla_estoque = false)
--     e saem da tela de Estoque (v_estoque). O saldo completo (v_stock_balance) continua igual para desfazer, devolver e cancelar.
--  3. O código do fornecedor sai do nome e vai para o campo código.
--  4. Bobina em kg, com o peso por metro quando a medida está no nome ou no código; perfil em barra.
--  5. A compra importada reconhece o material pelo nome ou pelo nome sem o código (sem trocar um código por outro)
--     e não cria categoria nova.
begin;
set local client_min_messages = warning;

alter table public.materials add column if not exists controla_estoque boolean not null default true;
alter table public.materials add column if not exists kg_por_metro numeric(10,4);
comment on column public.materials.controla_estoque is 'false: item de catálogo, serviço ou logística; não aparece no saldo do estoque.';
comment on column public.materials.kg_por_metro is 'Bobina: kg por metro linear (largura x espessura x 2700 kg/m³). Vazio quando a medida não está no nome.';

-- Código do fornecedor no começo do nome: "ASU-001 - TRILHO" -> {ASU-001, TRILHO}. O código precisa ter um dígito
-- ("Silicone - Branco" não é código).
create or replace function crm_private.material_code_split(p_name text) returns text[]
language sql immutable set search_path = pg_catalog as $$
  select regexp_match(coalesce(p_name, ''), '^((?=[A-Za-z0-9./-]*[0-9])[A-Za-z0-9][A-Za-z0-9./-]*) - (.+)$')
$$;

-- Nome sem o código do fornecedor ("ASU-001 - TRILHO" e "TRILHO" dão a mesma chave).
create or replace function crm_private.material_name_key(p_name text) returns text
language sql immutable set search_path = pg_catalog, crm_private as $$
  select lower(regexp_replace(coalesce((crm_private.material_code_split(p_name))[2], p_name, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- Peso por metro da bobina a partir do texto: "BOB NAT 250X0,5 ..." ou "Bobina de Alumínio 0.7mm C/800mm".
create or replace function crm_private.bobina_kg_por_metro(p_name text) returns numeric
language plpgsql immutable set search_path = pg_catalog as $$
declare m text[]; w numeric; t numeric;
begin
  m := regexp_match(coalesce(p_name, ''), '(\d+(?:[.,]\d+)?)\s*[xX]\s*(\d+(?:[.,]\d+)?)');
  if m is not null then
    w := replace(m[1], ',', '.')::numeric; t := replace(m[2], ',', '.')::numeric;
  else
    m := regexp_match(coalesce(p_name, ''), '(\d+(?:[.,]\d+)?)\s*mm\s*C/\s*(\d+(?:[.,]\d+)?)\s*mm', 'i');
    if m is null then return null; end if;
    t := replace(m[1], ',', '.')::numeric; w := replace(m[2], ',', '.')::numeric;
  end if;
  if w <= 0 or t <= 0 or w > 2000 or t > 5 then return null; end if;
  return round((w / 1000.0) * (t / 1000.0) * 2700, 4);
end $$;

-- Junta dois cadastros do mesmo material: tudo que apontava para o repetido passa a apontar para o que fica.
-- Só junta material da mesma unidade; se um dos dois controla estoque, o que fica controla.
create or replace function crm_private.merge_materials(p_keep uuid, p_drop uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k public.materials; d public.materials; r record;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then return; end if;
  select * into k from public.materials where id = p_keep for update;
  select * into d from public.materials where id = p_drop for update;
  if k.id is null or d.id is null then return; end if;
  if k.company_id <> d.company_id then raise exception 'Materiais de empresas diferentes não se juntam'; end if;
  if lower(k.unit) <> lower(d.unit) then raise exception 'Materiais com unidades diferentes (% e %) não se juntam', k.unit, d.unit; end if;
  for r in select c.conrelid::regclass::text as tbl, a.attname::text as col
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'public.materials'::regclass and array_length(c.conkey, 1) = 1 loop
    execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_keep, p_drop;
  end loop;
  delete from public.materials where id = p_drop;
  update public.materials set sku = coalesce(sku, d.sku),
      category_id = coalesce(category_id, d.category_id), minimum_stock = greatest(minimum_stock, d.minimum_stock),
      kg_por_metro = coalesce(kg_por_metro, d.kg_por_metro), controla_estoque = controla_estoque or d.controla_estoque,
      active = active or d.active
    where id = p_keep;
end $$;
revoke all on function crm_private.merge_materials(uuid, uuid) from public, anon, authenticated;

do $$
declare r record; g record; logistica uuid; parts text[];
begin
  -- 1. Duplicados: mesmo nome sem o código, mesma unidade e no máximo um código (no nome ou no campo código).
  --    "ASU-001 - TRILHO" e "ASU-002 - TRILHO" são produtos diferentes e não se juntam.
  --    Fica o que tem código; empatou, o que tem mais movimentação.
  for g in
    select array_agg(x.id order by (x.sku is not null) desc, x.mov desc, x.name, x.id) as ids
      from (select m.*, crm_private.material_name_key(m.name) as k,
                   lower(coalesce(m.sku, (crm_private.material_code_split(m.name))[1])) as code,
                   (select count(*) from public.stock_movements s where s.material_id = m.id) as mov
              from public.materials m) x
     where x.k <> ''
     group by x.company_id, x.k, lower(x.unit)
    having count(*) > 1 and count(distinct x.code) <= 1
  loop
    for i in 2 .. array_length(g.ids, 1) loop perform crm_private.merge_materials(g.ids[1], g.ids[i]); end loop;
  end loop;
  -- Broca de 3,5 mm escrita de dois jeitos.
  for r in select k.id as keep, d.id as drop_id
      from public.materials k join public.materials d on d.company_id = k.company_id and lower(d.unit) = lower(k.unit)
     where k.name = 'Broca de Aço Rápido 3,5mm' and d.name = 'BROCA ACO RAPIDO 3,5MM' loop
    perform crm_private.merge_materials(r.keep, r.drop_id);
  end loop;

  -- 2. Catálogo de venda, serviços e logística não são estoque (depois da junção, para contar as movimentações juntas).
  --    Item de catálogo que já teve movimentação continua no estoque.
  update public.materials m set controla_estoque = false
    from public.material_categories c
   where c.id = m.category_id and m.controla_estoque
     and (c.name in ('Logistica', 'Mao de Obra', 'Servicos') or m.unit = 'serv'
          or (c.name in ('Calhas', 'Condutores', 'Pingadeiras', 'Rufos', 'Acessorios')
              and not exists (select 1 from public.stock_movements s where s.material_id = m.id)));
  -- Entrega e frete caíram em "Outro": são logística.
  for r in select m.id, m.company_id from public.materials m where lower(m.name) in ('entrega', '000001 - entrega', 'frete') loop
    select id into logistica from public.material_categories where company_id = r.company_id and name = 'Logistica' limit 1;
    update public.materials set controla_estoque = false, category_id = coalesce(logistica, category_id) where id = r.id;
  end loop;

  -- 3. Código do fornecedor no começo do nome ("ASU-001 - TRILHO ...") vai para o campo código.
  for r in select m.id, m.company_id, m.name, m.sku from public.materials m where crm_private.material_code_split(m.name) is not null loop
    parts := crm_private.material_code_split(r.name);
    if r.sku is null and not exists (select 1 from public.materials o where o.company_id = r.company_id and o.sku = left(parts[1], 60) and o.id <> r.id) then
      update public.materials set sku = left(parts[1], 60), name = btrim(parts[2]) where id = r.id;
    elsif lower(r.sku) = lower(parts[1]) then
      update public.materials set name = btrim(parts[2]) where id = r.id;
    end if;
  end loop;

  -- 4. Bobina em kg (com o peso por metro quando dá para ler no nome ou no código); perfil em barra.
  update public.materials m set unit = 'kg'
    from public.material_categories c where c.id = m.category_id and c.name = 'Alumínio bobina' and m.unit <> 'kg';
  update public.materials m set kg_por_metro = coalesce(crm_private.bobina_kg_por_metro(m.name), crm_private.bobina_kg_por_metro(m.sku))
    from public.material_categories c where c.id = m.category_id and c.name = 'Alumínio bobina' and m.kg_por_metro is null;
  update public.materials m set unit = 'barra'
    from public.material_categories c where c.id = m.category_id and c.name = 'Perfil' and m.unit = 'un';
end $$;

-- Saldo completo (desfazer entrada, devolução e cancelamento de compra conferem aqui, inclusive de item fora do estoque).
create or replace view public.v_stock_balance with (security_invoker=true) as
select m.id,m.company_id,m.sku,m.name,mc.name category,sl.name location,m.unit,coalesce(sum(case when sm.movement_type in ('entrada','devolucao') then sm.quantity when sm.movement_type='ajuste' then sm.quantity else -abs(sm.quantity) end),0) balance
from public.materials m left join public.material_categories mc on mc.id=m.category_id cross join public.stock_locations sl left join public.stock_movements sm on sm.material_id=m.id and sm.location_id=sl.id where sl.company_id=m.company_id group by m.id,mc.name,sl.name;

-- Tela de Estoque: só o que controla estoque.
create or replace view public.v_estoque with (security_invoker=true) as
select b.* from public.v_stock_balance b join public.materials m on m.id = b.id where m.controla_estoque;
revoke all on public.v_estoque from public, anon;
grant select on public.v_estoque to authenticated;

-- 5. Compra manual/importada: acha o material pelo nome ou pelo nome sem o código (código diferente = outro material); categoria desconhecida vira "Outro".
create or replace function public.create_manual_purchase_unchecked(p_payload jsonb)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare c uuid:=public.current_company_id(); dup text; names text[]; po uuid; entry_id uuid; item jsonb; total_value numeric;
  paid_value numeric:=round(coalesce(nullif(p_payload->>'paid_amount','')::numeric,0),2);
  credit_value numeric:=round(coalesce(nullif(p_payload->>'use_credit','')::numeric,0),2);
  paid_on date:=coalesce(nullif(p_payload->>'paid_at','')::date,current_date);
  account uuid:=nullif(p_payload->>'receiving_account_id','')::uuid;
  due date:=nullif(p_payload->>'due_date','')::date;
  target_order uuid:=nullif(p_payload->>'order_id','')::uuid; o public.orders; supplier uuid; material uuid; category_id uuid; item_name text; pay_now numeric; excess numeric; pid uuid;
  item_code text; split text[]; new_unit text; cat_name text;
begin
  if c is null then raise exception 'Usuário sem empresa'; end if;
  supplier:=(p_payload->>'supplier_id')::uuid;
  if not exists(select 1 from public.suppliers where id=supplier and company_id=c) then raise exception 'Fornecedor inválido'; end if;
  select coalesce(sum((x->>'quantity')::numeric*(x->>'unit_price')::numeric),0) into total_value from jsonb_array_elements(p_payload->'items') x;
  total_value:=round(total_value,2);
  if total_value<=0 then raise exception 'Inclua ao menos um item com valor'; end if;
  if paid_value<0 or credit_value<0 then raise exception 'Valor pago inválido'; end if;
  if credit_value>total_value then raise exception 'Crédito usado maior que o valor da compra'; end if;
  if target_order is not null then
    select * into o from public.orders where id=target_order and company_id=c;
    if o.id is null then raise exception 'Pedido inválido'; end if;
  end if;
  if account is not null and not exists(select 1 from public.receiving_accounts where id=account and company_id=c) then raise exception 'Conta inválida'; end if;
  -- Evita lançar a mesma nota duas vezes: mesmo fornecedor, mesmo valor (±R$ 1) e mesmos itens, nos últimos 30 dias.
  -- Se for mesmo outra compra, a tela manda allow_duplicate=true.
  if not coalesce(nullif(p_payload->>'allow_duplicate','')::boolean,false) then
    select array_agg(lower(trim(coalesce(nullif(trim(x->>'description'),''),x->>'category'))) order by lower(trim(coalesce(nullif(trim(x->>'description'),''),x->>'category')))) into names
      from jsonb_array_elements(p_payload->'items') x;
    select p.order_number into dup from public.purchase_orders p
      where p.company_id=c and p.supplier_id=supplier and p.status not in ('cancelado','cancelada')
        and abs(p.total-total_value)<=1 and p.created_at>now()-interval '30 days'
        and names = (select array_agg(lower(trim(i.description)) order by lower(trim(i.description))) from public.purchase_order_items i where i.purchase_order_id=p.id)
      order by p.created_at desc limit 1;
    if dup is not null then
      raise exception 'Compra parecida já lançada: % (mesmo fornecedor, valor e itens). Se for outra compra, marque "É outra compra, não é duplicada" e salve de novo.', dup;
    end if;
  end if;
  insert into public.purchase_orders(company_id,order_number,supplier_id,buyer_id,status,total,ordered_at,expected_at,notes,order_id)
  values(c,public.next_number('COM','public.purchase_orders',c),supplier,auth.uid(),'pedido_enviado_ao_fornecedor',total_value,current_date,nullif(p_payload->>'expected_at','')::date,p_payload->>'notes',o.id) returning id into po;
  for item in select * from jsonb_array_elements(p_payload->'items') loop
    item_name:=trim(coalesce(nullif(trim(item->>'description'),''),item->>'category'));
    if item_name is null or item_name='' then raise exception 'Informe o que está comprando'; end if;
    item_code:=nullif(trim(coalesce(item->>'code','')),'');
    material:=null; category_id:=null;
    if nullif(item->>'material_id','') is not null then select id into material from public.materials where id=(item->>'material_id')::uuid and company_id=c; end if;
    -- Código do item: o informado ou o que vem no começo da descrição ("ASU-001 - TRILHO").
    split:=crm_private.material_code_split(item_name);
    item_code:=coalesce(item_code,left(split[1],60));
    if material is null then
      -- Nome igual (como antes). O código sozinho não basta: fornecedores diferentes repetem códigos.
      select id into material from public.materials where company_id=c and lower(name)=lower(item_name)
        order by active desc, (item_code is not null and lower(coalesce(sku,''))=lower(item_code)) desc limit 1;
    end if;
    if material is null and crm_private.material_name_key(item_name)<>'' then
      -- Mesmo nome sem o código, desde que o código não seja outro ("ASU-002 - TRILHO" não é o "ASU-001 - TRILHO").
      select id into material from public.materials where company_id=c
        and crm_private.material_name_key(name)=crm_private.material_name_key(item_name)
        and (item_code is null or lower(coalesce(sku,(crm_private.material_code_split(name))[1],item_code))=lower(item_code))
        order by active desc, (item_code is not null and lower(coalesce(sku,''))=lower(item_code)) desc limit 1;
    end if;
    if material is null then
      cat_name:=coalesce(nullif(item->>'category',''),'Outro');
      select id into category_id from public.material_categories where company_id=c and lower(name)=lower(cat_name) limit 1;
      if category_id is null then select id into category_id from public.material_categories where company_id=c and name='Outro' limit 1; end if;
      if category_id is null then insert into public.material_categories(company_id,name) values(c,'Outro') returning id into category_id; end if;
      if split is not null then item_name:=btrim(split[2]); end if;
      if item_code is not null and exists(select 1 from public.materials where company_id=c and sku=item_code) then item_code:=null; end if;
      new_unit:=coalesce(nullif(item->>'unit',''),'un');
      if exists(select 1 from public.material_categories where id=category_id and name='Alumínio bobina') then new_unit:='kg'; end if;
      insert into public.materials(company_id,category_id,sku,name,unit,active) values(c,category_id,item_code,item_name,new_unit,true) returning id into material;
    end if;
    insert into public.purchase_order_items(company_id,purchase_order_id,material_id,category,description,unit,requested_quantity,purchased_quantity,unit_price,supplier_id,status,notes,order_id,sale_id,client_id)
    values(c,po,material,item->>'category',trim(coalesce(nullif(trim(item->>'description'),''),item->>'category')),coalesce(nullif(item->>'unit',''),'un'),(item->>'quantity')::numeric,(item->>'quantity')::numeric,(item->>'unit_price')::numeric,supplier,'comprado',item->>'notes',o.id,o.sale_id,o.client_id);
  end loop;
  select id into entry_id from public.financial_entries where purchase_order_id=po and origin='compra';
  if due is not null and entry_id is not null then update public.financial_entries set due_date=due where id=entry_id; end if;
  if credit_value>0 then perform public.use_supplier_credit(entry_id,credit_value,paid_on); end if;
  pay_now:=least(paid_value,total_value-credit_value);
  excess:=paid_value-pay_now;
  if pay_now>0 then
    pid:=public.register_payment(entry_id,pay_now,paid_on,coalesce(nullif(p_payload->>'payment_method',''),'pix'),'Pagamento informado no cadastro da compra');
    if account is not null then perform public.set_payment_account(pid,account); end if;
  end if;
  if excess>0 then
    insert into public.supplier_credits(company_id,supplier_id,amount,kind,financial_entry_id,payment_id,account_id,moved_at,notes)
      values(c,supplier,excess,'excedente',entry_id,pid,account,paid_on,'Pago a mais na compra');
  end if;
  return po;
end $function$;
revoke all on function public.create_manual_purchase_unchecked(jsonb) from public, anon, authenticated;

commit;
