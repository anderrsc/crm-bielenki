#!/usr/bin/env bash
# Cria a instância de teste na Evolution, aponta o webhook para o CRM de teste e mostra o QR no terminal.
# Depois de ler o QR, rode de novo: mostra "open" quando o número estiver conectado.
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
api() { curl -sS --max-time 30 -H "apikey: $EVOLUTION_API_KEY" -H 'Content-Type: application/json' "$@"; }
INST=$EVOLUTION_INSTANCE
WEBHOOK=$(jq -n --arg url "$APP_URL/api/whatsapp/webhook" --arg s "$EVOLUTION_WEBHOOK_SECRET" \
  '{enabled:true,url:$url,byEvents:false,base64:false,headers:{"x-webhook-secret":$s},events:["MESSAGES_UPSERT","MESSAGES_UPDATE","CONTACTS_UPSERT","CONTACTS_UPDATE","CONNECTION_UPDATE"]}')
if ! api "$EVOLUTION_URL/instance/fetchInstances" | jq -e --arg i "$INST" 'map(.name // .instance.instanceName) | index($i)' >/dev/null; then
  echo "==> criando a instância $INST (sem histórico, sem grupos)"
  api -X POST "$EVOLUTION_URL/instance/create" --data "$(jq -n --arg i "$INST" --argjson w "$WEBHOOK" \
    '{instanceName:$i,integration:"WHATSAPP-BAILEYS",qrcode:true,groupsIgnore:true,readMessages:false,alwaysOnline:false,syncFullHistory:false,webhook:$w}')" >/dev/null
fi
api -X POST "$EVOLUTION_URL/webhook/set/$INST" --data "$(jq -n --argjson w "$WEBHOOK" '{webhook:$w}')" >/dev/null
ESTADO=$(api "$EVOLUTION_URL/instance/connectionState/$INST" | jq -r '.instance.state // .state // "desconhecido"')
echo "Estado da conexão: $ESTADO"
[ "$ESTADO" = "open" ] && { echo "Número conectado. Webhook: $APP_URL/api/whatsapp/webhook"; exit 0; }
# --codigo: pareamento pelo número (WhatsApp > Aparelhos conectados > Conectar com número de telefone), sem câmera.
if [ "${1:-}" = "--codigo" ]; then
  RESP=$(api "$EVOLUTION_URL/instance/connect/$INST?number=${WA_WHITELIST%%,*}")
  PAR=$(jq -r '.pairingCode // empty' <<<"$RESP")
  [ -n "$PAR" ] || { echo "A Evolution não devolveu o código de pareamento:"; echo "$RESP" | head -c 300; echo; exit 1; }
  echo "CODIGO DE PAREAMENTO: $PAR   (digite no celular em até 1 minuto)"; exit 0
fi
RESP=$(api "$EVOLUTION_URL/instance/connect/$INST")
COD=$(jq -r '.code // empty' <<<"$RESP")
[ -n "$COD" ] || { echo "A Evolution não devolveu o QR:"; echo "$RESP" | head -c 400; echo; exit 1; }
echo "No celular: WhatsApp > Aparelhos conectados > Conectar um aparelho. O QR vale cerca de 40 segundos."
qrencode -t ANSIUTF8 "$COD"
PAR=$(jq -r '.pairingCode // empty' <<<"$RESP"); [ -n "$PAR" ] && echo "Ou use o código de pareamento: $PAR"
