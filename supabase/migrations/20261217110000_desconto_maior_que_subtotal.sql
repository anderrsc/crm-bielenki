begin;
-- QA-002: desconto maior que o subtotal virava total zero em silêncio (o total é "no mínimo zero").
-- Só confere quando desconto ou subtotal são gravados, para não travar orçamento antigo que só muda de status.
create or replace function crm_private.quote_discount_within_subtotal() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if coalesce(new.discount, 0) > coalesce(new.subtotal, 0) then
    raise exception 'O desconto (R$ %) não pode ser maior que o subtotal (R$ %).',
      to_char(coalesce(new.discount, 0), 'FM999G999G990D00'), to_char(coalesce(new.subtotal, 0), 'FM999G999G990D00');
  end if;
  return new;
end $$;
revoke all on function crm_private.quote_discount_within_subtotal() from public, anon, authenticated;
drop trigger if exists quotes_discount_within_subtotal on public.quotes;
create trigger quotes_discount_within_subtotal before insert or update of discount, subtotal on public.quotes
  for each row execute function crm_private.quote_discount_within_subtotal();

commit;
