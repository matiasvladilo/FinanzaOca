ALTER TABLE public.gestion_locales_cierres_caja
  ADD COLUMN estado text NOT NULL DEFAULT 'registrada' CHECK (estado IN ('registrada', 'anulada')),
  ADD COLUMN solicitud text CHECK (solicitud IS NULL OR (solicitud IN ('correccion', 'anulacion') AND estado = 'registrada')),
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN updated_at timestamptz;

UPDATE public.gestion_locales_cierres_caja SET updated_at = created_at;
ALTER TABLE public.gestion_locales_cierres_caja ALTER COLUMN updated_at SET NOT NULL;

ALTER TABLE public.gestion_locales_cierre_events
  DROP CONSTRAINT gestion_locales_cierre_events_event_type_check,
  DROP CONSTRAINT gestion_locales_cierre_events_cierre_id_key,
  ADD COLUMN reason text,
  ADD COLUMN previous_snapshot jsonb,
  ADD CONSTRAINT gestion_locales_cierre_events_payload_check CHECK (
    (event_type = 'created' AND reason IS NULL AND previous_snapshot IS NULL)
    OR (
      event_type IN ('solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar')
      AND reason IS NOT NULL AND reason ~ '[^[:space:]]' AND char_length(reason) <= 500
      AND previous_snapshot IS NOT NULL
    )
  );

CREATE UNIQUE INDEX gestion_locales_cierre_events_created_idx
  ON public.gestion_locales_cierre_events (cierre_id) WHERE event_type = 'created';
CREATE INDEX gestion_locales_cierre_events_history_idx
  ON public.gestion_locales_cierre_events (created_at DESC, id DESC);
CREATE INDEX gestion_locales_cierre_events_branch_history_idx
  ON public.gestion_locales_cierre_events (branch, created_at DESC, id DESC);

CREATE FUNCTION gestion_locales_private.cierre_caja_validar(
  p_fecha date, p_responsable text, p_efectivo bigint, p_tarjetas bigint, p_transferencias bigint
)
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF p_fecha IS NULL OR p_fecha NOT BETWEEN DATE '2020-01-01' AND (clock_timestamp() AT TIME ZONE 'America/Santiago')::date
    OR p_responsable IS NULL OR p_responsable !~ '[^[:space:]]' OR char_length(p_responsable) > 160
    OR p_efectivo IS NULL OR p_efectivo < 0 OR p_tarjetas IS NULL OR p_tarjetas < 0
    OR p_transferencias IS NULL OR p_transferencias < 0
    OR p_efectivo::numeric + p_tarjetas + p_transferencias > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_cash_close' USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.gestion_locales_cierre_caja_crear(
  p_request_id uuid, p_sucursal text, p_fecha date, p_responsable text,
  p_efectivo bigint, p_tarjetas bigint, p_transferencias bigint
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.factura_claims() ->> 'actor';
  existing_id uuid;
  original_snapshot jsonb;
  created_time timestamptz;
  cierre public.gestion_locales_cierres_caja%ROWTYPE;
