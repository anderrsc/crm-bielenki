#!/usr/bin/env bash
# Backup e restauração do Supabase de teste (cópia dos volumes do banco e dos arquivos).
#   scripts/backup.sh fazer              -> backups/db-<data>.tgz e storage-<data>.tgz
#   scripts/backup.sh testar             -> restaura o último backup num banco descartável e compara as contagens
#   scripts/backup.sh restaurar <data> --sim  -> substitui o banco e os arquivos pelo backup
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
DIR=$BASE/backups; mkdir -p "$DIR"; chmod 700 "$DIR"
DBVOL=crm-staging_supabase_db_data; STVOL=crm-staging_supabase_storage_data
IMG=$(dc config --format json | jq -r '.services["supabase-db"].image')
DEP="app supabase-kong supabase-storage supabase-realtime supabase-rest supabase-auth"
contagens() { echo "select 'companies='||(select count(*) from public.companies)||' clients='||(select count(*) from public.clients)||' messages='||(select count(*) from public.messages)||' users='||(select count(*) from auth.users)"; }
case "${1:-}" in
  fazer)
    TS=$(date +%Y%m%d-%H%M%S)
    dc stop $DEP supabase-db >/dev/null   # banco parado = cópia consistente
    docker run --rm -v "$DBVOL":/data:ro -v "$DIR":/backup alpine:3 tar czf "/backup/db-$TS.tgz" -C /data .
    docker run --rm -v "$STVOL":/data:ro -v "$DIR":/backup alpine:3 tar czf "/backup/storage-$TS.tgz" -C /data .
    dc up -d >/dev/null
    ls -lh "$DIR/db-$TS.tgz" "$DIR/storage-$TS.tgz"; echo "Backup $TS pronto." ;;
  testar)
    ULT=$(ls -1 "$DIR"/db-*.tgz 2>/dev/null | sort | tail -1); [ -n "$ULT" ] || { echo "Nenhum backup em $DIR. Rode: $0 fazer" >&2; exit 1; }
    atual=$(contagens | db_psql -Atq)
    docker volume rm -f crm-staging_restore_check >/dev/null 2>&1 || true
    docker run --rm -v crm-staging_restore_check:/data -v "$DIR":/backup:ro alpine:3 tar xzf "/backup/$(basename "$ULT")" -C /data
    docker rm -f crm-staging-restore-check >/dev/null 2>&1 || true
    docker run -d --name crm-staging-restore-check --network none -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" -v crm-staging_restore_check:/var/lib/postgresql/data "$IMG" >/dev/null
    for i in $(seq 1 60); do docker exec crm-staging-restore-check pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 2; done
    restaurado=$(contagens | docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" crm-staging-restore-check psql -h 127.0.0.1 -U postgres -d postgres -Atq || echo "falhou")
    docker rm -f crm-staging-restore-check >/dev/null; docker volume rm -f crm-staging_restore_check >/dev/null
    echo "backup : $restaurado  ($(basename "$ULT"))"; echo "atual  : $atual"
    [ "$restaurado" != "falhou" ] && [ -n "$restaurado" ] || { echo "RESTAURAÇÃO FALHOU" >&2; exit 1; }
    echo "Restauração conferida: o backup abre e tem dados. (Contagens diferentes só indicam mudança depois do backup.)" ;;
  restaurar)
    TS=${2:-}; [ -f "$DIR/db-$TS.tgz" ] && [ "${3:-}" = "--sim" ] || { echo "Uso: $0 restaurar <data> --sim   (backups: $(ls "$DIR" | grep -o 'db-[0-9-]*' | sed 's/db-//' | tr '\n' ' '))" >&2; exit 1; }
    dc stop $DEP supabase-db >/dev/null
    for par in "$DBVOL:db" "$STVOL:storage"; do
      docker run --rm -v "${par%%:*}":/data -v "$DIR":/backup:ro alpine:3 sh -c "find /data -mindepth 1 -delete && tar xzf /backup/${par##*:}-$TS.tgz -C /data"
    done
    dc up -d >/dev/null; echo "Backup $TS restaurado." ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
