-- Rollen (1.5.1): pulse_owner besitzt das Schema und führt Migrationen/Seed aus,
-- pulse_app ist die Laufzeitrolle der API – ohne BYPASSRLS und nicht Eigentümerin.
CREATE ROLE pulse_owner LOGIN PASSWORD 'pulse_owner' BYPASSRLS;
CREATE ROLE pulse_app LOGIN PASSWORD 'pulse_app' NOBYPASSRLS;

CREATE DATABASE pulse_mvp OWNER pulse_owner;
CREATE DATABASE pulse_mvp_test OWNER pulse_owner;

\connect pulse_mvp
ALTER SCHEMA public OWNER TO pulse_owner;
GRANT USAGE ON SCHEMA public TO pulse_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

\connect pulse_mvp_test
ALTER SCHEMA public OWNER TO pulse_owner;
GRANT USAGE ON SCHEMA public TO pulse_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
