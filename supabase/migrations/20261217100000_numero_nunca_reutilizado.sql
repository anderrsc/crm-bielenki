begin;
-- QA-001/QA-009: o código de um documento (ORC, VEN, PED, OP...) não volta a ser usado. Antes, o próximo número era
-- "maior existente + 1", então reverter uma aprovação (que apaga o pedido) devolvia o mesmo código na reaprovação.
-- Agora o maior número já entregue fica guardado e o próximo é sempre maior que ele e que qualquer um existente.
create table if not exists crm_private.document_counters (
  doc_company uuid not null,
  doc_table text not null,
  doc_prefix text not null,
  last_value bigint not null default 0,
  primary key (doc_company, doc_table, doc_prefix)
);
revoke all on crm_private.document_counters from public, anon, authenticated;

create or replace function public.next_number(prefix text, relation regclass, company uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  n bigint;
  col text;
  tbl text := regexp_replace(relation::text, '^.*\.', '');
begin
  perform pg_advisory_xact_lock(hashtextextended(tbl || ':' || prefix, 0));

  select column_name into col
  from information_schema.columns
  where table_schema = 'public' and table_name = tbl and column_name like '%\_number' escape '\'
  limit 1;

  execute format(
    'select coalesce(max(substring(%I from ''(\d+)$'')::bigint), 0) + 1 from %s where company_id = $1 and %I like $2',
    col, relation, col
  ) into n using company, prefix || '-%';

  insert into crm_private.document_counters as c (doc_company, doc_table, doc_prefix, last_value)
    values (company, tbl, prefix, n)
  on conflict (doc_company, doc_table, doc_prefix) do update
    set last_value = greatest(c.last_value + 1, excluded.last_value)
  returning c.last_value into n;

  return prefix || '-' || to_char(current_date, 'YYYY') || '-' || lpad(n::text, 5, '0');
end;$$;

commit;
