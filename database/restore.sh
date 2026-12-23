#!/usr/bin/env bash
# Restaura o banco local do Controle de Ronda a partir do backup privado
# (dados pessoais NÃO ficam no repositório).
#
# Uso:
#   BACKUP_DIR=/caminho/do/backup ./restore.sh
#
# O backup deve conter a pasta sql/ com os arquivos gerados em
# /home/transobra/backups/controle-ronda-final (README_BACKUP.md).
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/home/transobra/backups/controle-ronda-final}"
CONTAINER="${CONTAINER:-controle-ronda-db}"
DB="${POSTGRES_DB:-inventario_db}"
[ -d "$BACKUP_DIR/sql" ] || { echo "Backup não encontrado em $BACKUP_DIR/sql"; exit 1; }

echo "== 1/2 subindo o banco =="
if [ -f "$DIR/.env" ]; then
  set -a; . "$DIR/.env"; set +a
fi
docker compose -f "$DIR/docker-compose.yml" up -d
until docker exec "$CONTAINER" pg_isready -U "${POSTGRES_USER:-postgres}" >/dev/null 2>&1; do sleep 2; done

echo "== 2/2 restaurando dados =="
docker exec "$CONTAINER" psql -q -U "${POSTGRES_USER:-postgres}" -d postgres \
  -c "DROP DATABASE IF EXISTS $DB;" -c "CREATE DATABASE $DB;"
docker cp "$BACKUP_DIR/sql" "$CONTAINER:/tmp/bk_sql"

docker exec "$CONTAINER" sh -euc "
cd /tmp/bk_sql
for f in 00-enums.sql 00b-compat-schemas.sql 01-tables.sql 02-constraints.sql 03-indexes.sql 04a-functions-core.sql 05-rls-policies.sql; do
  psql -q -v ON_ERROR_STOP=1 -U ${POSTGRES_USER:-postgres} -d $DB -f \"\$f\" >/dev/null
done
for t in setores auth_users profiles user_roles registros_ponto contratos equipamentos ordens_servico assinaturas comprovantes_entrega email_logs notas storage_buckets storage_objects; do
  psql -q -v ON_ERROR_STOP=1 -U ${POSTGRES_USER:-postgres} -d $DB -f \"\$t.insert.sql\" >/dev/null
done
psql -q -v ON_ERROR_STOP=1 -U ${POSTGRES_USER:-postgres} -d $DB -f 06-triggers.sql >/dev/null
psql -q -v ON_ERROR_STOP=1 -U ${POSTGRES_USER:-postgres} -d $DB -f 08-regras-gestor-rondas.sql >/dev/null
rm -rf /tmp/bk_sql
"

docker exec "$CONTAINER" psql -U "${POSTGRES_USER:-postgres}" -d "$DB" -c "
SELECT 'profiles' t, count(*) n FROM public.profiles
UNION ALL SELECT 'auth.users', count(*) FROM auth.users
UNION ALL SELECT 'setores', count(*) FROM public.setores
UNION ALL SELECT 'user_roles', count(*) FROM public.user_roles
UNION ALL SELECT 'registros_ponto', count(*) FROM public.registros_ponto
UNION ALL SELECT 'rondas_status', count(*) FROM public.rondas_status
ORDER BY 1;"
echo "== restauração concluída =="
