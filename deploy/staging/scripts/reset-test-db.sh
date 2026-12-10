#!/usr/bin/env bash
# Zera o banco e os arquivos do Supabase de teste e recria tudo (migrations + seed).
# O pareamento do WhatsApp (Evolution) não é tocado. Uso: scripts/reset-test-db.sh --sim
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
[ "${1:-}" = "--sim" ] || { echo "Isto APAGA todos os dados do ambiente de testes. Confirme com: $0 --sim" >&2; exit 1; }
SVCS="app supabase-kong supabase-storage supabase-realtime supabase-rest supabase-auth supabase-db"
dc stop $SVCS
dc rm -f $SVCS
# Só os volumes deste projeto (prefixo crm-staging_), nunca os da produção.
for v in crm-staging_supabase_db_data crm-staging_supabase_storage_data; do docker volume rm -f "$v" >/dev/null && echo "volume apagado: $v"; done
dc up -d
"$BASE/scripts/migrar.sh"
"$BASE/scripts/seed.sh"
echo "Banco de teste recriado."
