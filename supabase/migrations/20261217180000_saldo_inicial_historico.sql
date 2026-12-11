begin;
-- CRM-017: alterar o saldo inicial (ou a data) de uma conta fica no histórico, com quem alterou, o valor antes e depois.
create or replace function crm_private.log_opening_balance_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.opening_balance is distinct from old.opening_balance or new.opening_date is distinct from old.opening_date then
    insert into public.audit_logs(company_id, profile_id, table_name, record_id, action, summary, old_data, new_data)
    values (new.company_id, auth.uid(), 'receiving_accounts', new.id, 'UPDATE',
            'Saldo inicial de ' || new.name || ': ' || to_char(old.opening_balance, 'FM999G999G990D00') || ' → ' || to_char(new.opening_balance, 'FM999G999G990D00'),
            jsonb_build_object('opening_balance', old.opening_balance, 'opening_date', old.opening_date),
            jsonb_build_object('opening_balance', new.opening_balance, 'opening_date', new.opening_date));
  end if;
  return new;
end $$;
revoke all on function crm_private.log_opening_balance_change() from public, anon, authenticated;
drop trigger if exists receiving_accounts_opening_log on public.receiving_accounts;
create trigger receiving_accounts_opening_log after update of opening_balance, opening_date on public.receiving_accounts
  for each row execute function crm_private.log_opening_balance_change();
commit;
