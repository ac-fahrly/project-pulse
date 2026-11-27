#!/bin/sh
# Rollen und Datenbank beim ersten Start (1.5.1): pulse_owner besitzt das Schema und migriert,
# pulse_app ist die Laufzeitrolle der App – ohne BYPASSRLS und nicht Eigentümerin der Tabellen.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$PULSE_OWNER_PASSWORD" -v app_pw="$PULSE_APP_PASSWORD" <<'SQL'
CREATE ROLE pulse_owner LOGIN PASSWORD :'owner_pw' BYPASSRLS;
CREATE ROLE pulse_app LOGIN PASSWORD :'app_pw' NOBYPASSRLS;
CREATE DATABASE pulse OWNER pulse_owner;
\connect pulse
ALTER SCHEMA public OWNER TO pulse_owner;
GRANT USAGE ON SCHEMA public TO pulse_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
