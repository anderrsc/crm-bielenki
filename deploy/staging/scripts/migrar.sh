#!/usr/bin/env bash
# Aplica as migrations do repositório (app/supabase/migrations) no Supabase de teste.
# Mesmo controle da produção (crm_admin.migrations): rodar de novo só aplica o que falta.
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
MIG_DIR=${MIG_DIR:-$BASE/app/supabase/migrations}
[ -d "$MIG_DIR" ] || { echo "Não achei $MIG_DIR (clone o repositório em $BASE/app)." >&2; exit 1; }

echo "==> esperando banco, Auth e Storage terminarem a própria instalação"
for i in $(seq 1 90); do
  pronto=$(db_psql -Atq -c "select (to_regclass('auth.users') is not null and to_regclass('auth.identities') is not null and exists(select 1 from information_schema.columns where table_schema='storage' and table_name='buckets' and column_name='allowed_mime_types'))::int" 2>/dev/null || echo 0)
  [ "$pronto" = "1" ] && break; sleep 2
done
[ "${pronto:-0}" = "1" ] || { echo "Auth/Storage não ficaram prontos em 3 min. Veja: scripts/logs.sh supabase-auth supabase-storage" >&2; exit 1; }

db_psql -q <<'SQL'
create schema if not exists crm_admin;
revoke all on schema crm_admin from public, anon, authenticated;
create table if not exists crm_admin.migrations (nome text primary key, aplicada_em timestamptz not null default now());
SQL

# O agendador do banco chama o CRM pelo endereço de crm_operations_config.site_url. Sem valor,
# ele usa o endereço antigo da Vercel, e as migrations trocam linhas existentes para o da PRODUÇÃO.
# Aqui a linha é criada/corrigida para o staging logo depois de cada arquivo.
aponta_agendador() {
  db_psql -q -v url="$APP_URL" -v segredo="$CRON_SECRET" -v vpub="$VAPID_PUBLIC" -v vpriv="$VAPID_PRIVATE" <<'SQL'
select set_config('stg.url', :'url', false), set_config('stg.segredo', :'segredo', false), set_config('stg.vpub', :'vpub', false), set_config('stg.vpriv', :'vpriv', false) \gset
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='crm_operations_config' and column_name='site_url') then
    execute 'insert into public.crm_operations_config(id, cron_secret, vapid_public, vapid_private, site_url) values (true, current_setting(''stg.segredo''), current_setting(''stg.vpub''), current_setting(''stg.vpriv''), current_setting(''stg.url''))
             on conflict (id) do update set site_url = excluded.site_url, cron_secret = excluded.cron_secret
             where public.crm_operations_config.site_url is distinct from excluded.site_url or public.crm_operations_config.cron_secret is distinct from excluded.cron_secret';
  end if;
end $$;
SQL
}

aplicadas=0
for f in $(ls "$MIG_DIR"/*.sql | sort); do
  nome=$(basename "$f")
  [ "$(db_psql -Atq -v nome="$nome" <<<"select 1 from crm_admin.migrations where nome = :'nome'")" = "1" ] && continue
  if ! db_psql -q < "$f" > /tmp/crm-staging-migration.log 2>&1; then echo "FALHOU: $nome"; tail -20 /tmp/crm-staging-migration.log; exit 1; fi
  db_psql -q -v nome="$nome" <<<"insert into crm_admin.migrations(nome) values (:'nome') on conflict (nome) do update set aplicada_em = now()"
  aponta_agendador
  aplicadas=$((aplicadas + 1)); echo "ok  $nome"
done
aponta_agendador
# O PostgREST só enxerga tabelas/funções novas depois de recarregar o esquema.
db_psql -q -c "notify pgrst, 'reload schema'"
echo "==> $aplicadas migration(s) aplicada(s); total registrado: $(db_psql -Atq -c 'select count(*) from crm_admin.migrations')"
