#!/usr/bin/env bash
# Backup do banco do CRM (schema public + lista de usuários do login + contagem por tabela).
# Uso: DATABASE_URL=<session pooler do Supabase> [BACKUP_PASSPHRASE=...] scripts/backup/fazer-backup.sh <pasta-de-saida>
# Saída: crm-AAAAMMDD-HHMMSS.tar (ou .tar.gpg quando BACKUP_PASSPHRASE existe). Só leitura no banco.
set -euo pipefail
: "${DATABASE_URL:?defina DATABASE_URL}"
out="${1:?informe a pasta de saída}"
mkdir -p "$out"
stamp="$(date -u +%Y%m%d-%H%M%S)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT

# 1) Dados e estrutura dos schemas public e crm_private (funções de segurança do CRM) (sem donos nem permissões do Supabase: ficam por conta do projeto de destino).
pg_dump "$DATABASE_URL" --schema=public --schema=crm_private --format=custom --no-owner --no-privileges --file="$work/crm.dump"

# 2) Quem existe no login (as tabelas do CRM apontam para auth.users). Só id e e-mail.
psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -c "\copy (select id, email from auth.users order by id) to '$work/auth-users.csv' csv header"

# 3) Contagem de linhas por tabela, para conferir depois de restaurar.
"$(dirname "$0")/contagem.sh" "$DATABASE_URL" > "$work/contagem.txt"

printf 'gerado em %s UTC\n' "$stamp" > "$work/LEIA-ME.txt"
tar -C "$work" -cf "$out/crm-$stamp.tar" crm.dump auth-users.csv contagem.txt LEIA-ME.txt
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" --symmetric --cipher-algo AES256 -o "$out/crm-$stamp.tar.gpg" "$out/crm-$stamp.tar"
  rm -f "$out/crm-$stamp.tar"
  echo "$out/crm-$stamp.tar.gpg"
else
  echo "AVISO: sem BACKUP_PASSPHRASE o arquivo NÃO está criptografado" >&2
  echo "$out/crm-$stamp.tar"
fi
