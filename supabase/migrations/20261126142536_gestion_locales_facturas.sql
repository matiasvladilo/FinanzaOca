CREATE SCHEMA gestion_locales_private;

-- PostgREST sets request.jwt.claims after verifying the access token.
CREATE FUNCTION gestion_locales_private.factura_claims()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT application.actor
  FROM (SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb AS claims) AS request
  CROSS JOIN LATERAL (SELECT request.claims -> 'finanza_oca' AS actor) AS application
  WHERE request.claims ->> 'role' = 'authenticated'
    AND application.actor ->> 'purpose' = 'gestion-locales'
    AND jsonb_typeof(application.actor -> 'actor') = 'string'
    AND application.actor ->> 'actor' ~ '[^[:space:]]'
$$;

CREATE FUNCTION gestion_locales_private.facturas_may_access(candidate text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT COALESCE(
    claims ->> 'scope' = 'admin'
    OR (claims ->> 'scope' = 'local' AND claims ->> 'branch' = candidate),
    false
  )
  FROM (SELECT gestion_locales_private.factura_claims() AS claims) AS request
$$;

CREATE TABLE public.gestion_locales_facturas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch text NOT NULL CHECK (branch IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')),
  fecha date NOT NULL,
  fecha_emision date NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('INGRESO', 'GASTO')),
  proveedor text NOT NULL CHECK (proveedor ~ '[^[:space:]]' AND char_length(proveedor) <= 240),
  total_factura bigint NOT NULL CHECK (total_factura BETWEEN 1 AND 9007199254740991),
  subtipo text CHECK (char_length(subtipo) <= 80),
  numero_cheque text CHECK (char_length(numero_cheque) <= 100),
  medio_pago text CHECK (char_length(medio_pago) <= 120),
  informacion_pago text CHECK (char_length(informacion_pago) <= 1000),
  numero_factura text CHECK (char_length(numero_factura) <= 100),
  mes integer GENERATED ALWAYS AS (EXTRACT(MONTH FROM fecha_emision)::integer) STORED,
  estado text NOT NULL DEFAULT 'registrada',
  created_by text NOT NULL DEFAULT (gestion_locales_private.factura_claims() ->> 'actor'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL,
  CONSTRAINT gestion_locales_facturas_branch_request_id_key UNIQUE (branch, request_id)
);

CREATE UNIQUE INDEX gestion_locales_facturas_unique_folio_idx
ON public.gestion_locales_facturas (
  branch,
  tipo,
  lower(btrim(regexp_replace(COALESCE(subtipo, ''), '[[:space:]]+', ' ', 'g'))),
  lower(btrim(regexp_replace(proveedor, '[[:space:]]+', ' ', 'g'))),
  lower(btrim(regexp_replace(numero_factura, '[[:space:]]+', ' ', 'g')))
)
WHERE numero_factura ~ '[^[:space:]]';

CREATE TABLE public.gestion_locales_factura_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factura_id uuid NOT NULL UNIQUE REFERENCES public.gestion_locales_facturas (id),
  branch text NOT NULL,
  event_type text NOT NULL CHECK (event_type = 'created'),
  actor text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL
);

-- The migration role owns the trigger function and the audit table.
CREATE FUNCTION gestion_locales_private.audit_factura_creation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO public.gestion_locales_factura_events (
    factura_id, branch, event_type, actor, snapshot, created_at
  )
  VALUES (NEW.id, NEW.branch, 'created', NEW.created_by, to_jsonb(NEW), NEW.created_at);
  RETURN NEW;
END;
$$;

CREATE TRIGGER gestion_locales_facturas_audit_creation
AFTER INSERT ON public.gestion_locales_facturas
FOR EACH ROW EXECUTE FUNCTION gestion_locales_private.audit_factura_creation();

ALTER TABLE public.gestion_locales_facturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_facturas FORCE ROW LEVEL SECURITY;
-- The audit trigger relies on its owner being able to insert while RLS restricts readers.
ALTER TABLE public.gestion_locales_factura_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY gestion_locales_facturas_read ON public.gestion_locales_facturas
FOR SELECT TO authenticated
USING (gestion_locales_private.facturas_may_access(branch));

CREATE POLICY gestion_locales_facturas_create ON public.gestion_locales_facturas
FOR INSERT TO authenticated
WITH CHECK (gestion_locales_private.facturas_may_access(branch));

CREATE POLICY gestion_locales_factura_events_read ON public.gestion_locales_factura_events
FOR SELECT TO authenticated
USING (gestion_locales_private.facturas_may_access(branch));

REVOKE ALL ON SCHEMA gestion_locales_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.gestion_locales_facturas, public.gestion_locales_factura_events
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gestion_locales_private.factura_claims(),
  gestion_locales_private.facturas_may_access(text), gestion_locales_private.audit_factura_creation()
FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON SCHEMA gestion_locales_private TO authenticated;
GRANT EXECUTE ON FUNCTION gestion_locales_private.factura_claims(),
  gestion_locales_private.facturas_may_access(text)
TO authenticated;
GRANT SELECT (id, branch, fecha, fecha_emision, tipo, proveedor, total_factura,
  subtipo, numero_cheque, medio_pago, informacion_pago, numero_factura, mes, estado,
  created_by, created_at, updated_at, request_id),
  INSERT (branch, fecha, fecha_emision, tipo, proveedor, total_factura, subtipo,
    numero_cheque, medio_pago, informacion_pago, numero_factura, request_id)
ON TABLE public.gestion_locales_facturas TO authenticated;
GRANT SELECT (id, factura_id, branch, event_type, actor, snapshot, created_at)
ON TABLE public.gestion_locales_factura_events TO authenticated;
