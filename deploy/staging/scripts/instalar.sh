#!/usr/bin/env bash
# Prepara /opt/crm-staging a partir do clone em /opt/crm-staging/app (uma vez; pode repetir após atualizar o repo).
#   mkdir -p /opt/crm-staging && git clone <repo> /opt/crm-staging/app && bash /opt/crm-staging/app/deploy/staging/scripts/instalar.sh
set -euo pipefail
BASE=${CRM_STAGING_DIR:-/opt/crm-staging}
SRC="$BASE/app/deploy/staging"
[ -d "$SRC" ] || { echo "Não achei $SRC. Clone o repositório em $BASE/app." >&2; exit 1; }
echo "== sistema"; grep PRETTY_NAME /etc/os-release | cut -d= -f2; echo "CPUs: $(nproc)  RAM livre: $(free -m | awk '/^Mem/{print $7}') MB  disco livre: $(df -h / | awk 'NR==2{print $4}')"
command -v docker >/dev/null || { echo "Docker não instalado. Instale com: curl -fsSL https://get.docker.com | sh" >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Falta o plugin Docker Compose v2 (apt-get install docker-compose-plugin)." >&2; exit 1; }
echo "Docker: $(docker --version | cut -d, -f1)  Compose: $(docker compose version --short)"
faltam=""; for p in jq qrencode curl openssl; do command -v "$p" >/dev/null || faltam="$faltam $p"; done
[ -z "$faltam" ] || { export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq $faltam >/dev/null; }
[ "$(free -m | awk '/^Mem/{print $7}')" -ge 3500 ] || echo "AVISO: menos de 3,5 GB de RAM livre. O ambiente completo usa cerca de 3 GB; na mesma máquina da produção isso pode derrubar o CRM real."
if ss -ltn 2>/dev/null | grep -qE ':(80|443)\s'; then
  echo "AVISO: as portas 80/443 já estão em uso ($(docker ps --filter publish=443 --format '{{.Names}}' | tr '\n' ' ')). Gere o .env.test com --sem-traefik e use o trecho de Caddy de docs/AMBIENTE-DE-TESTES.md."
fi
mkdir -p "$BASE"/{supabase/db,scripts,tests/fixtures/whatsapp,evolution/instances,backups,logs,docs}
cp "$SRC/docker-compose.test.yml" "$SRC/.env.test.example" "$SRC/README.md" "$BASE/"
cp "$SRC/supabase/kong.yml" "$BASE/supabase/"; cp "$SRC"/supabase/db/*.sql "$BASE/supabase/db/"
cp "$SRC"/scripts/* "$BASE/scripts/"; chmod +x "$BASE"/scripts/*.sh
cp "$SRC"/tests/fixtures/whatsapp/*.json "$BASE/tests/fixtures/whatsapp/"
cp "$BASE/app/docs/AMBIENTE-DE-TESTES.md" "$BASE/docs/" 2>/dev/null || true
chmod 700 "$BASE/backups" "$BASE/logs"
echo "Arquivos em $BASE. Próximo: $BASE/scripts/gerar-env.sh --dominio <dominio> --email <email> --numero <55DDDNUMERO>"
