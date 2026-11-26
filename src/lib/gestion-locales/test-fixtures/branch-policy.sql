-- Exclusivamente para pruebas locales. Los roles representan los de PostgREST.
CREATE ROLE anon NOLOGIN NOBYPASSRLS;
CREATE ROLE authenticated NOLOGIN NOBYPASSRLS;
CREATE SCHEMA gestion_locales_test;

CREATE TABLE gestion_locales_test.records (
  branch text NOT NULL CHECK (branch IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')),
  amount integer NOT NULL CHECK (amount > 0),
  created_by text NOT NULL
);

INSERT INTO gestion_locales_test.records (branch, amount, created_by)
VALUES ('la-reina', 1000, 'fixture'), ('bilbao', 2000, 'fixture');

-- En Supabase, PostgREST carga los claims después de verificar el JWT.
-- El test coloca el mismo contexto al iniciar cada transacción.
CREATE FUNCTION gestion_locales_test.request_claims() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

CREATE FUNCTION gestion_locales_test.may_access(candidate text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT COALESCE(
    claims ->> 'role' = 'authenticated'
    AND actor ->> 'purpose' = 'gestion-locales'
    AND jsonb_typeof(actor -> 'actor') = 'string'
    AND btrim(actor ->> 'actor') <> ''
    AND (
      actor ->> 'scope' = 'admin'
      OR (actor ->> 'scope' = 'local' AND actor ->> 'branch' = candidate)
    ),
    false
  )
  FROM (SELECT gestion_locales_test.request_claims() AS claims) AS request
  CROSS JOIN LATERAL (SELECT claims -> 'finanza_oca' AS actor) AS application
$$;

ALTER TABLE gestion_locales_test.records
  ALTER COLUMN created_by SET DEFAULT (gestion_locales_test.request_claims() #>> '{finanza_oca,actor}');
ALTER TABLE gestion_locales_test.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE gestion_locales_test.records FORCE ROW LEVEL SECURITY;

CREATE POLICY records_read ON gestion_locales_test.records FOR SELECT TO authenticated
USING (gestion_locales_test.may_access(branch));
CREATE POLICY records_create ON gestion_locales_test.records FOR INSERT TO authenticated
WITH CHECK (gestion_locales_test.may_access(branch));
CREATE POLICY records_update ON gestion_locales_test.records FOR UPDATE TO authenticated
USING (gestion_locales_test.may_access(branch))
WITH CHECK (gestion_locales_test.may_access(branch));

GRANT USAGE ON SCHEMA gestion_locales_test TO authenticated;
REVOKE EXECUTE ON FUNCTION gestion_locales_test.request_claims(), gestion_locales_test.may_access(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gestion_locales_test.request_claims(), gestion_locales_test.may_access(text) TO authenticated;
GRANT SELECT, INSERT (branch, amount), UPDATE (amount)
ON gestion_locales_test.records TO authenticated;
