#!/usr/bin/env bash
# Logs de tudo num lugar só (CRM + Evolution + Supabase), em ordem de horário.
#   scripts/logs.sh                 -> acompanha todos
#   scripts/logs.sh app             -> só o CRM
#   scripts/logs.sh --salvar        -> grava as últimas 24h em logs/<data>.log
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
if [ "${1:-}" = "--salvar" ]; then
  mkdir -p "$BASE/logs"; ARQ="$BASE/logs/$(date +%Y%m%d-%H%M%S).log"
  dc logs --no-color --timestamps --since 24h > "$ARQ" 2>&1; chmod 600 "$ARQ"; echo "$ARQ"; exit 0
fi
dc logs -f --timestamps --tail 100 "$@"
