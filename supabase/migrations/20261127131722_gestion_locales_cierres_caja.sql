CREATE TABLE public.gestion_locales_cierres_caja (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  branch text NOT NULL CHECK (branch IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')),
  fecha date NOT NULL CHECK (isfinite(fecha) AND fecha >= DATE '2020-01-01'),
  responsable text NOT NULL CHECK (responsable ~ '[^[:space:]]' AND char_length(responsable) <= 160),
  efectivo bigint NOT NULL CHECK (efectivo >= 0),
  tarjetas bigint NOT NULL CHECK (tarjetas >= 0),
  transferencias bigint NOT NULL CHECK (transferencias >= 0),
  total_ventas bigint GENERATED ALWAYS AS (efectivo + tarjetas + transferencias) STORED
    CHECK (total_ventas <= 9007199254740991),
  mes integer GENERATED ALWAYS AS (EXTRACT(MONTH FROM fecha)::integer) STORED,
  created_at timestamptz NOT NULL,
  created_by text NOT NULL,
  UNIQUE (branch, fecha),
  UNIQUE (branch, request_id)
);

CREATE TABLE public.gestion_locales_cierre_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cierre_id uuid NOT NULL UNIQUE REFERENCES public.gestion_locales_cierres_caja (id),
  branch text NOT NULL,
  event_type text NOT NULL CHECK (event_type = 'created'),
  actor text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL
);

ALTER TABLE public.gestion_locales_cierres_caja ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_cierre_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY gestion_locales_cierres_caja_read ON public.gestion_locales_cierres_caja
  FOR SELECT TO authenticated
  USING (gestion_locales_private.facturas_may_access(branch));

CREATE POLICY gestion_locales_cierre_events_read ON public.gestion_locales_cierre_events
  FOR SELECT TO authenticated
  USING (gestion_locales_private.facturas_may_access(branch));

CREATE FUNCTION public.gestion_locales_cierre_caja_crear(
  p_request_id uuid, p_sucursal text, p_fecha date, p_responsable text,
  p_efectivo bigint, p_tarjetas bigint, p_transferencias bigint
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.factura_claims() ->> 'actor';
  cierre public.gestion_locales_cierres_caja%ROWTYPE;
BEGIN
  IF NOT gestion_locales_private.facturas_may_access(p_sucursal) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL OR p_sucursal IS NULL OR p_sucursal NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')
    OR p_fecha IS NULL OR p_fecha NOT BETWEEN DATE '2020-01-01' AND (clock_timestamp() AT TIME ZONE 'America/Santiago')::date
    OR p_responsable IS NULL OR p_responsable !~ '[^[:space:]]' OR char_length(p_responsable) > 160
    OR p_efectivo IS NULL OR p_efectivo < 0 OR p_tarjetas IS NULL OR p_tarjetas < 0
    OR p_transferencias IS NULL OR p_transferencias < 0
    OR p_efectivo::numeric + p_tarjetas + p_transferencias > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_cash_close' USING ERRCODE = '22023';
  END IF;

  -- Requests with the same key wait for the original transaction before checking for a replay.
  PERFORM pg_advisory_xact_lock(hashtextextended('cierre_caja:' || p_sucursal || p_request_id::text, 0));
  SELECT * INTO cierre FROM public.gestion_locales_cierres_caja
  WHERE branch = p_sucursal AND request_id = p_request_id;
  IF FOUND THEN
    IF (cierre.fecha, cierre.responsable, cierre.efectivo, cierre.tarjetas, cierre.transferencias, cierre.created_by)
      IS DISTINCT FROM (p_fecha, p_responsable, p_efectivo, p_tarjetas, p_transferencias, actor) THEN
      RAISE EXCEPTION 'duplicate_request' USING ERRCODE = '23505';
    END IF;
    RETURN cierre.id;
  END IF;

  IF EXISTS (SELECT 1 FROM public.gestion_locales_cierres_caja WHERE branch = p_sucursal AND fecha = p_fecha) THEN
    RAISE EXCEPTION 'duplicate_date' USING ERRCODE = '23505';
  END IF;

  IF gestion_locales_private.factura_period_closed(p_fecha, NULL) THEN
    RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
  END IF;

  INSERT INTO public.gestion_locales_cierres_caja (
    request_id, branch, fecha, responsable, efectivo, tarjetas, transferencias, created_at, created_by
  )
  VALUES (
    p_request_id, p_sucursal, p_fecha, p_responsable, p_efectivo, p_tarjetas, p_transferencias, clock_timestamp(), actor
  )
  RETURNING * INTO STRICT cierre;

  INSERT INTO public.gestion_locales_cierre_events (cierre_id, branch, event_type, actor, snapshot, created_at)
  VALUES (cierre.id, cierre.branch, 'created', cierre.created_by, to_jsonb(cierre), cierre.created_at);
  RETURN cierre.id;
END;
$$;

REVOKE ALL ON TABLE public.gestion_locales_cierres_caja, public.gestion_locales_cierre_events
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (
  id, request_id, branch, fecha, responsable, efectivo, tarjetas, transferencias, total_ventas, mes, created_at, created_by
) ON public.gestion_locales_cierres_caja TO authenticated;

GRANT SELECT (id, cierre_id, branch, event_type, actor, snapshot, created_at)
  ON public.gestion_locales_cierre_events TO authenticated;

REVOKE ALL ON FUNCTION public.gestion_locales_cierre_caja_crear(uuid, text, date, text, bigint, bigint, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestion_locales_cierre_caja_crear(uuid, text, date, text, bigint, bigint, bigint)
  TO authenticated;