BEGIN
  IF NOT gestion_locales_private.facturas_may_access(p_sucursal) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_sucursal IS NULL OR p_sucursal NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion') THEN
    RAISE EXCEPTION 'invalid_cash_close' USING ERRCODE = '22023';
  END IF;
  PERFORM gestion_locales_private.cierre_caja_validar(p_fecha, p_responsable, p_efectivo, p_tarjetas, p_transferencias);

  -- La auditoría conserva los datos originales para repetir el envío después de una corrección.
  PERFORM pg_advisory_xact_lock(hashtextextended('cierre_caja:' || p_sucursal || p_request_id::text, 0));
  SELECT c.id, e.snapshot INTO existing_id, original_snapshot
  FROM public.gestion_locales_cierres_caja c
  JOIN public.gestion_locales_cierre_events e ON e.cierre_id = c.id AND e.event_type = 'created'
  WHERE c.branch = p_sucursal AND c.request_id = p_request_id;
  IF FOUND THEN
    IF NOT (original_snapshot @> jsonb_build_object(
      'fecha', p_fecha, 'responsable', p_responsable, 'efectivo', p_efectivo,
      'tarjetas', p_tarjetas, 'transferencias', p_transferencias, 'created_by', actor
    )) THEN
      RAISE EXCEPTION 'duplicate_request' USING ERRCODE = '23505';
    END IF;
    RETURN existing_id;
  END IF;

  IF EXISTS (SELECT 1 FROM public.gestion_locales_cierres_caja WHERE branch = p_sucursal AND fecha = p_fecha) THEN
    RAISE EXCEPTION 'duplicate_date' USING ERRCODE = '23505';
  END IF;
  IF gestion_locales_private.factura_period_closed(p_fecha, NULL) THEN
    RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
  END IF;

  created_time := clock_timestamp();
  INSERT INTO public.gestion_locales_cierres_caja (
    request_id, branch, fecha, responsable, efectivo, tarjetas, transferencias, created_at, updated_at, created_by
  )
  VALUES (
    p_request_id, p_sucursal, p_fecha, p_responsable, p_efectivo, p_tarjetas, p_transferencias, created_time, created_time, actor
  )
  RETURNING * INTO STRICT cierre;

  INSERT INTO public.gestion_locales_cierre_events (cierre_id, branch, event_type, actor, snapshot, created_at)
  VALUES (cierre.id, cierre.branch, 'created', actor, to_jsonb(cierre), created_time);
  RETURN cierre.id;
END;
$$;

