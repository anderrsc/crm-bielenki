#!/usr/bin/env bash
# Simula o webhook da Evolution no CRM de teste, sem depender de mensagem vinda de fora.
#   scripts/wa-mock-inbound.sh text                 -> um tipo
#   scripts/wa-mock-inbound.sh todos                -> text audio image video document call connection-update qrcode-updated
#   scripts/wa-mock-inbound.sh text 5500910000003 "Nome"   -> escolhe o contato fictício (padrão: 1º contato do seed)
# O número precisa começar com um prefixo de WA_INBOUND_TEST_PREFIXES (padrão 5500), senão o CRM descarta.
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
FIX=$BASE/tests/fixtures/whatsapp
TIPO=${1:-todos}; FONE=${2:-5500910000001}; NOME=${3:-Contato Mock}
URL=${MOCK_WEBHOOK_URL:-$APP_URL/api/whatsapp/webhook}
enviar() {
  local tipo=$1 arq="$FIX/$1.json" id corpo http status esperado
  [ -f "$arq" ] || { echo "Tipo desconhecido: $tipo (opções: $(ls "$FIX" | sed 's/\.json//' | tr '\n' ' '))" >&2; return 1; }
  id="MOCK$(date +%s%N | tail -c 13)$RANDOM"
  corpo=$(sed -e "s|__INSTANCE__|$EVOLUTION_INSTANCE|g" -e "s|__PHONE__|$FONE|g" -e "s|__NAME__|$NOME|g" -e "s|__MSG_ID__|$id|g" \
              -e "s|\"__TS__\"|$(date +%s)|g" -e "s|__ISO__|$(date -u +%Y-%m-%dT%H:%M:%S.000Z)|g" -e "s|__WEBHOOK__|$URL|g" -e "s|__EVOLUTION_URL__|$EVOLUTION_URL|g" "$arq")
  http=$(curl -sS -o /tmp/crm-staging-mock.json -w '%{http_code}' --max-time 70 -X POST "$URL" \
    -H 'Content-Type: application/json' -H "x-webhook-secret: $EVOLUTION_WEBHOOK_SECRET" --data "$corpo")
  status=$(jq -r '.status // .error // "?"' /tmp/crm-staging-mock.json 2>/dev/null || echo "?")
  case "$tipo" in
    connection-update|qrcode-updated) esperado="connection_event_recorded";;
    call) esperado="ignored";;   # o CRM ainda não registra ligações (achado WA da Fase 1)
    *) esperado="";;
  esac
  if [ "$http" != "200" ] || [[ "$status" =~ ^(ignored_test_env|company_not_found|channel_inactive|no_phone)$ ]] || { [ -n "$esperado" ] && [ "$status" != "$esperado" ]; } \
     || { [ -z "$esperado" ] && [ "$status" = "ignored" ]; }; then
    printf 'FALHOU  %-18s http=%s status=%s\n' "$tipo" "$http" "$status"; return 1
  fi
  printf 'ok      %-18s http=%s status=%s%s\n' "$tipo" "$http" "$status" "$([ "$tipo" = call ] && echo '  (ligação recebida, mas o CRM não registra)')"
}
falhas=0
if [ "$TIPO" = "todos" ]; then
  for t in text audio image video document call connection-update qrcode-updated; do enviar "$t" || falhas=$((falhas + 1)); done
else enviar "$TIPO" || falhas=1; fi
rm -f /tmp/crm-staging-mock.json
exit $((falhas > 0))
