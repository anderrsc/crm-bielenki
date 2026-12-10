#!/usr/bin/env bash
# Cria os usuários de teste no Auth (API de administração) e roda o seed-test.sql.
# Pode rodar várias vezes. Senha de todos: SEED_PASSWORD do .env.test.
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
criar() { # e-mail, nome
  local http
  http=$(curl -sS -o /tmp/crm-staging-user.json -w '%{http_code}' -X POST "$SUPABASE_URL/auth/v1/admin/users" \
    -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
    --data "$(jq -n --arg e "$1" --arg p "$SEED_PASSWORD" --arg n "$2" '{email:$e,password:$p,email_confirm:true,user_metadata:{full_name:$n}}')")
  case "$http" in
    200|201) echo "criado  $1";;
    422|409) echo "já existe  $1";;
    *) echo "Falha ao criar $1 (HTTP $http):"; cat /tmp/crm-staging-user.json; echo; exit 1;;
  esac
}
echo "==> usuários de teste"
for d in calhas esquadrias controle; do criar "admin@$d.example.com" "Admin $d"; criar "atendente@$d.example.com" "Atendente $d"; done
for d in calhas esquadrias; do criar "gestor@$d.example.com" "Gestor $d"; done
criar "vendedor@calhas.example.com" "Vendedor calhas"; criar "financeiro@calhas.example.com" "Financeiro calhas"
rm -f /tmp/crm-staging-user.json
echo "==> dados de teste"
db_psql -v instancia="$EVOLUTION_INSTANCE" < "$BASE/scripts/seed-test.sql"
db_psql -q -c "notify pgrst, 'reload schema'"
echo "Login: admin@calhas.example.com (ou gestor@/atendente@..., esquadrias., controle.) — senha em SEED_PASSWORD no .env.test"
