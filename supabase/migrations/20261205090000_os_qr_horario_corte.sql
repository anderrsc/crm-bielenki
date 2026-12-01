-- Horário do corte: o botão "liberar corte" manda só a data, e o sistema gravava meia-noite como
-- horário da autorização na OS da fábrica. Passa a valer o momento real em que foi autorizado.
begin;
set local client_min_messages = warning;

create or replace function crm_private.factory_cut_record() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := (select full_name from public.profiles where id = auth.uid());
begin
  if new.op_stage = 'liberado_corte' and old.op_stage is distinct from new.op_stage then
    insert into public.factory_progress(order_id, phase, company_id, cut_at, cut_by)
    values (new.id, 1, new.company_id, now(), who)
    on conflict (order_id, phase) do update set cut_at = coalesce(factory_progress.cut_at, excluded.cut_at), cut_by = coalesce(factory_progress.cut_by, excluded.cut_by);
    perform crm_private.factory_log(new.id, new.company_id, 1::smallint, 'corte_autorizado', who);
  end if;
  return null;
end $$;
revoke all on function crm_private.factory_cut_record() from public, anon, authenticated;

-- Autorizações já gravadas com horário de meia-noite voltam para o horário do registro no histórico.
update public.factory_progress p set cut_at = e.created_at
from (select order_id, phase, min(created_at) as created_at from public.factory_events where step = 'corte_autorizado' group by order_id, phase) e
where e.order_id = p.order_id and e.phase = p.phase and p.cut_at is not null
  and (p.cut_at at time zone 'America/Sao_Paulo')::time = time '00:00' and e.created_at <> p.cut_at;

commit;