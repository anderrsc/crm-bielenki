#!/usr/bin/env bash
# Lista "tabela|linhas" de todas as tabelas do schema public, em ordem. Uso: contagem.sh <DATABASE_URL>
set -euo pipefail
psql "${1:?informe a URL do banco}" -X -At -v ON_ERROR_STOP=1 <<'SQL'
select c.relname || '|' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
order by c.relname;
SQL
