CREATE TABLE public.gestion_locales_mermas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  branch text NOT NULL CHECK (branch IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')),
  producto text NOT NULL CHECK (producto ~ '[^[:space:]]' AND char_length(producto) <= 240),
  tipo text NOT NULL CHECK (tipo ~ '[^[:space:]]' AND char_length(tipo) <= 120),
  monto bigint NOT NULL CHECK (monto BETWEEN 1 AND 9007199254740991),
  fecha date NOT NULL CHECK (isfinite(fecha) AND fecha >= DATE '2020-01-01'),
  mes integer GENERATED ALWAYS AS (EXTRACT(MONTH FROM fecha)::integer) STORED,
  estado text NOT NULL DEFAULT 'registrada' CHECK (estado IN ('registrada', 'anulada')),
  solicitud text CHECK (solicitud IS NULL OR (solicitud IN ('correccion', 'anulacion') AND estado = 'registrada')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (branch, request_id)
);

CREATE INDEX gestion_locales_mermas_fecha_idx ON public.gestion_locales_mermas (fecha DESC, id DESC);
CREATE INDEX gestion_locales_mermas_branch_fecha_idx ON public.gestion_locales_mermas (branch, fecha DESC, id DESC);

CREATE TABLE public.gestion_locales_merma_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merma_id uuid NOT NULL REFERENCES public.gestion_locales_mermas (id),
  branch text NOT NULL,
  event_type text NOT NULL,
  actor text NOT NULL,
  reason text,
  previous_snapshot jsonb,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (
    (event_type = 'created' AND reason IS NULL AND previous_snapshot IS NULL)
    OR (
      event_type IN ('solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar')
      AND reason IS NOT NULL AND reason ~ '[^[:space:]]' AND char_length(reason) <= 500
      AND previous_snapshot IS NOT NULL
    )
  )
);

CREATE UNIQUE INDEX gestion_locales_merma_events_created_idx
  ON public.gestion_locales_merma_events (merma_id) WHERE event_type = 'created';
CREATE INDEX gestion_locales_merma_events_history_idx
  ON public.gestion_locales_merma_events (created_at DESC, id DESC);
CREATE INDEX gestion_locales_merma_events_branch_history_idx
  ON public.gestion_locales_merma_events (branch, created_at DESC, id DESC);

ALTER TABLE public.gestion_locales_mermas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_merma_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY gestion_locales_mermas_read ON public.gestion_locales_mermas
  FOR SELECT TO authenticated USING (gestion_locales_private.facturas_may_access(branch));

CREATE POLICY gestion_locales_merma_events_read ON public.gestion_locales_merma_events
  FOR SELECT TO authenticated USING (gestion_locales_private.facturas_may_access(branch));

