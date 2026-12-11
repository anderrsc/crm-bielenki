begin;
-- QA-014: conta financeira separada de pessoa e fornecedor. As contas que já existem ficam "a classificar":
-- quem usa o sistema decide o tipo de cada uma (nada é reclassificado sozinho nem apagado).
alter table public.receiving_accounts
  add column if not exists kind text not null default 'a_classificar'
  check (kind in ('banco', 'pix', 'caixa', 'pessoa', 'fornecedor', 'a_classificar'));
commit;
