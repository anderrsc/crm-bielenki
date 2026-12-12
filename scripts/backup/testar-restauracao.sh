#!/usr/bin/env bash
# Restaura um backup num Postgres DESCARTÁVEL e confere a contagem de linhas de cada tabela.
# Uso: ADMIN_URL=postgres://postgres:senha@host:5432/postgres [BACKUP_PASSPHRASE=...] scripts/backup/testar-restauracao.sh <arquivo .tar ou .tar.gpg>
# NUNCA aponte ADMIN_URL para o banco de produção: o script cria e apaga o banco "crm_restauracao_teste".
set -euo pipefail
: "${ADMIN_URL:?defina ADMIN_URL (Postgres descartável)}"
arquivo="${1:?informe o arquivo de backup}"
raiz="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
case "$ADMIN_URL" in *supabase.co*|*supabase.com*|*pooler*) echo "ERRO: ADMIN_URL parece ser o Supabase de produção. Recusado." >&2; exit 2;; esac

if [[ "$arquivo" == *.gpg ]]; then
  : "${BACKUP_PASSPHRASE:?arquivo criptografado: defina BACKUP_PASSPHRASE}"
  gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" -d -o "$work/backup.tar" "$arquivo"
  tar -C "$work" -xf "$work/backup.tar"
else
  tar -C "$work" -xf "$arquivo"
fi

db=crm_restauracao_teste
psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "drop database if exists $db" -c "create database $db"
# Troca só o nome do banco no final da URL (mantém usuário, senha, servidor e parâmetros).
alvo="$(printf '%s' "$ADMIN_URL" | sed -E "s#/[^/?]*(\?.*)?\$#/$db\1#")"
# Roles e auth.users no formato do Supabase (mesmo preparo usado nos testes do CRM).
psql "$alvo" -X -q -v ON_ERROR_STOP=1 -f "$raiz/tests/db/supabase-stubs.sql"
psql "$alvo" -X -q -v ON_ERROR_STOP=1 -c "\copy auth.users (id, email) from '$work/auth-users.csv' csv header"
# Extensões que o CRM usa (no Supabase já vêm instaladas).
# No Supabase de produção as duas ficam no schema "extensions" (EXT_SCHEMA=public para o pgcrypto só serve para bancos montados pelas migrations locais).
ext="${EXT_SCHEMA:-extensions}"
psql "$alvo" -X -q -v ON_ERROR_STOP=1 -c "create schema if not exists extensions" -c "create extension if not exists pgcrypto with schema $ext" -c "create extension if not exists pg_trgm with schema extensions"
# O schema public já existe no banco novo: tira só a linha "CREATE SCHEMA public" do roteiro de restauração.
pg_restore -l "$work/crm.dump" | grep -vE '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' > "$work/roteiro.lst"
pg_restore --no-owner --no-privileges --exit-on-error --use-list="$work/roteiro.lst" --dbname="$alvo" "$work/crm.dump"

"$(dirname "$0")/contagem.sh" "$alvo" > "$work/contagem-restaurada.txt"
if diff -u "$work/contagem.txt" "$work/contagem-restaurada.txt"; then
  echo "OK: $(wc -l < "$work/contagem.txt") tabelas restauradas com a mesma contagem de linhas."
else
  echo "FALHOU: contagem diferente entre o backup e o banco restaurado." >&2; exit 1
fi
psql "$ADMIN_URL" -X -q -c "drop database if exists $db"
