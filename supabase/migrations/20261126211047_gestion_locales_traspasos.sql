CREATE TABLE public.gestion_locales_traspasos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('factura', 'interno')),
  origen text NOT NULL CHECK (origen IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')),
  destino text NOT NULL CHECK (destino IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')),
  monto bigint NOT NULL CHECK (monto BETWEEN 1 AND 9007199254740991),
  fecha_imputacion date NOT NULL CHECK (fecha_imputacion BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  factura_id uuid REFERENCES public.gestion_locales_facturas (id),
  observacion text CHECK (char_length(observacion) <= 500),
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'confirmado', 'observado', 'cancelado')),
  created_by text NOT NULL,
  confirmed_by text,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  updated_at timestamptz NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  UNIQUE (origen, request_id),
  CHECK (origen <> destino),
  CHECK ((tipo = 'factura' AND factura_id IS NOT NULL)
    OR (tipo = 'interno' AND factura_id IS NULL AND observacion IS NOT NULL AND observacion ~ '[^[:space:]]')),
  CHECK ((confirmed_by IS NULL) = (confirmed_at IS NULL)),
  CHECK (estado = 'cancelado' OR (estado = 'confirmado') = (confirmed_at IS NOT NULL))
);

CREATE INDEX gestion_locales_traspasos_factura_idx
  ON public.gestion_locales_traspasos (factura_id) WHERE factura_id IS NOT NULL;
CREATE INDEX gestion_locales_traspasos_origen_idx
  ON public.gestion_locales_traspasos (origen, fecha_imputacion);
CREATE INDEX gestion_locales_traspasos_destino_idx
  ON public.gestion_locales_traspasos (destino, fecha_imputacion);

CREATE TABLE public.gestion_locales_traspaso_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  traspaso_id uuid NOT NULL REFERENCES public.gestion_locales_traspasos (id),
  origen text NOT NULL,
  destino text NOT NULL,
  event_type text NOT NULL,
  actor text NOT NULL,
  reason text,
  previous_snapshot jsonb,
  snapshot jsonb NOT NULL,
  period_override boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  CHECK (
    (event_type = 'created' AND reason IS NULL AND previous_snapshot IS NULL AND NOT period_override)
    OR (
      event_type IN ('confirmar', 'observar', 'reactivar', 'cancelar')
      AND reason IS NOT NULL AND char_length(reason) <= 500 AND reason ~ '[^[:space:]]'
      AND previous_snapshot IS NOT NULL AND (NOT period_override OR event_type IN ('confirmar', 'cancelar'))
    )
  )
);

CREATE INDEX gestion_locales_traspaso_events_history_idx
  ON public.gestion_locales_traspaso_events (traspaso_id, created_at DESC, id DESC);

ALTER TABLE public.gestion_locales_traspasos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_traspaso_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY gestion_locales_traspasos_read ON public.gestion_locales_traspasos
  FOR SELECT TO authenticated
  USING (gestion_locales_private.facturas_may_access(origen) OR gestion_locales_private.facturas_may_access(destino));

CREATE POLICY gestion_locales_traspaso_events_read ON public.gestion_locales_traspaso_events
  FOR SELECT TO authenticated
  USING (gestion_locales_private.facturas_may_access(origen) OR gestion_locales_private.facturas_may_access(destino));

CREATE VIEW public.gestion_locales_traspaso_ajustes
WITH (security_invoker = true, security_barrier = true) AS
SELECT traspaso.id AS traspaso_id, ajuste.sucursal, traspaso.fecha_imputacion, ajuste.monto_ajuste
FROM public.gestion_locales_traspasos AS traspaso
CROSS JOIN LATERAL (VALUES (traspaso.origen, -traspaso.monto), (traspaso.destino, traspaso.monto))
  AS ajuste (sucursal, monto_ajuste)
WHERE traspaso.estado = 'confirmado' AND gestion_locales_private.facturas_may_access(ajuste.sucursal);

CREATE VIEW public.gestion_locales_traspaso_resumen
WITH (security_invoker = true, security_barrier = true) AS
SELECT sucursal, date_trunc('month', fecha_imputacion::timestamp)::date AS periodo,
  COALESCE(sum(monto_ajuste) FILTER (WHERE monto_ajuste > 0), 0)::text AS recibidos,
  COALESCE(sum(-monto_ajuste) FILTER (WHERE monto_ajuste < 0), 0)::text AS enviados
FROM public.gestion_locales_traspaso_ajustes
GROUP BY sucursal, date_trunc('month', fecha_imputacion::timestamp)::date;

CREATE FUNCTION gestion_locales_private.traspaso_factura_reservado(p_factura_id uuid)
RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT COALESCE(sum(monto), 0)
  FROM public.gestion_locales_traspasos
  WHERE factura_id = p_factura_id AND estado IN ('pendiente', 'observado', 'confirmado')