CREATE FUNCTION public.gestion_locales_cierre_caja_accion(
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
  original public.gestion_locales_cierres_caja%ROWTYPE;
  updated public.gestion_locales_cierres_caja%ROWTYPE;
  target_date date;
  responsible text;
  cash_amount bigint;
  card_amount bigint;
  transfer_amount bigint;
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

  SELECT * INTO original FROM public.gestion_locales_cierres_caja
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

  target_date := original.fecha;
  responsible := original.responsable;
  cash_amount := original.efectivo;
  card_amount := original.tarjetas;
  transfer_amount := original.transferencias;
  IF p_accion = 'corregir' THEN
    IF jsonb_typeof(p_cambios) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_cambios -> 'fecha') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'responsable') IS DISTINCT FROM 'string'
      OR p_cambios ->> 'fecha' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR EXISTS (
        SELECT 1 FROM unnest(ARRAY['efectivo', 'tarjetas', 'transferencias']) AS fields(field)
        WHERE jsonb_typeof(p_cambios -> fields.field) IS DISTINCT FROM 'number'
          OR p_cambios ->> fields.field !~ '^[0-9]{1,16}$'
      ) THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END IF;
    BEGIN
      target_date := (p_cambios ->> 'fecha')::date;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END;
    responsible := regexp_replace(p_cambios ->> 'responsable', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    cash_amount := (p_cambios ->> 'efectivo')::bigint;
    card_amount := (p_cambios ->> 'tarjetas')::bigint;
    transfer_amount := (p_cambios ->> 'transferencias')::bigint;
    PERFORM gestion_locales_private.cierre_caja_validar(target_date, responsible, cash_amount, card_amount, transfer_amount);
  END IF;
  IF p_accion IN ('corregir', 'anular', 'restaurar') THEN
    IF gestion_locales_private.factura_period_closed(original.fecha, target_date) THEN
      RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
    END IF;
  END IF;

  next_state := CASE p_accion WHEN 'anular' THEN 'anulada' WHEN 'restaurar' THEN 'registrada' ELSE original.estado END;
  next_request := CASE p_accion WHEN 'solicitar_correccion' THEN 'correccion' WHEN 'solicitar_anulacion' THEN 'anulacion' END;
  changed_at := clock_timestamp();
  UPDATE public.gestion_locales_cierres_caja
  SET fecha = target_date, responsable = responsible, efectivo = cash_amount, tarjetas = card_amount,
    transferencias = transfer_amount, estado = next_state, solicitud = next_request, revision = p_revision + 1,
    updated_at = changed_at
  WHERE id = original.id
  RETURNING * INTO STRICT updated;

  INSERT INTO public.gestion_locales_cierre_events
    (cierre_id, branch, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  VALUES
    (original.id, original.branch, p_accion, claims ->> 'actor', reason, to_jsonb(original), to_jsonb(updated), changed_at);
END;
$$;

GRANT SELECT (estado, solicitud, revision, updated_at) ON public.gestion_locales_cierres_caja TO authenticated;
GRANT SELECT (reason, previous_snapshot) ON public.gestion_locales_cierre_events TO authenticated;

REVOKE ALL ON FUNCTION gestion_locales_private.cierre_caja_validar(date, text, bigint, bigint, bigint),
  public.gestion_locales_cierre_caja_accion(uuid, text, integer, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestion_locales_cierre_caja_accion(uuid, text, integer, text, text, jsonb)
  TO authenticated;

-- Incorpora las transiciones y conserva los eventos iniciales del esquema anterior.
CREATE OR REPLACE VIEW public.gestion_locales_historial
WITH (security_invoker = true, security_barrier = true) AS
SELECT id, modulo, registro_id, branch, destino, event_type, actor, reason, estado, referencia,
  anterior, actual, created_at, (created_at AT TIME ZONE 'America/Santiago')::date AS fecha
FROM (
  SELECT e.id, 'facturas'::text AS modulo, e.factura_id::text AS registro_id, e.branch, NULL::text AS destino,
    e.event_type, e.actor, e.reason, e.snapshot ->> 'estado' AS estado,
    concat_ws(' · ', e.snapshot ->> 'proveedor', nullif(e.snapshot ->> 'numero_factura', '')) AS referencia,
    e.previous_snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'informacion_pago', 'mes'] AS anterior,
    e.snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'informacion_pago', 'mes'] AS actual,
    e.created_at
  FROM public.gestion_locales_factura_events AS e
  UNION ALL
  SELECT e.id, 'traspasos', e.traspaso_id::text, e.origen, e.destino,
    e.event_type, e.actor, e.reason, e.snapshot ->> 'estado', e.snapshot ->> 'fecha_imputacion',
    e.previous_snapshot - ARRAY['id', 'request_id', 'origen', 'destino', 'factura_id', 'revision', 'created_at', 'created_by', 'updated_at'],
    e.snapshot - ARRAY['id', 'request_id', 'origen', 'destino', 'factura_id', 'revision', 'created_at', 'created_by', 'updated_at'],
    e.created_at
  FROM public.gestion_locales_traspaso_events AS e
  UNION ALL
  SELECT e.id, 'cierre-caja', e.cierre_id::text, e.branch, NULL,
    e.event_type, e.actor, e.reason, COALESCE(e.snapshot ->> 'estado', 'registrada'), e.snapshot ->> 'fecha',
    e.previous_snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'mes'],
    e.snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'mes'], e.created_at
  FROM public.gestion_locales_cierre_events AS e
  UNION ALL
  SELECT e.id, 'merma', e.merma_id::text, e.branch, NULL,
    e.event_type, e.actor, e.reason, e.snapshot ->> 'estado', e.snapshot ->> 'producto',
    e.previous_snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'mes'],
    e.snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'mes'],
    e.created_at
  FROM public.gestion_locales_merma_events AS e
  UNION ALL
  SELECT e.id, 'periodos', e.periodo::text, NULL, NULL, CASE WHEN e.cerrado THEN 'cerrar' ELSE 'reabrir' END,
    e.actor, e.reason, CASE WHEN e.cerrado THEN 'cerrado' ELSE 'abierto' END, to_char(e.periodo, 'YYYY-MM'),
    jsonb_build_object('cerrado', e.previo_cerrado), jsonb_build_object('cerrado', e.cerrado), e.created_at
  FROM public.gestion_locales_periodo_events AS e
) AS eventos;
