#!/usr/bin/env bash
# Cria o .env.test a partir do .env.test.example, com segredos novos.
# Uso: scripts/gerar-env.sh --dominio bielenki.com.br --email voce@x.com --numero 5511999999999 [--ip 1.2.3.4] [--sem-traefik] [--forcar]
set -euo pipefail
BASE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd); cd "$BASE"
DOMINIO=""; EMAIL=""; NUMERO=""; IP=""; PROFILES="traefik"; FORCAR=""
while [ $# -gt 0 ]; do case "$1" in
  --dominio) DOMINIO=$2; shift 2;; --email) EMAIL=$2; shift 2;; --numero) NUMERO=$2; shift 2;;
  --ip) IP=$2; shift 2;; --sem-traefik) PROFILES=""; shift;; --forcar) FORCAR=1; shift;;
  *) echo "Opção desconhecida: $1" >&2; exit 1;; esac; done
[ -n "$DOMINIO" ] && [ -n "$EMAIL" ] && [ -n "$NUMERO" ] || { echo "Informe --dominio, --email e --numero." >&2; exit 1; }
NUMERO=$(printf '%s' "$NUMERO" | tr -cd '0-9')
[[ "$NUMERO" =~ ^55[1-9][0-9]{9,10}$ ]] || { echo "Número inválido: use DDI+DDD+número (ex.: 5511999999999)." >&2; exit 1; }
[[ "$DOMINIO" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "Domínio inválido." >&2; exit 1; }
[ -z "$IP" ] && IP=$(curl -fsS --max-time 8 https://api.ipify.org || true)
if [ -f .env.test ] && [ -z "$FORCAR" ]; then echo ".env.test já existe (use --forcar para recriar; os bancos atuais deixam de abrir com as senhas novas)." >&2; exit 1; fi

hex() { openssl rand -hex "$1"; }
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
JWT_SECRET=$(hex 32)
jwt() { # papel -> JWT HS256 válido por 5 anos
  local header payload iat exp
  iat=$(date +%s); exp=$((iat + 157680000))
  header=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
  payload=$(printf '{"role":"%s","iss":"supabase-staging","iat":%s,"exp":%s}' "$1" "$iat" "$exp" | b64url)
  printf '%s.%s.%s' "$header" "$payload" "$(printf '%s.%s' "$header" "$payload" | openssl dgst -sha256 -hmac "$JWT_SECRET" -binary | b64url)"
}
set_var() { # troca a linha VAR=... do arquivo
  local tmp; tmp=$(mktemp)
  awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k {print k "=" v; next} {print}' .env.test.novo > "$tmp" && mv "$tmp" .env.test.novo
}
umask 077
cp .env.test.example .env.test.novo
set_var DOMAIN "$DOMINIO"; set_var VPS_IP "$IP"; set_var ACME_EMAIL "$EMAIL"; set_var COMPOSE_PROFILES "$PROFILES"
set_var POSTGRES_PASSWORD "$(hex 24)"; set_var JWT_SECRET "$JWT_SECRET"
set_var ANON_KEY "$(jwt anon)"; set_var SERVICE_ROLE_KEY "$(jwt service_role)"
set_var SECRET_KEY_BASE "$(hex 32)"; set_var ENCRYPTION_KEY "$(hex 32)"; set_var CRON_SECRET "$(hex 24)"
set_var SEED_PASSWORD "Teste-$(hex 6)"
# Par de chaves das notificações (web push), exigido pela tabela do agendador.
VAPID_PEM=$(openssl ecparam -name prime256v1 -genkey -noout)
set_var VAPID_PRIVATE "$(printf '%s\n' "$VAPID_PEM" | openssl ec -outform DER 2>/dev/null | tail -c +8 | head -c 32 | b64url)"
set_var VAPID_PUBLIC "$(printf '%s\n' "$VAPID_PEM" | openssl ec -pubout -outform DER 2>/dev/null | tail -c 65 | b64url)"
set_var EVOLUTION_API_KEY "$(hex 24)"; set_var EVOLUTION_DB_PASSWORD "$(hex 16)"; set_var EVOLUTION_WEBHOOK_SECRET "$(hex 24)"
set_var WA_WHITELIST "$NUMERO"; set_var WA_REDIRECT_TO "$NUMERO"
if grep -q '=GERAR$' .env.test.novo; then echo "Sobrou variável sem valor:" >&2; grep '=GERAR$' .env.test.novo >&2; exit 1; fi
mv .env.test.novo .env.test; chmod 600 .env.test
echo ".env.test criado (só o root lê)."
echo
echo "Registros DNS (tipo A) a criar antes de subir:"
for h in staging supabase-staging evolution-staging; do printf '  %-28s A  %s\n' "$h.$DOMINIO" "${IP:-<IP_DO_VPS>}"; done
