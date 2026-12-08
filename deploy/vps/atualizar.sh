#!/usr/bin/env bash
# Publica a versão nova do CRM (rodado a cada 2 min pelo systemd).
# Segue a branch "producao", que o GitHub só avança quando a main passa em todos os testes.
# Se a versão nova não ficar saudável em até 2 minutos, volta sozinho para a anterior.
set -euo pipefail
cd /opt/crm-bielenki
exec 9>/tmp/crm-atualizar.lock; flock -n 9 || exit 0
export GIT_SSH_COMMAND="ssh -i /root/.ssh/crm_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
BRANCH=${CRM_BRANCH:-producao}
# Refspec explícito: a cópia na VPS foi clonada só com a main e não guardaria origin/producao.
if ! git -C app fetch -q origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" 2>/dev/null; then
  echo "$(date -Is) branch $BRANCH ainda não existe; usando main"; BRANCH=main
  git -C app fetch -q origin "+refs/heads/main:refs/remotes/origin/main"
fi
REMOTE=$(git -C app rev-parse "origin/$BRANCH")
# Compara com a última versão PUBLICADA: build que falhou tenta de novo; versão que não subiu não é repetida.
PUBLICADO=$(cat .publicado 2>/dev/null || true); FALHOU=$(cat .falhou 2>/dev/null || true)
if [ "${1:-}" != "--forcar" ] && { [ "$PUBLICADO" = "$REMOTE" ] || [ "$FALHOU" = "$REMOTE" ]; }; then exit 0; fi
git -C app reset -q --hard "$REMOTE"
export DEPLOY_ID=$(git -C app rev-parse --short=12 HEAD)
echo "$(date -Is) publicando $DEPLOY_ID ($BRANCH)"
ANTERIOR=$(docker image inspect crm-bielenki:latest --format '{{.Id}}' 2>/dev/null || true)
docker compose build -q crm
docker compose up -d crm
# Espera o healthcheck do compose (abre /login) ficar saudável.
for _ in $(seq 1 24); do
  STATUS=$(docker inspect -f '{{.State.Health.Status}}' crm-bielenki 2>/dev/null || echo unknown)
  [ "$STATUS" = healthy ] && break
  sleep 5
done
if [ "$STATUS" != healthy ]; then
  echo "$(date -Is) ERRO: $DEPLOY_ID não ficou saudável ($STATUS); voltando para a versão anterior"
  echo "$REMOTE" > .falhou
  if [ -n "$ANTERIOR" ]; then docker tag "$ANTERIOR" crm-bielenki:latest && docker compose up -d crm; fi
  exit 1
fi
echo "$REMOTE" > .publicado; rm -f .falhou
docker image prune -f >/dev/null 2>&1 || true
# Cache de build cresce ~1 GB por publicação: guarda só os últimos 2 dias.
docker builder prune -af --filter until=48h >/dev/null 2>&1 || true
echo "$(date -Is) publicado $DEPLOY_ID"
