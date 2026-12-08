#!/bin/bash
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'attendance_app') THEN
      CREATE ROLE attendance_app LOGIN PASSWORD '${POSTGRES_APP_PASSWORD:-changeme}';
    END IF;
  END
  \$\$;
  GRANT CONNECT ON DATABASE attendance TO attendance_app;
EOSQL