$$;

CREATE FUNCTION gestion_locales_private.check_factura_traspaso_capacity()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  reservado numeric := gestion_locales_private.traspaso_factura_reservado(OLD.id);
BEGIN
  IF reservado > 0 AND (NEW.estado <> 'registrada' OR NEW.tipo <> 'GASTO'
    OR NEW.branch <> OLD.branch OR NEW.total_factura < reservado) THEN
    RAISE EXCEPTION 'invoice_capacity' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER gestion_locales_facturas_check_traspaso_capacity
BEFORE UPDATE OF estado, tipo, branch, total_factura ON public.gestion_locales_facturas
FOR EACH ROW
WHEN (OLD.estado IS DISTINCT FROM NEW.estado OR OLD.tipo IS DISTINCT FROM NEW.tipo
  OR OLD.branch IS DISTINCT FROM NEW.branch OR OLD.total_factura IS DISTINCT FROM NEW.total_factura)
EXECUTE FUNCTION gestion_locales_private.check_factura_traspaso_capacity();

CREATE FUNCTION public.gestion_locales_traspaso_crear(
  p_request_id uuid, p_tipo text, p_origen text, p_destino text, p_monto bigint,
  p_fecha_imputacion date, p_factura_id uuid, p_observacion text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.factura_claims() ->> 'actor';
  observation text := NULLIF(regexp_replace(p_observacion, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  invoice_total bigint;
  created_time timestamptz;
  transfer public.gestion_locales_traspasos%ROWTYPE;
BEGIN
  IF NOT gestion_locales_private.facturas_may_access(p_origen) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_tipo IS NULL OR p_tipo NOT IN ('factura', 'interno')
    OR p_origen IS NULL OR p_origen NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')
    OR p_destino IS NULL OR p_destino NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')
    OR p_origen = p_destino OR p_monto IS NULL OR p_monto NOT BETWEEN 1 AND 9007199254740991
    OR p_fecha_imputacion IS NULL OR p_fecha_imputacion NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
    OR (p_tipo = 'factura' AND p_factura_id IS NULL)
    OR (p_tipo = 'interno' AND (p_factura_id IS NOT NULL OR observation IS NULL))
    OR char_length(observation) > 500 THEN
    RAISE EXCEPTION 'invalid_transfer' USING ERRCODE = '22023';
  END IF;

  -- Los reintentos de la misma solicitud comparten el bloqueo, incluso sin factura.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_origen || p_request_id::text, 0));
  SELECT * INTO transfer
  FROM public.gestion_locales_traspasos WHERE origen = p_origen AND request_id = p_request_id;
  IF FOUND THEN
    IF (transfer.tipo, transfer.destino, transfer.monto, transfer.fecha_imputacion, transfer.factura_id,
      transfer.observacion, transfer.created_by)
      IS DISTINCT FROM (p_tipo, p_destino, p_monto, p_fecha_imputacion, p_factura_id, observation, actor) THEN
      RAISE EXCEPTION 'duplicate_request' USING ERRCODE = '23505';
    END IF;

    RETURN transfer.id;
  END IF;

  IF p_tipo = 'factura' THEN
    SELECT total_factura INTO invoice_total FROM public.gestion_locales_facturas
    WHERE id = p_factura_id AND branch = p_origen AND tipo = 'GASTO' AND estado = 'registrada'
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_invoice' USING ERRCODE = '22023';
    END IF;
    IF gestion_locales_private.traspaso_factura_reservado(p_factura_id) + p_monto > invoice_total THEN
      RAISE EXCEPTION 'invoice_capacity' USING ERRCODE = 'P0001';
    END IF;

    -- Cambia la versión MVCC para que una transacción REPEATABLE READ con una
    -- vista anterior aborte en el bloqueo. No cambia los datos de la factura.
    UPDATE public.gestion_locales_facturas SET revision = revision WHERE id = p_factura_id;
  END IF;

  created_time := clock_timestamp();
  INSERT INTO public.gestion_locales_traspasos (
    request_id, tipo, origen, destino, monto, fecha_imputacion, factura_id, observacion,
    created_by, created_at, updated_at
  )
  VALUES (p_request_id, p_tipo, p_origen, p_destino, p_monto, p_fecha_imputacion, p_factura_id,
    observation, actor, created_time, created_time)
  RETURNING * INTO STRICT transfer;

  INSERT INTO public.gestion_locales_traspaso_events (
    traspaso_id, origen, destino, event_type, actor, snapshot, created_at
  )
  VALUES (transfer.id, transfer.origen, transfer.destino, 'created', actor, to_jsonb(transfer), created_time);
  RETURN transfer.id;
END;
$$;

CREATE FUNCTION public.gestion_locales_traspaso_accion(
  p_id uuid, p_revision integer, p_accion text, p_motivo text, p_autorizar_periodo boolean
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  is_admin boolean := claims ->> 'scope' = 'admin';
  actor_branch text := claims ->> 'branch';
  actor text := claims ->> 'actor';
  reason text;
  original public.gestion_locales_traspasos%ROWTYPE;
  updated public.gestion_locales_traspasos%ROWTYPE;
  next_state text;
  touches_closed_period boolean := false;
  changed_at timestamptz;
BEGIN
  IF NOT COALESCE(is_admin OR (
    claims ->> 'scope' = 'local' AND actor_branch IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion')
  ), false) OR (NOT is_admin AND p_autorizar_periodo IS TRUE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646
    OR p_accion IS NULL OR p_accion NOT IN ('confirmar', 'observar', 'reactivar', 'cancelar') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO original FROM public.gestion_locales_traspasos
  WHERE id = p_id AND (is_admin OR actor_branch IN (origen, destino))
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT is_admin AND (
    (p_accion = 'confirmar' AND actor_branch <> original.destino)
    OR (p_accion = 'reactivar' AND actor_branch <> original.origen)
    OR p_accion = 'cancelar'
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF original.revision <> p_revision THEN
    RAISE EXCEPTION 'stale' USING ERRCODE = 'P0001';
  END IF;
  IF (p_accion IN ('confirmar', 'observar') AND original.estado <> 'pendiente')
    OR (p_accion = 'reactivar' AND original.estado <> 'observado')
    OR (p_accion = 'cancelar' AND original.estado = 'cancelado') THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;
  reason := gestion_locales_private.factura_reason(p_motivo);
  IF p_accion = 'confirmar' OR (p_accion = 'cancelar' AND original.estado = 'confirmado') THEN
    touches_closed_period := gestion_locales_private.factura_period_closed(original.fecha_imputacion, NULL);
    IF touches_closed_period AND (NOT is_admin OR p_autorizar_periodo IS DISTINCT FROM true) THEN
      RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
    END IF;
  END IF;

  next_state := CASE p_accion
    WHEN 'confirmar' THEN 'confirmado'
    WHEN 'observar' THEN 'observado'
    WHEN 'reactivar' THEN 'pendiente'
    WHEN 'cancelar' THEN 'cancelado'
  END;
  changed_at := clock_timestamp();
  UPDATE public.gestion_locales_traspasos
  SET estado = next_state, updated_at = changed_at, revision = original.revision + 1,
    confirmed_by = CASE WHEN p_accion = 'confirmar' THEN actor ELSE original.confirmed_by END,
    confirmed_at = CASE WHEN p_accion = 'confirmar' THEN changed_at ELSE original.confirmed_at END
  WHERE id = p_id RETURNING * INTO STRICT updated;

  INSERT INTO public.gestion_locales_traspaso_events (
    traspaso_id, origen, destino, event_type, actor, reason, previous_snapshot, snapshot, period_override, created_at
  )
  VALUES (p_id, original.origen, original.destino, p_accion, actor, reason, to_jsonb(original),
    to_jsonb(updated), touches_closed_period, changed_at);
END;
$$;

REVOKE ALL ON TABLE public.gestion_locales_traspasos, public.gestion_locales_traspaso_events,
  public.gestion_locales_traspaso_ajustes, public.gestion_locales_traspaso_resumen
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (
  id, request_id, tipo, origen, destino, monto, fecha_imputacion, factura_id, observacion,
  estado, created_by, confirmed_by, created_at, confirmed_at, updated_at, revision
) ON public.gestion_locales_traspasos TO authenticated;

GRANT SELECT (
  id, traspaso_id, origen, destino, event_type, actor, reason, previous_snapshot, snapshot, period_override, created_at
) ON public.gestion_locales_traspaso_events TO authenticated;

GRANT SELECT (traspaso_id, sucursal, fecha_imputacion, monto_ajuste)
  ON public.gestion_locales_traspaso_ajustes TO authenticated;

GRANT SELECT (sucursal, periodo, recibidos, enviados)
  ON public.gestion_locales_traspaso_resumen TO authenticated;

REVOKE ALL ON FUNCTION gestion_locales_private.traspaso_factura_reservado(uuid),
  gestion_locales_private.check_factura_traspaso_capacity(),
  public.gestion_locales_traspaso_crear(uuid, text, text, text, bigint, date, uuid, text),
  public.gestion_locales_traspaso_accion(uuid, integer, text, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.gestion_locales_traspaso_crear(uuid, text, text, text, bigint, date, uuid, text),
  public.gestion_locales_traspaso_accion(uuid, integer, text, text, boolean)
  TO authenticated;
