#!/usr/bin/env bash
# Comum aos scripts do ambiente de testes: pasta base, .env.test e atalho do compose.
set -euo pipefail
BASE=${CRM_STAGING_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}
cd "$BASE"
ENV_FILE=${ENV_FILE:-$BASE/.env.test}
if [ ! -f "$ENV_FILE" ]; then echo "Falta $ENV_FILE. Rode scripts/gerar-env.sh primeiro." >&2; exit 1; fi
set -a; . "$ENV_FILE"; set +a
if [ "${WA_ENV:-}" = "" ] || [ "${WA_ENV,,}" = "production" ]; then
  echo "WA_ENV precisa ser 'test' neste ambiente (está '${WA_ENV:-}'). Abortado." >&2; exit 1
fi
dc() { docker compose --env-file "$ENV_FILE" -f "$BASE/docker-compose.test.yml" "$@"; }
# psql dentro do container do banco (papel postgres, igual às migrations da produção).
db_psql() { dc exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" supabase-db psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
APP_URL="https://staging.${DOMAIN}"
SUPABASE_URL="https://supabase-staging.${DOMAIN}"
EVOLUTION_URL="https://evolution-staging.${DOMAIN}"
