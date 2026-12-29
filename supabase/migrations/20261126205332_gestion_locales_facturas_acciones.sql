ALTER TABLE public.gestion_locales_facturas
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN solicitud text CHECK (solicitud IN ('correccion', 'anulacion')),
  ADD CONSTRAINT gestion_locales_facturas_estado_check CHECK (
    estado = 'registrada' OR (estado = 'anulada' AND solicitud IS NULL)
  );

ALTER TABLE public.gestion_locales_factura_events
  DROP CONSTRAINT gestion_locales_factura_events_factura_id_key,
  DROP CONSTRAINT gestion_locales_factura_events_event_type_check,
  ADD COLUMN reason text,
  ADD COLUMN previous_snapshot jsonb,
  ADD COLUMN period_override boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT gestion_locales_factura_event_transition_check CHECK (
    (event_type = 'created' AND reason IS NULL AND previous_snapshot IS NULL AND NOT period_override)
    OR (event_type IN ('solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar')
      AND reason IS NOT NULL AND previous_snapshot IS NOT NULL AND char_length(reason) <= 500 AND reason ~ '[^[:space:]]')
  );

CREATE INDEX gestion_locales_factura_events_history_idx
ON public.gestion_locales_factura_events (factura_id, created_at DESC, id DESC);

CREATE TABLE public.gestion_locales_periodos (
  periodo date PRIMARY KEY CHECK (isfinite(periodo) AND EXTRACT(DAY FROM periodo) = 1),
  cerrado boolean NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by text NOT NULL
);

CREATE TABLE public.gestion_locales_periodo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo date NOT NULL REFERENCES public.gestion_locales_periodos (periodo),
  previo_cerrado boolean NOT NULL,
  cerrado boolean NOT NULL,
  actor text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (previo_cerrado <> cerrado AND char_length(reason) <= 500 AND reason ~ '[^[:space:]]')
);

ALTER TABLE public.gestion_locales_periodos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_periodo_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.gestion_locales_periodos, public.gestion_locales_periodo_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (periodo, cerrado, updated_at, updated_by) ON public.gestion_locales_periodos TO authenticated;
GRANT SELECT (id, periodo, previo_cerrado, cerrado, actor, reason, created_at)
  ON public.gestion_locales_periodo_events TO authenticated;
CREATE POLICY gestion_locales_periodos_read ON public.gestion_locales_periodos
  FOR SELECT TO authenticated USING (gestion_locales_private.factura_claims() ->> 'scope' = 'admin');
CREATE POLICY gestion_locales_periodo_events_read ON public.gestion_locales_periodo_events
  FOR SELECT TO authenticated USING (gestion_locales_private.factura_claims() ->> 'scope' = 'admin');

GRANT SELECT (revision, solicitud) ON public.gestion_locales_facturas TO authenticated;
GRANT SELECT (reason, previous_snapshot, period_override) ON public.gestion_locales_factura_events TO authenticated;

-- Facturas conserva FORCE RLS. El propietario puede ejecutar la transición
-- con los mismos claims que verificó PostgREST para la solicitud original.
CREATE POLICY gestion_locales_facturas_transition_read ON public.gestion_locales_facturas
  FOR SELECT TO CURRENT_USER USING (gestion_locales_private.facturas_may_access(branch));
CREATE POLICY gestion_locales_facturas_transition_update ON public.gestion_locales_facturas
  FOR UPDATE TO CURRENT_USER
  USING (gestion_locales_private.facturas_may_access(branch))
  WITH CHECK (gestion_locales_private.facturas_may_access(branch));

