-- CRM-001: dados de teste ficam FORA de dashboard, financeiro, kanban, relatórios e buscas.
-- Como: coluna is_test nas 6 tabelas do fluxo + uma política RESTRITIVA de leitura. Toda consulta do
-- sistema passa a não enxergar teste, sem mexer em cada tela. Só administrador pode ligar "mostrar testes".
-- As funções do banco (SECURITY DEFINER) continuam enxergando tudo e propagam a marca ao gerar
-- venda, pedido, OP e contas a partir de um registro de teste.
begin;

alter table public.profiles add column if not exists show_test_data boolean not null default false;
alter table public.clients            add column if not exists is_test boolean not null default false;
alter table public.quotes             add column if not exists is_test boolean not null default false;
alter table public.sales              add column if not exists is_test boolean not null default false;
alter table public.orders             add column if not exists is_test boolean not null default false;
alter table public.production_orders  add column if not exists is_test boolean not null default false;
alter table public.financial_entries  add column if not exists is_test boolean not null default false;

-- Administrador com a opção "mostrar testes" ligada.
create or replace function public.can_see_tests() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.show_test_data from public.profiles p where p.id = auth.uid())
                  and public.has_role(array['administrador']::public.app_role[]), false)
$$;
revoke all on function public.can_see_tests() from public, anon;
grant execute on function public.can_see_tests() to authenticated, service_role;

do $$ declare t text; begin
  foreach t in array array['clients','quotes','sales','orders','production_orders','financial_entries'] loop
    execute format('create index if not exists %I on public.%I (is_test) where is_test', t || '_is_test_idx', t);
    execute format('drop policy if exists %I on public.%I', t || '_sem_teste', t);
    execute format('create policy %I on public.%I as restrictive for select using (not is_test or (select public.can_see_tests()))', t || '_sem_teste', t);
  end loop;
end $$;

