-- CRM-007: a forma de pagamento é uma escolha só, guardada em quotes.payment_method (a mesma coluna que a aprovação
-- exige desde o CRM-006). A lista antiga quotes.payment_methods (várias marcadas) deixa de aparecer na proposta.

-- 1. Orçamento novo já sai com a forma de pagamento padrão da empresa, se a empresa escolheu uma só em Textos padrão.
create or replace function crm_private.quote_payment_default() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v text;
begin
  if new.payment_method is null then
    v := btrim(coalesce(crm_private.system_text(new.company_id, 'formas_pagamento'), ''));
    if v in ('pix', 'cartao', 'cheque', 'dinheiro', 'transferencia') then new.payment_method := v; end if;
  end if;
  return new;
end $$;
revoke all on function crm_private.quote_payment_default() from public, anon, authenticated;
drop trigger if exists quotes_payment_default on public.quotes;
create trigger quotes_payment_default before insert on public.quotes
  for each row execute function crm_private.quote_payment_default();

-- 2. Orçamento ainda aberto em que só uma forma estava marcada na lista antiga: essa passa a ser a escolhida.
update public.quotes q set payment_method = q.payment_methods->>0
 where q.payment_method is null
   and q.status not in ('aprovado', 'cancelado', 'perdido', 'recusado')
   and jsonb_typeof(q.payment_methods) = 'array' and jsonb_array_length(q.payment_methods) = 1
   and q.payment_methods->>0 in ('pix', 'cartao', 'cheque', 'dinheiro', 'transferencia');

-- 3. Preço unitário visível por padrão em todo orçamento novo (esquadrias, WhatsApp, triagem). Ocultar continua sendo
-- uma escolha do orçamento; os que já existem ficam como estão.
alter table public.quotes alter column hide_unit_prices set default false;