CREATE FUNCTION gestion_locales_private.merma_validar(
  p_producto text, p_tipo text, p_monto bigint, p_fecha date
)
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF p_producto IS NULL OR p_producto !~ '[^[:space:]]' OR char_length(p_producto) > 240
    OR p_tipo IS NULL OR p_tipo !~ '[^[:space:]]' OR char_length(p_tipo) > 120
    OR p_monto IS NULL OR p_monto NOT BETWEEN 1 AND 9007199254740991
    OR p_fecha IS NULL OR p_fecha NOT BETWEEN DATE '2020-01-01' AND (clock_timestamp() AT TIME ZONE 'America/Santiago')::date THEN
    RAISE EXCEPTION 'invalid_merma' USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE FUNCTION public.gestion_locales_merma_crear(
  p_request_id uuid, p_sucursal text, p_producto text, p_tipo text, p_monto bigint, p_fecha date
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.factura_claims() ->> 'actor';
  product text := regexp_replace(p_producto, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  category text := regexp_replace(p_tipo, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  created_time timestamptz;
  existing_id uuid;
  original_snapshot jsonb;
  merma public.gestion_locales_mermas%ROWTYPE;
BEGIN
  IF NOT gestion_locales_private.facturas_may_access(p_sucursal) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_sucursal IS NULL OR p_sucursal NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion') THEN
    RAISE EXCEPTION 'invalid_merma' USING ERRCODE = '22023';
  END IF;
  PERFORM gestion_locales_private.merma_validar(product, category, p_monto, p_fecha);

  -- La auditoría conserva la solicitud original aunque cambien los campos de la merma.
  PERFORM pg_advisory_xact_lock(hashtextextended('merma:' || p_sucursal || p_request_id::text, 0));
  SELECT m.id, e.snapshot INTO existing_id, original_snapshot
  FROM public.gestion_locales_mermas m
  JOIN public.gestion_locales_merma_events e ON e.merma_id = m.id AND e.event_type = 'created'
  WHERE m.branch = p_sucursal AND m.request_id = p_request_id;
  IF FOUND THEN
    IF NOT (original_snapshot @> jsonb_build_object(
      'producto', product, 'tipo', category, 'monto', p_monto, 'fecha', p_fecha, 'created_by', actor
    )) THEN
      RAISE EXCEPTION 'duplicate_request' USING ERRCODE = '23505';
    END IF;
    RETURN existing_id;
  END IF;

  IF gestion_locales_private.factura_period_closed(p_fecha, NULL) THEN
    RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
  END IF;

  created_time := clock_timestamp();
  INSERT INTO public.gestion_locales_mermas (
    request_id, branch, producto, tipo, monto, fecha, created_by, created_at, updated_at
  )
  VALUES (p_request_id, p_sucursal, product, category, p_monto, p_fecha, actor, created_time, created_time)
  RETURNING * INTO STRICT merma;

  INSERT INTO public.gestion_locales_merma_events (merma_id, branch, event_type, actor, snapshot, created_at)
  VALUES (merma.id, merma.branch, 'created', actor, to_jsonb(merma), created_time);
  RETURN merma.id;
END;
$$;

CREATE FUNCTION public.gestion_locales_merma_accion(
  p_id uuid, p_sucursal text, p_revision integer, p_accion text, p_motivo text, p_cambios jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  actor_scope text := claims ->> 'scope';
  is_request boolean;
  reason text;
  original public.gestion_locales_mermas%ROWTYPE;
  updated public.gestion_locales_mermas%ROWTYPE;
  product text;
  category text;
  amount bigint;
  target_date date;
  next_state text;
  next_request text;
  changed_at timestamptz;
BEGIN
  IF NOT gestion_locales_private.facturas_may_access(p_sucursal) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646
    OR (p_sucursal IS NOT NULL AND p_sucursal NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion'))
    OR p_accion IS NULL OR p_accion NOT IN ('solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  is_request := p_accion IN ('solicitar_correccion', 'solicitar_anulacion');
  IF (is_request AND actor_scope IS DISTINCT FROM 'local')
    OR (NOT is_request AND actor_scope IS DISTINCT FROM 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  reason := gestion_locales_private.factura_reason(p_motivo);

  SELECT * INTO original FROM public.gestion_locales_mermas
  WHERE id = p_id AND (p_sucursal IS NULL OR branch = p_sucursal)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF original.revision <> p_revision THEN
    RAISE EXCEPTION 'stale';
  END IF;
  IF (is_request AND (original.estado <> 'registrada' OR original.solicitud IS NOT NULL))
    OR (p_accion = 'corregir' AND (original.estado <> 'registrada' OR original.solicitud = 'anulacion'))
    OR (p_accion = 'anular' AND (original.estado <> 'registrada' OR original.solicitud = 'correccion'))
    OR (p_accion = 'restaurar' AND original.estado <> 'anulada')
    OR (p_accion = 'rechazar' AND original.solicitud IS NULL) THEN
    RAISE EXCEPTION 'invalid_state';
  END IF;

  product := original.producto;
  category := original.tipo;
  amount := original.monto;
  target_date := original.fecha;
  IF p_accion = 'corregir' THEN
    IF jsonb_typeof(p_cambios) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_cambios -> 'producto') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'tipo') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'monto') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_cambios -> 'fecha') IS DISTINCT FROM 'string'
      OR p_cambios ->> 'monto' !~ '^[0-9]{1,16}$'
      OR p_cambios ->> 'fecha' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END IF;
    product := regexp_replace(p_cambios ->> 'producto', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    category := regexp_replace(p_cambios ->> 'tipo', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    amount := (p_cambios ->> 'monto')::bigint;
    BEGIN
      target_date := (p_cambios ->> 'fecha')::date;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END;
    PERFORM gestion_locales_private.merma_validar(product, category, amount, target_date);
  END IF;
  IF p_accion IN ('corregir', 'anular', 'restaurar') THEN
    IF gestion_locales_private.factura_period_closed(original.fecha, target_date) THEN
      RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
    END IF;
  END IF;

  next_state := CASE p_accion WHEN 'anular' THEN 'anulada' WHEN 'restaurar' THEN 'registrada' ELSE original.estado END;
  next_request := CASE p_accion WHEN 'solicitar_correccion' THEN 'correccion' WHEN 'solicitar_anulacion' THEN 'anulacion' END;
  changed_at := clock_timestamp();
  UPDATE public.gestion_locales_mermas
  SET producto = product, tipo = category, monto = amount, fecha = target_date,
    estado = next_state, solicitud = next_request, revision = p_revision + 1, updated_at = changed_at
  WHERE id = original.id
  RETURNING * INTO STRICT updated;

  INSERT INTO public.gestion_locales_merma_events
    (merma_id, branch, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  VALUES
    (original.id, original.branch, p_accion, claims ->> 'actor', reason, to_jsonb(original), to_jsonb(updated), changed_at);
END;
$$;

REVOKE ALL ON TABLE public.gestion_locales_mermas, public.gestion_locales_merma_events
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (id, branch, producto, tipo, monto, fecha, mes, estado, solicitud, revision, created_by, created_at, updated_at)
  ON public.gestion_locales_mermas TO authenticated;

GRANT SELECT (id, merma_id, branch, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  ON public.gestion_locales_merma_events TO authenticated;

REVOKE ALL ON FUNCTION gestion_locales_private.merma_validar(text, text, bigint, date),
  public.gestion_locales_merma_crear(uuid, text, text, text, bigint, date),
  public.gestion_locales_merma_accion(uuid, text, integer, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.gestion_locales_merma_crear(uuid, text, text, text, bigint, date),
  public.gestion_locales_merma_accion(uuid, text, integer, text, text, jsonb)
  TO authenticated;
