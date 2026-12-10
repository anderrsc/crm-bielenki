#!/usr/bin/env bash
# Confere o checklist da Fase 0 que dá para automatizar. Sai com erro se algum item falhar.
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
falhas=0
ok() { printf '[ok]    %s\n' "$1"; }
ruim() { printf '[FALHA] %s\n' "$1"; falhas=$((falhas + 1)); }
manual() { printf '[manual] %s\n' "$1"; }
checa() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else ruim "$1"; fi; }

echo "== serviços"
for s in $(dc config --services); do
  [ "$s" = traefik ] && [ "${COMPOSE_PROFILES:-}" != traefik ] && continue
  estado=$(docker inspect -f '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$(dc ps -q "$s" 2>/dev/null | head -1)" 2>/dev/null || echo ausente)
  case "$estado" in running|running/healthy) ok "$s ($estado)";; *) ruim "$s ($estado)";; esac
done

echo "== TLS nos 3 subdomínios"
checa "$APP_URL/login" "curl -fsS --max-time 15 -o /dev/null '$APP_URL/login'"
checa "$SUPABASE_URL (Auth)" "curl -fsS --max-time 15 -o /dev/null -H 'apikey: $ANON_KEY' '$SUPABASE_URL/auth/v1/health'"
checa "$EVOLUTION_URL" "curl -fsS --max-time 15 -o /dev/null '$EVOLUTION_URL/'"

