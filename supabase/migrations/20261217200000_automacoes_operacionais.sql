-- CRM-027: automações operacionais que geram tarefa visível e podem ser desligadas por regra.
--   quote_no_reply      orçamento enviado sem resposta há N dias  -> tarefa para o vendedor
--   stock_below_min     material abaixo do mínimo (já descontado o que está a chegar) -> tarefa de compra
--   installation_survey instalação concluída há N dias           -> tarefa de pedir avaliação ao cliente
-- Cada item gera no máximo uma tarefa (mesmo depois de concluída), nunca para dados de teste.
begin;

create table if not exists public.operational_automations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('quote_no_reply', 'stock_below_min', 'installation_survey')),
  enabled boolean not null default true,
  days integer not null default 5 check (days between 0 and 60),
  last_run_at timestamptz,
  last_created integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (company_id, kind)
);
alter table public.operational_automations enable row level security;
drop policy if exists operational_automations_select on public.operational_automations;
create policy operational_automations_select on public.operational_automations for select to authenticated
  using (company_id = (select public.current_company_id()));
drop policy if exists operational_automations_update on public.operational_automations;
create policy operational_automations_update on public.operational_automations for update to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador', 'gerente']::public.app_role[])))
  with check (company_id = (select public.current_company_id()) and (select public.has_role(array['administrador', 'gerente']::public.app_role[])));
revoke all on public.operational_automations from public, anon;
grant select, update on public.operational_automations to authenticated;
grant all on public.operational_automations to service_role;

-- Cada empresa começa com as três regras ligadas, com prazos padrão.
create or replace function crm_private.seed_operational_automations() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  insert into public.operational_automations(company_id, kind, days) values
    (new.id, 'quote_no_reply', 5), (new.id, 'stock_below_min', 0), (new.id, 'installation_survey', 1)
  on conflict do nothing;
  return new;
end $$;
revoke all on function crm_private.seed_operational_automations() from public, anon, authenticated;
drop trigger if exists companies_seed_operational_automations on public.companies;
create trigger companies_seed_operational_automations after insert on public.companies
  for each row execute function crm_private.seed_operational_automations();
insert into public.operational_automations(company_id, kind, days)
select c.id, k.kind, k.days from public.companies c
cross join (values ('quote_no_reply', 5), ('stock_below_min', 0), ('installation_survey', 1)) as k(kind, days)
on conflict do nothing;

-- Quem recebe a tarefa quando o item não tem responsável: o gerente (ou administrador) mais antigo da empresa.
create or replace function crm_private.automation_assignee(p_company uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select p.id from public.profiles p join public.user_roles ur on ur.profile_id = p.id
   where p.company_id = p_company and p.status = 'ativo' and ur.role in ('gerente', 'administrador')
   order by (ur.role = 'gerente') desc, p.created_at limit 1
$$;
revoke all on function crm_private.automation_assignee(uuid) from public, anon, authenticated;

create or replace function public.run_operational_automations() returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare r record; n integer; out jsonb := '{}'::jsonb; fb uuid;
begin
  for r in select * from public.operational_automations where enabled loop
    n := 0; fb := crm_private.automation_assignee(r.company_id);
    if r.kind = 'quote_no_reply' then
      with novas as (
        insert into public.tasks(company_id, title, description, assigned_to, due_at, priority, related_type, related_id)
        select q.company_id,
               'Retomar orçamento ' || q.quote_number || ' (sem resposta há ' || r.days || ' dias)',
               'Orçamento enviado em ' || to_char(q.sent_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || ' sem aprovação nem recusa. Fale com ' || c.name || '.',
               coalesce(q.seller_id, fb), now(), 'normal', 'auto:quote_no_reply', q.id
          from public.quotes q join public.clients c on c.id = q.client_id
         where q.company_id = r.company_id and q.status = 'enviado' and not q.is_test and not c.is_test
           and q.sent_at <= now() - make_interval(days => r.days) and q.sent_at > now() - interval '60 days'
           and not exists (select 1 from public.tasks t where t.related_type = 'auto:quote_no_reply' and t.related_id = q.id)
        returning 1) select count(*) into n from novas;
    elsif r.kind = 'stock_below_min' then
      with fis as (
        select s.material_id, sum(case when s.movement_type in ('entrada', 'devolucao') then s.quantity when s.movement_type = 'ajuste' then s.quantity else -abs(s.quantity) end) q
          from public.stock_movements s where s.company_id = r.company_id group by s.material_id
      ), res as (
        select x.material_id, sum(x.kg) q from public.stock_reservations x where x.company_id = r.company_id and x.status = 'ativa' and x.material_id is not null group by x.material_id
      ), cheg as (
        select i.material_id, sum(i.pending_quantity) q from public.purchase_order_items i join public.purchase_orders p on p.id = i.purchase_order_id
         where p.company_id = r.company_id and p.status <> 'cancelado' and i.status <> 'cancelado' and i.material_id is not null group by i.material_id
      ), falta as (
        select m.id, m.name, m.unit, m.minimum_stock, coalesce(fis.q, 0) - coalesce(res.q, 0) as disponivel,
               greatest(m.minimum_stock - (coalesce(fis.q, 0) - coalesce(res.q, 0)) - coalesce(cheg.q, 0), 0) as comprar
          from public.materials m left join fis on fis.material_id = m.id left join res on res.material_id = m.id left join cheg on cheg.material_id = m.id
         where m.company_id = r.company_id and m.controla_estoque
      ), novas as (
        insert into public.tasks(company_id, title, description, assigned_to, due_at, priority, related_type, related_id)
        select r.company_id, 'Comprar ' || f.name || ' (abaixo do mínimo)',
               'Disponível ' || round(f.disponivel, 3) || ' ' || f.unit || ', mínimo ' || f.minimum_stock || ' ' || f.unit || '. Sugestão de compra: ' || round(f.comprar, 3) || ' ' || f.unit || '.',
               fb, now(), 'normal', 'auto:stock_below_min', f.id
          from falta f
         where f.comprar > 0
           and not exists (select 1 from public.tasks t where t.related_type = 'auto:stock_below_min' and t.related_id = f.id and t.status in ('pendente', 'em_andamento'))
        returning 1) select count(*) into n from novas;
    elsif r.kind = 'installation_survey' then
      with novas as (
        insert into public.tasks(company_id, title, description, assigned_to, due_at, priority, related_type, related_id)
        select i.company_id, 'Pedir avaliação ao cliente: pedido ' || o.order_number,
               'Instalação concluída em ' || to_char(i.completed_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || '. Pergunte ao cliente como foi e registre a resposta.',
               coalesce(s.seller_id, fb), now(), 'normal', 'auto:installation_survey', i.id
          from public.installations i join public.orders o on o.id = i.order_id left join public.sales s on s.id = o.sale_id
         where i.company_id = r.company_id and i.status = 'concluida' and i.completed_at is not null and not o.is_test
           and i.completed_at <= now() - make_interval(days => r.days) and i.completed_at > now() - interval '30 days'
           and not exists (select 1 from public.tasks t where t.related_type = 'auto:installation_survey' and t.related_id = i.id)
        returning 1) select count(*) into n from novas;
    end if;
    update public.operational_automations set last_run_at = now(), last_created = n where id = r.id;
    out := out || jsonb_build_object(r.kind, n);
  end loop;
  return out;
end $$;
revoke all on function public.run_operational_automations() from public, anon, authenticated;
grant execute on function public.run_operational_automations() to service_role;

commit;
