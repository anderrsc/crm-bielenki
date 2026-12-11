begin;
-- CRM-020: prazos do checklist em dias úteis, com feriados nacionais, de Santa Catarina e de Jaraguá do Sul.
-- Os prazos que o sistema gera como "hoje + N" passam a contar N dias úteis. A tabela de feriados é editável pela empresa.
create table if not exists public.business_holidays (
  day date primary key,
  name text not null
);
alter table public.business_holidays enable row level security;
revoke all on public.business_holidays from public, anon, authenticated;

insert into public.business_holidays(day, name) values
  ('2026-01-01','Confraternização Universal'),('2026-02-16','Carnaval'),('2026-02-17','Carnaval'),('2026-04-03','Sexta-feira Santa'),
  ('2026-04-21','Tiradentes'),('2026-05-01','Dia do Trabalho'),('2026-06-04','Corpus Christi'),('2026-07-25','Aniversário de Jaraguá do Sul'),
  ('2026-08-11','Dia de Santa Catarina'),('2026-09-07','Independência'),('2026-10-12','Nossa Senhora Aparecida'),('2026-11-02','Finados'),
  ('2026-11-15','Proclamação da República'),('2026-11-20','Consciência Negra'),('2026-12-25','Natal'),
  ('2027-01-01','Confraternização Universal'),('2027-02-08','Carnaval'),('2027-02-09','Carnaval'),('2027-03-26','Sexta-feira Santa'),
  ('2027-04-21','Tiradentes'),('2027-05-01','Dia do Trabalho'),('2027-05-27','Corpus Christi'),('2027-07-25','Aniversário de Jaraguá do Sul'),
  ('2027-08-11','Dia de Santa Catarina'),('2027-09-07','Independência'),('2027-10-12','Nossa Senhora Aparecida'),('2027-11-02','Finados'),
  ('2027-11-15','Proclamação da República'),('2027-11-20','Consciência Negra'),('2027-12-25','Natal')
on conflict (day) do nothing;

create or replace function public.add_business_days(p_from date, p_days integer) returns date
language plpgsql stable security definer set search_path = public as $$
declare d date := p_from; left_days integer := greatest(coalesce(p_days, 0), 0);
begin
  while left_days > 0 loop
    d := d + 1;
    if extract(isodow from d) < 6 and not exists (select 1 from public.business_holidays h where h.day = d) then left_days := left_days - 1; end if;
  end loop;
  return d;
end $$;
revoke all on function public.add_business_days(date, integer) from public, anon;
grant execute on function public.add_business_days(date, integer) to authenticated, service_role;

-- Item novo com prazo de 1 a 30 dias à frente (como o sistema gera): passa a contar dias úteis a partir de hoje.
create or replace function crm_private.checklist_due_business_days()
returns trigger language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if new.due_date is not null then
    n := new.due_date - current_date;
    if n between 1 and 30 then new.due_date := public.add_business_days(current_date, n); end if;
  end if;
  return new;
end $$;
revoke all on function crm_private.checklist_due_business_days() from public, anon, authenticated;
drop trigger if exists order_checklist_items_business_days on public.order_checklist_items;
create trigger order_checklist_items_business_days before insert on public.order_checklist_items
  for each row execute function crm_private.checklist_due_business_days();
commit;