echo "== banco"
total=$(ls "$BASE"/app/supabase/migrations/*.sql 2>/dev/null | wc -l); feitas=$(db_psql -Atq -c 'select count(*) from crm_admin.migrations' 2>/dev/null || echo 0)
[ "$total" -gt 0 ] && [ "$feitas" = "$total" ] && ok "migrations: $feitas de $total" || ruim "migrations: $feitas de $total"
checa "bootstrap_company existe" "[ \"\$(db_psql -Atq -c \"select count(*) from pg_proc where proname='bootstrap_company'\")\" = 1 ]"
checa "3 empresas de teste" "[ \"\$(db_psql -Atq -c 'select count(*) from public.companies')\" = 3 ]"
url=$(db_psql -Atq -c "select site_url from public.crm_operations_config where id" 2>/dev/null || true)
[ "$url" = "$APP_URL" ] && ok "agendador do banco aponta para o staging" || ruim "agendador do banco aponta para $url (deveria ser $APP_URL)"

echo "== isolamento entre empresas (REST, com login de usuário comum)"
token() { curl -sS --max-time 15 -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
  --data "$(jq -n --arg e "$1" --arg p "$SEED_PASSWORD" '{email:$e,password:$p}')" | jq -r '.access_token // empty'; }
rest() { curl -sS --max-time 15 "$SUPABASE_URL/rest/v1/$2" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $1"; }
TA=$(token atendente@calhas.example.com); TB=$(token atendente@esquadrias.example.com)
if [ -z "$TA" ] || [ -z "$TB" ]; then ruim "login dos usuários de teste (rode scripts/seed.sh)"; else
  ok "login dos usuários de teste"
  CA=$(rest "$TA" 'profiles?select=company_id&limit=1' | jq -r '.[0].company_id'); CB=$(rest "$TB" 'profiles?select=company_id&limit=1' | jq -r '.[0].company_id')
  [ -n "$CA" ] && [ "$CA" != null ] && [ "$CA" != "$CB" ] && ok "cada usuário está na sua empresa" || ruim "empresas dos usuários ($CA / $CB)"
  for t in companies:id clients:company_id conversations:company_id messages:company_id quotes:company_id whatsapp_channels:company_id profiles:company_id; do
    tab=${t%%:*}; col=${t##*:}
    outras=$(rest "$TA" "$tab?select=$col&$col=neq.$CA&limit=5" | jq 'if type=="array" then length else -1 end')
    direto=$(rest "$TA" "$tab?select=$col&$col=eq.$CB&limit=5" | jq 'if type=="array" then length else -1 end')
    [ "$outras" = 0 ] && [ "$direto" = 0 ] && ok "A não lê $tab de B" || ruim "A leu $tab de outra empresa (outras=$outras, direto=$direto)"
  done
  anon=$(curl -sS --max-time 15 "$SUPABASE_URL/rest/v1/clients?select=id&limit=1" -H "apikey: $ANON_KEY" | jq 'if type=="array" then length else 0 end')
  [ "$anon" = 0 ] && ok "sem login não lê clientes" || ruim "sem login leu clientes"
  escreveu=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X PATCH "$SUPABASE_URL/rest/v1/clients?company_id=eq.$CB" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TA" -H 'Content-Type: application/json' -H 'Prefer: return=representation' --data '{"notes":"invasao"}')
  invadidos=$(db_psql -Atq -c "select count(*) from public.clients where notes='invasao'")
  [ "$invadidos" = 0 ] && ok "A não altera clientes de B (HTTP $escreveu, 0 linhas)" || ruim "A ALTEROU $invadidos cliente(s) de B"
fi
manual "isolamento via tela/Server Action: entrar como atendente@calhas e abrir /clientes/<id de cliente da Esquadrias Teste> — deve negar"

echo "== trava do WhatsApp"
[ "$(dc exec -T app printenv WA_ENV 2>/dev/null)" = "$WA_ENV" ] && ok "CRM rodando com WA_ENV=$WA_ENV, modo ${WA_BLOCK_MODE:-block}" || ruim "CRM sem WA_ENV"
case ",$WA_WHITELIST," in *",${WA_REDIRECT_TO:-x},"*) ok "destino do redirecionamento está na whitelist";; *) [ "${WA_BLOCK_MODE:-block}" = redirect ] && ruim "WA_REDIRECT_TO fora da WA_WHITELIST (vira bloqueio)" || ok "sem redirecionamento";; esac
real=$(curl -sS --max-time 20 -X POST "$APP_URL/api/whatsapp/webhook" -H 'Content-Type: application/json' -H "x-webhook-secret: $EVOLUTION_WEBHOOK_SECRET" \
  --data "{\"event\":\"messages.upsert\",\"instance\":\"$EVOLUTION_INSTANCE\",\"data\":{\"key\":{\"remoteJid\":\"5511912345678@s.whatsapp.net\",\"fromMe\":false,\"id\":\"VERIF$RANDOM\"},\"message\":{\"conversation\":\"teste\"},\"messageTimestamp\":$(date +%s)}}" | jq -r '.status // "?"')
[ "$real" = ignored_test_env ] && ok "mensagem de número real é descartada na entrada" || ruim "mensagem de número real NÃO foi descartada (status=$real)"
estado=$(curl -sS --max-time 15 -H "apikey: $EVOLUTION_API_KEY" "$EVOLUTION_URL/instance/connectionState/$EVOLUTION_INSTANCE" | jq -r '.instance.state // .state // "sem instância"')
[ "$estado" = open ] && ok "Evolution: $EVOLUTION_INSTANCE conectada" || ruim "Evolution: $EVOLUTION_INSTANCE está '$estado' (rode scripts/evolution-parear.sh)"
manual "envio fora da whitelist: pelo Atendimento, responder um contato do seed → chega no número da whitelist com '[TESTE] Destino original'; scripts/logs.sh app | grep wa-guard"
manual "envio dentro da whitelist: criar contato com o seu número e enviar → chega sem o aviso"

echo "== mock de entrada"
"$BASE/scripts/wa-mock-inbound.sh" todos || falhas=$((falhas + 1))

echo "== arquivos"
[ "$(stat -c %a "$ENV_FILE")" = 600 ] && ok ".env.test só o dono lê" || ruim ".env.test com permissão $(stat -c %a "$ENV_FILE") (use chmod 600)"
# O código chega por git clone ou por cópia (sem .git): confere pelo que existe na pasta.
[ ! -e "$BASE/app/deploy/staging/.env.test" ] && [ ! -e "$BASE/app/.env.test" ] && ok ".env.test fora do repositório" || ruim ".env.test dentro da pasta do repositório"
[ -f "$BASE/app/deploy/staging/.env.test.example" ] && ok ".env.test.example no repositório" || ruim ".env.test.example não está no repositório"
ls "$BASE"/backups/db-*.tgz >/dev/null 2>&1 && ok "existe backup (confira com scripts/backup.sh testar)" || ruim "nenhum backup feito (scripts/backup.sh fazer && scripts/backup.sh testar)"
manual "testes do repositório contra o staging: ver docs/AMBIENTE-DE-TESTES.md, seção Testes"
echo; [ "$falhas" = 0 ] && echo "Checklist automático: tudo verde." || echo "Checklist automático: $falhas falha(s)."
exit $((falhas > 0))