-- Quem nasce de um registro de teste herda a marca.
create or replace function public.inherit_is_test() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name in ('quotes','sales') then
    new.is_test := new.is_test or coalesce((select is_test from public.clients where id = new.client_id), false);
  elsif tg_table_name = 'orders' then
    new.is_test := new.is_test or coalesce((select is_test from public.sales where id = new.sale_id), false)
                               or coalesce((select is_test from public.clients where id = new.client_id), false);
  elsif tg_table_name = 'production_orders' then
    new.is_test := new.is_test or coalesce((select is_test from public.orders where id = new.order_id), false);
  elsif tg_table_name = 'financial_entries' then
    new.is_test := new.is_test or coalesce((select is_test from public.sales where id = new.sale_id), false)
                               or coalesce((select is_test from public.clients where id = new.client_id), false);
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['quotes','sales','orders','production_orders','financial_entries'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_herda_teste', t);
    execute format('create trigger %I before insert on public.%I for each row execute function public.inherit_is_test()', t || '_herda_teste', t);
  end loop;
end $$;
-- Orçamento marcado como teste depois de criado: a venda gerada na aprovação herda dele.
create or replace function public.quote_sale_inherit_is_test() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sale_id is not null and new.is_test then
    update public.sales set is_test = true where id = new.sale_id and not is_test;
  end if;
  return new;
end $$;
drop trigger if exists quotes_venda_herda_teste on public.quotes;
create trigger quotes_venda_herda_teste after update of sale_id on public.quotes for each row execute function public.quote_sale_inherit_is_test();

-- Marca (ou desmarca) um registro e tudo que nasceu dele. Só administrador.
create or replace function public.set_test_flag(p_entity text, p_id uuid, p_value boolean default true) returns integer
language plpgsql security definer set search_path = public as $$
declare cid uuid := public.current_company_id(); n integer := 0; c integer;
        cl uuid[]; qs uuid[]; vs uuid[]; os uuid[];
begin
  if not public.has_role(array['administrador']::public.app_role[]) then raise exception 'Somente administrador marca registros como teste'; end if;
  if p_entity = 'client' then
    select array[id] into cl from public.clients where id = p_id and company_id = cid;
    select coalesce(array_agg(id),'{}') into qs from public.quotes where client_id = p_id and company_id = cid;
    select coalesce(array_agg(id),'{}') into vs from public.sales  where client_id = p_id and company_id = cid;
  elsif p_entity = 'quote' then
    cl := '{}';
    select array[id] into qs from public.quotes where id = p_id and company_id = cid;
    select coalesce(array_agg(sale_id),'{}') into vs from public.quotes where id = p_id and sale_id is not null;
  else raise exception 'Tipo de registro inválido: use client ou quote'; end if;
  if coalesce(cardinality(cl),0) + coalesce(cardinality(qs),0) = 0 then raise exception 'Registro não encontrado'; end if;
  select coalesce(array_agg(id),'{}') into os from public.orders where sale_id = any(vs) and company_id = cid;
  update public.clients set is_test = p_value where id = any(coalesce(cl,'{}')) and is_test <> p_value; get diagnostics c = row_count; n := n + c;
  update public.quotes set is_test = p_value where id = any(qs) and is_test <> p_value; get diagnostics c = row_count; n := n + c;
  update public.sales set is_test = p_value where id = any(vs) and is_test <> p_value; get diagnostics c = row_count; n := n + c;
  update public.orders set is_test = p_value where id = any(os) and is_test <> p_value; get diagnostics c = row_count; n := n + c;
  update public.production_orders set is_test = p_value where order_id = any(os) and is_test <> p_value; get diagnostics c = row_count; n := n + c;
  update public.financial_entries set is_test = p_value where sale_id = any(vs) and is_test <> p_value; get diagnostics c = row_count; n := n + c;
  insert into public.audit_logs(company_id, profile_id, table_name, record_id, action, new_data)
    values (cid, auth.uid(), case p_entity when 'client' then 'clients' else 'quotes' end, p_id, 'MARCA_TESTE',
            jsonb_build_object('is_test', p_value, 'registros_alterados', n));
  return n;
end $$;
revoke all on function public.set_test_flag(text, uuid, boolean) from public, anon;
grant execute on function public.set_test_flag(text, uuid, boolean) to authenticated, service_role;

-- Liga/desliga o filtro "mostrar testes" do administrador logado.
create or replace function public.set_show_tests(p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role(array['administrador']::public.app_role[]) then raise exception 'Somente administrador vê dados de teste'; end if;
  update public.profiles set show_test_data = p_value where id = auth.uid();
end $$;
revoke all on function public.set_show_tests(boolean) from public, anon;
grant execute on function public.set_show_tests(boolean) to authenticated, service_role;

-- Marcação retroativa: teste real de 08/12/2026 e os cadastros de teste já conhecidos.
do $$
declare cl uuid[]; qs uuid[]; vs uuid[]; os uuid[];
begin
  select coalesce(array_agg(id),'{}') into cl from public.clients
   where id in ('81f3e8d2-9370-4bf4-bf7f-fabb89c1ae18','26336727-b474-412a-a174-89fe11b16488')
      or name ilike 'cliente teste%' or lower(trim(name)) = 'teste';
  select coalesce(array_agg(id),'{}') into qs from public.quotes where client_id = any(cl) or quote_number = 'ORC-2026-00280';
  select coalesce(array_agg(id),'{}') into vs from public.sales  where client_id = any(cl) or id in (select sale_id from public.quotes where id = any(qs) and sale_id is not null);
  select coalesce(array_agg(id),'{}') into os from public.orders where sale_id = any(vs) or client_id = any(cl) or order_number = 'PED-2026-00062';
  update public.clients set is_test = true where id = any(cl);
  update public.quotes set is_test = true where id = any(qs);
  update public.sales set is_test = true where id = any(vs);
  update public.orders set is_test = true where id = any(os);
  update public.production_orders set is_test = true where order_id = any(os) or production_number = 'OP-2026-00059';
  update public.financial_entries set is_test = true where sale_id = any(vs) or client_id = any(cl);
end $$;

commit;
