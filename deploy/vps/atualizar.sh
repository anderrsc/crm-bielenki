#!/usr/bin/env bash
# Publica a versão nova do CRM quando a main do GitHub muda (rodado a cada 2 min pelo systemd).
# Constrói a imagem nova com o site no ar; a troca leva poucos segundos.
set -euo pipefail
cd /opt/crm-bielenki
exec 9>/tmp/crm-atualizar.lock; flock -n 9 || exit 0
export GIT_SSH_COMMAND="ssh -i /root/.ssh/crm_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
git -C app fetch -q origin main
# Compara com a última versão PUBLICADA (não com o código baixado): se um build falhar, tenta de novo na próxima rodada.
PUBLICADO=$(cat .publicado 2>/dev/null || true); REMOTE=$(git -C app rev-parse origin/main)
if [ "$PUBLICADO" = "$REMOTE" ] && [ "${1:-}" != "--forcar" ]; then exit 0; fi
git -C app reset -q --hard origin/main
export DEPLOY_ID=$(git -C app rev-parse --short=12 HEAD)
echo "$(date -Is) publicando $DEPLOY_ID"
docker compose build -q crm
docker compose up -d crm
git -C app rev-parse HEAD > .publicado
docker image prune -f >/dev/null 2>&1 || true
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
echo "$(date -Is) publicado $DEPLOY_ID"