CREATE FUNCTION gestion_locales_private.factura_reason(input text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $$
DECLARE
  reason text := regexp_replace(input, '^[[:space:]]+|[[:space:]]+$', '', 'g');
BEGIN
  IF reason IS NULL OR char_length(reason) NOT BETWEEN 1 AND 500 OR reason !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'invalid_reason' USING ERRCODE = '22023';
  END IF;
  RETURN reason;
END;
$$;

CREATE FUNCTION gestion_locales_private.factura_period_closed(first_date date, second_date date)
RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  -- Bloquea el cambio de estado del período hasta terminar el registro.
  LOCK TABLE public.gestion_locales_periodos IN SHARE MODE;
  RETURN EXISTS (
    SELECT 1 FROM public.gestion_locales_periodos
    WHERE cerrado AND periodo IN (date_trunc('month', first_date::timestamp)::date,
      date_trunc('month', second_date::timestamp)::date)
  );
END;
$$;

CREATE FUNCTION gestion_locales_private.check_factura_creation_period()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF gestion_locales_private.factura_period_closed(NEW.fecha_emision, NULL) THEN
    RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER gestion_locales_facturas_check_period
BEFORE INSERT ON public.gestion_locales_facturas
FOR EACH ROW EXECUTE FUNCTION gestion_locales_private.check_factura_creation_period();

CREATE FUNCTION public.gestion_locales_periodo_cambiar(p_periodo date, p_cerrado boolean, p_motivo text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  reason text;
  was_closed boolean;
  changed_at timestamptz;
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_periodo IS NULL OR NOT isfinite(p_periodo) OR EXTRACT(DAY FROM p_periodo) <> 1 OR p_cerrado IS NULL THEN
    RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023';
  END IF;
  reason := gestion_locales_private.factura_reason(p_motivo);
  LOCK TABLE public.gestion_locales_periodos IN SHARE ROW EXCLUSIVE MODE;
  SELECT cerrado INTO was_closed FROM public.gestion_locales_periodos WHERE periodo = p_periodo;
  was_closed := COALESCE(was_closed, false);
  IF was_closed = p_cerrado THEN
    RETURN;
  END IF;

  changed_at := clock_timestamp();
  INSERT INTO public.gestion_locales_periodos (periodo, cerrado, updated_at, updated_by)
    VALUES (p_periodo, p_cerrado, changed_at, claims ->> 'actor')
    ON CONFLICT (periodo) DO UPDATE SET cerrado = EXCLUDED.cerrado,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  INSERT INTO public.gestion_locales_periodo_events (periodo, previo_cerrado, cerrado, actor, reason, created_at)
    VALUES (p_periodo, was_closed, p_cerrado, claims ->> 'actor', reason, changed_at);
END;
$$;

CREATE FUNCTION public.gestion_locales_factura_accion(
  p_id uuid, p_sucursal text, p_revision integer, p_accion text, p_motivo text,
  p_autorizar_periodo boolean, p_cambios jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  actor_scope text := claims ->> 'scope';
  is_request boolean;
  is_financial_change boolean;
  reason text;
  original public.gestion_locales_facturas%ROWTYPE;
  updated public.gestion_locales_facturas%ROWTYPE;
  next_state text;
  next_request text;
  target_emission date;
  touches_closed_period boolean := false;
  changed_at timestamptz;
BEGIN
  IF NOT gestion_locales_private.facturas_may_access(p_sucursal) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646
    OR p_accion IS NULL OR p_accion NOT IN ('solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  is_request := p_accion IN ('solicitar_correccion', 'solicitar_anulacion');
  is_financial_change := p_accion IN ('corregir', 'anular', 'restaurar');
  IF (is_request AND actor_scope IS DISTINCT FROM 'local')
    OR (NOT is_request AND actor_scope IS DISTINCT FROM 'admin')
    OR (is_request AND p_autorizar_periodo IS TRUE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  reason := gestion_locales_private.factura_reason(p_motivo);

  SELECT * INTO original FROM public.gestion_locales_facturas
    WHERE id = p_id AND branch = p_sucursal FOR UPDATE;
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

  IF p_accion = 'corregir' THEN
    IF jsonb_typeof(p_cambios) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_cambios -> 'fecha') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'fecha_emision') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'tipo') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'proveedor') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'total_factura') IS DISTINCT FROM 'number'
      OR p_cambios ->> 'fecha' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR p_cambios ->> 'fecha_emision' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR p_cambios ->> 'total_factura' !~ '^[0-9]{1,16}$'
      OR EXISTS (
        SELECT 1 FROM unnest(ARRAY['medio_pago', 'numero_cheque', 'informacion_pago', 'numero_factura']) AS keys(key)
        WHERE COALESCE(jsonb_typeof(p_cambios -> keys.key), 'null') NOT IN ('null', 'string')
      ) THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END IF;
    target_emission := (p_cambios ->> 'fecha_emision')::date;
  ELSE
    target_emission := original.fecha_emision;
  END IF;

  IF is_financial_change THEN
    touches_closed_period := gestion_locales_private.factura_period_closed(original.fecha_emision, target_emission);
    IF touches_closed_period AND p_autorizar_periodo IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
    END IF;
  END IF;

  next_state := CASE WHEN p_accion = 'anular' THEN 'anulada'
    WHEN p_accion = 'restaurar' THEN 'registrada' ELSE original.estado END;
  next_request := CASE p_accion WHEN 'solicitar_correccion' THEN 'correccion'
    WHEN 'solicitar_anulacion' THEN 'anulacion' ELSE NULL END;
  changed_at := clock_timestamp();
  IF p_accion = 'corregir' THEN
    UPDATE public.gestion_locales_facturas SET
      revision = p_revision + 1, solicitud = next_request, updated_at = changed_at,
      fecha = (p_cambios ->> 'fecha')::date,
      fecha_emision = target_emission,
      tipo = p_cambios ->> 'tipo',
      proveedor = p_cambios ->> 'proveedor',
      total_factura = (p_cambios ->> 'total_factura')::bigint,
      numero_factura = p_cambios ->> 'numero_factura',
      medio_pago = p_cambios ->> 'medio_pago',
      numero_cheque = p_cambios ->> 'numero_cheque',
      informacion_pago = p_cambios ->> 'informacion_pago'
    WHERE id = p_id AND branch = p_sucursal RETURNING * INTO STRICT updated;
  ELSE
    UPDATE public.gestion_locales_facturas SET
      revision = p_revision + 1, solicitud = next_request, estado = next_state, updated_at = changed_at
    WHERE id = p_id AND branch = p_sucursal RETURNING * INTO STRICT updated;
  END IF;
  INSERT INTO public.gestion_locales_factura_events (
    factura_id, branch, event_type, actor, reason, previous_snapshot, snapshot, created_at, period_override
  )
  VALUES (p_id, p_sucursal, p_accion, claims ->> 'actor', reason, to_jsonb(original), to_jsonb(updated), changed_at, touches_closed_period);
END;
$$;

REVOKE ALL ON FUNCTION gestion_locales_private.factura_reason(text),
  gestion_locales_private.factura_period_closed(date, date),
  gestion_locales_private.check_factura_creation_period(),
  public.gestion_locales_periodo_cambiar(date, boolean, text),
  public.gestion_locales_factura_accion(uuid, text, integer, text, text, boolean, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.gestion_locales_periodo_cambiar(date, boolean, text),
  public.gestion_locales_factura_accion(uuid, text, integer, text, text, boolean, jsonb)
  TO authenticated;
