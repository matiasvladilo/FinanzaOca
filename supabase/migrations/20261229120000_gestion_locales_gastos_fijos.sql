-- supabase/migrations/20261229120000_gestion_locales_gastos_fijos.sql
-- Gastos fijos: solo administración. Las escrituras pasan por RPC que auditan.

CREATE TABLE public.gestion_locales_gastos_fijos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  linea integer NOT NULL CHECK (linea BETWEEN 1 AND 60),
  destino text NOT NULL CHECK (destino IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion', 'indirecto')),
  categoria text NOT NULL CHECK (categoria ~ '[^[:space:]]' AND char_length(categoria) <= 120),
  monto bigint NOT NULL CHECK (monto BETWEEN 1 AND 9007199254740991),
  anio integer NOT NULL CHECK (anio BETWEEN 2020 AND 2100),
  mes integer NOT NULL CHECK (mes BETWEEN 1 AND 12),
  periodo date GENERATED ALWAYS AS (make_date(anio, mes, 1)) STORED,
  nota text CHECK (nota IS NULL OR (nota ~ '[^[:space:]]' AND char_length(nota) <= 500)),
  estado text NOT NULL DEFAULT 'registrado' CHECK (estado IN ('registrado', 'anulado')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  origen text NOT NULL DEFAULT 'modulo' CHECK (origen IN ('modulo', 'importacion')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (destino, request_id, linea)
);

CREATE INDEX gestion_locales_gastos_fijos_periodo_idx
  ON public.gestion_locales_gastos_fijos (periodo DESC, destino, id);

CREATE TABLE public.gestion_locales_gasto_fijo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gasto_fijo_id uuid NOT NULL REFERENCES public.gestion_locales_gastos_fijos (id),
  destino text NOT NULL,
  event_type text NOT NULL,
  actor text NOT NULL,
  reason text,
  previous_snapshot jsonb,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (
    (event_type IN ('created', 'importado') AND reason IS NULL AND previous_snapshot IS NULL)
    OR (
      event_type IN ('corregir', 'anular', 'restaurar')
      AND reason IS NOT NULL AND reason ~ '[^[:space:]]' AND char_length(reason) <= 500
      AND previous_snapshot IS NOT NULL
    )
  )
);

CREATE INDEX gestion_locales_gasto_fijo_events_registro_idx
  ON public.gestion_locales_gasto_fijo_events (gasto_fijo_id, created_at DESC);
CREATE INDEX gestion_locales_gasto_fijo_events_history_idx
  ON public.gestion_locales_gasto_fijo_events (created_at DESC, id DESC);

-- Actor solo si el token es de un administrador del módulo.
CREATE FUNCTION gestion_locales_private.gasto_fijo_admin()
RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT claims ->> 'actor'
  FROM (SELECT gestion_locales_private.factura_claims() AS claims) AS request
  WHERE claims ->> 'scope' = 'admin'
$$;

-- Lectura: admin, o el token de servicio de informes (solo gastos registrados,
-- ver la política). Ese propósito no pasa factura_claims(), así que no abre
-- ninguna otra tabla del módulo.
CREATE FUNCTION gestion_locales_private.gasto_fijo_lector()
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT gestion_locales_private.gasto_fijo_admin() IS NOT NULL
    OR COALESCE((
      SELECT claims ->> 'role' = 'authenticated'
        AND claims #>> '{finanza_oca,purpose}' = 'gestion-locales-gasto-fijo-lectura'
      FROM (SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb AS claims) AS request
    ), false)
$$;

-- Sin FORCE: los RPC SECURITY DEFINER escriben como dueños de la tabla, y no hay
-- política de INSERT/UPDATE para nadie más (igual que Merma).
ALTER TABLE public.gestion_locales_gastos_fijos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_gasto_fijo_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY gestion_locales_gastos_fijos_read ON public.gestion_locales_gastos_fijos
  FOR SELECT TO authenticated USING (
    gestion_locales_private.gasto_fijo_admin() IS NOT NULL
    OR (estado = 'registrado' AND gestion_locales_private.gasto_fijo_lector())
  );
CREATE POLICY gestion_locales_gasto_fijo_events_read ON public.gestion_locales_gasto_fijo_events
  FOR SELECT TO authenticated USING (gestion_locales_private.gasto_fijo_admin() IS NOT NULL);

CREATE FUNCTION gestion_locales_private.gasto_fijo_validar(
  p_categoria text, p_monto bigint, p_anio integer, p_mes integer, p_nota text
)
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF p_categoria IS NULL OR p_categoria !~ '[^[:space:]]' OR char_length(p_categoria) > 120 OR p_categoria ~ '[[:cntrl:]]'
    OR p_monto IS NULL OR p_monto NOT BETWEEN 1 AND 9007199254740991
    OR p_anio IS NULL OR p_anio NOT BETWEEN 2020 AND 2100
    OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12
    OR (p_nota IS NOT NULL AND char_length(p_nota) > 500) THEN
    RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- La completa la migración del catálogo. Existe acá para que el RPC compile.
CREATE FUNCTION gestion_locales_private.gasto_fijo_categoria_registrar(p_valor text, p_actor text, p_cuando timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$ BEGIN END; $$;

CREATE FUNCTION public.gestion_locales_gastos_fijos_guardar(
  p_request_id uuid, p_destino text, p_anio integer, p_mes integer, p_lineas jsonb
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.gasto_fijo_admin();
  total integer;
  existentes integer;
  item jsonb;
  posicion bigint;
  categoria text;
  nota text;
  monto bigint;
  creado timestamptz;
  gasto public.gestion_locales_gastos_fijos%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_destino IS NULL
    OR p_destino NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion', 'indirecto')
    OR p_anio IS NULL OR p_anio NOT BETWEEN 2020 AND 2100 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12
    OR jsonb_typeof(p_lineas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
  END IF;
  total := jsonb_array_length(p_lineas);
  IF total NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gasto_fijo:' || p_destino || p_request_id::text, 0));
  SELECT count(*) INTO existentes FROM public.gestion_locales_gastos_fijos
  WHERE destino = p_destino AND request_id = p_request_id;
  IF existentes > 0 THEN
    -- Un reintento del mismo envío devuelve lo ya guardado; otro contenido con
    -- el mismo identificador es un error del cliente.
    -- Se compara con lo enviado originalmente (evento 'created'), no con la fila
    -- actual: una corrección posterior no convierte el reintento en otro envío.
    IF existentes <> total OR EXISTS (
      SELECT 1 FROM public.gestion_locales_gastos_fijos
      WHERE destino = p_destino AND request_id = p_request_id AND created_by <> actor
    ) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_lineas) WITH ORDINALITY AS enviada(valor, posicion_enviada)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.gestion_locales_gastos_fijos AS g
        JOIN public.gestion_locales_gasto_fijo_events AS e ON e.gasto_fijo_id = g.id AND e.event_type = 'created'
        WHERE g.destino = p_destino AND g.request_id = p_request_id AND g.linea = enviada.posicion_enviada
          AND e.snapshot ->> 'categoria' = btrim(regexp_replace(enviada.valor ->> 'categoria', '[[:space:]]+', ' ', 'g'))
          AND e.snapshot -> 'monto' = enviada.valor -> 'monto'
          AND e.snapshot ->> 'nota' IS NOT DISTINCT FROM NULLIF(btrim(COALESCE(enviada.valor ->> 'nota', '')), '')
          AND e.snapshot -> 'anio' = to_jsonb(p_anio)
          AND e.snapshot -> 'mes' = to_jsonb(p_mes)
      )
    ) THEN
      RAISE EXCEPTION 'duplicate_request' USING ERRCODE = '23505';
    END IF;
    RETURN existentes;
  END IF;

  creado := clock_timestamp();
  FOR item, posicion IN SELECT value, ordinality FROM jsonb_array_elements(p_lineas) WITH ORDINALITY LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR jsonb_typeof(item -> 'categoria') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item -> 'monto') IS DISTINCT FROM 'number'
      OR item ->> 'monto' !~ '^[0-9]{1,16}$'
      OR (item ? 'nota' AND jsonb_typeof(item -> 'nota') NOT IN ('string', 'null')) THEN
      RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
    END IF;
    categoria := btrim(regexp_replace(item ->> 'categoria', '[[:space:]]+', ' ', 'g'));
    nota := NULLIF(btrim(COALESCE(item ->> 'nota', '')), '');
    monto := (item ->> 'monto')::bigint;
    PERFORM gestion_locales_private.gasto_fijo_validar(categoria, monto, p_anio, p_mes, nota);

    INSERT INTO public.gestion_locales_gastos_fijos
      (request_id, linea, destino, categoria, monto, anio, mes, nota, created_by, created_at, updated_at)
    VALUES (p_request_id, posicion, p_destino, categoria, monto, p_anio, p_mes, nota, actor, creado, creado)
    RETURNING * INTO STRICT gasto;
    INSERT INTO public.gestion_locales_gasto_fijo_events (gasto_fijo_id, destino, event_type, actor, snapshot, created_at)
    VALUES (gasto.id, gasto.destino, 'created', actor, to_jsonb(gasto), creado);
    PERFORM gestion_locales_private.gasto_fijo_categoria_registrar(categoria, actor, creado);
  END LOOP;
  RETURN total;
END;
$$;

CREATE FUNCTION public.gestion_locales_gasto_fijo_accion(
  p_id uuid, p_revision integer, p_accion text, p_motivo text, p_cambios jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.gasto_fijo_admin();
  reason text;
  original public.gestion_locales_gastos_fijos%ROWTYPE;
  updated public.gestion_locales_gastos_fijos%ROWTYPE;
  -- Prefijo v_: sin él, «SET categoria = categoria» es ambiguo para PL/pgSQL.
  v_categoria text;
  v_monto bigint;
  v_anio integer;
  v_mes integer;
  v_nota text;
  cambio timestamptz;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646
    OR p_accion IS NULL OR p_accion NOT IN ('corregir', 'anular', 'restaurar') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  reason := gestion_locales_private.factura_reason(p_motivo);

  SELECT * INTO original FROM public.gestion_locales_gastos_fijos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF original.revision <> p_revision THEN
    RAISE EXCEPTION 'stale';
  END IF;
  IF (p_accion IN ('corregir', 'anular') AND original.estado <> 'registrado')
    OR (p_accion = 'restaurar' AND original.estado <> 'anulado') THEN
    RAISE EXCEPTION 'invalid_state';
  END IF;

  v_categoria := original.categoria;
  v_monto := original.monto;
  v_anio := original.anio;
  v_mes := original.mes;
  v_nota := original.nota;
  IF p_accion = 'corregir' THEN
    IF jsonb_typeof(p_cambios) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_cambios -> 'categoria') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'monto') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_cambios -> 'anio') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_cambios -> 'mes') IS DISTINCT FROM 'number'
      OR p_cambios ->> 'monto' !~ '^[0-9]{1,16}$'
      OR p_cambios ->> 'anio' !~ '^[0-9]{4}$' OR p_cambios ->> 'mes' !~ '^[0-9]{1,2}$'
      OR (p_cambios ? 'nota' AND jsonb_typeof(p_cambios -> 'nota') NOT IN ('string', 'null')) THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END IF;
    v_categoria := btrim(regexp_replace(p_cambios ->> 'categoria', '[[:space:]]+', ' ', 'g'));
    v_monto := (p_cambios ->> 'monto')::bigint;
    v_anio := (p_cambios ->> 'anio')::integer;
    v_mes := (p_cambios ->> 'mes')::integer;
    v_nota := NULLIF(btrim(COALESCE(p_cambios ->> 'nota', '')), '');
    PERFORM gestion_locales_private.gasto_fijo_validar(v_categoria, v_monto, v_anio, v_mes, v_nota);
  END IF;

  cambio := clock_timestamp();
  UPDATE public.gestion_locales_gastos_fijos
  SET categoria = v_categoria, monto = v_monto, anio = v_anio, mes = v_mes, nota = v_nota,
    estado = CASE p_accion WHEN 'anular' THEN 'anulado' WHEN 'restaurar' THEN 'registrado' ELSE original.estado END,
    revision = p_revision + 1, updated_at = cambio
  WHERE id = original.id
  RETURNING * INTO STRICT updated;

  INSERT INTO public.gestion_locales_gasto_fijo_events
    (gasto_fijo_id, destino, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  VALUES (original.id, original.destino, p_accion, actor, reason, to_jsonb(original), to_jsonb(updated), cambio);
  IF p_accion = 'corregir' THEN
    PERFORM gestion_locales_private.gasto_fijo_categoria_registrar(v_categoria, actor, cambio);
  END IF;
END;
$$;

-- Corre con los permisos del que consulta: la RLS de la tabla aplica igual.
CREATE FUNCTION public.gestion_locales_gastos_fijos_resumen(
  p_destino text DEFAULT NULL, p_desde date DEFAULT NULL, p_hasta date DEFAULT NULL, p_categoria text DEFAULT NULL
)
RETURNS TABLE (cantidad bigint, total numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  SELECT count(*), COALESCE(sum(monto), 0)
  FROM public.gestion_locales_gastos_fijos
  WHERE estado = 'registrado'
    AND (p_destino IS NULL OR destino = p_destino)
    AND (p_desde IS NULL OR periodo >= p_desde)
    AND (p_hasta IS NULL OR periodo <= p_hasta)
    AND (p_categoria IS NULL OR lower(categoria) = lower(btrim(regexp_replace(p_categoria, '[[:space:]]+', ' ', 'g'))))
$$;

REVOKE ALL ON TABLE public.gestion_locales_gastos_fijos, public.gestion_locales_gasto_fijo_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, request_id, linea, destino, categoria, monto, anio, mes, periodo, nota, estado, revision, origen, created_by, created_at, updated_at)
  ON public.gestion_locales_gastos_fijos TO authenticated;
GRANT SELECT (id, gasto_fijo_id, destino, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  ON public.gestion_locales_gasto_fijo_events TO authenticated;

REVOKE ALL ON FUNCTION gestion_locales_private.gasto_fijo_admin(), gestion_locales_private.gasto_fijo_lector(),
  gestion_locales_private.gasto_fijo_validar(text, bigint, integer, integer, text),
  gestion_locales_private.gasto_fijo_categoria_registrar(text, text, timestamptz),
  public.gestion_locales_gastos_fijos_guardar(uuid, text, integer, integer, jsonb),
  public.gestion_locales_gasto_fijo_accion(uuid, integer, text, text, jsonb),
  public.gestion_locales_gastos_fijos_resumen(text, date, date, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gestion_locales_private.gasto_fijo_admin(), gestion_locales_private.gasto_fijo_lector()
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestion_locales_gastos_fijos_guardar(uuid, text, integer, integer, jsonb),
  public.gestion_locales_gasto_fijo_accion(uuid, integer, text, text, jsonb),
  public.gestion_locales_gastos_fijos_resumen(text, date, date, text)
  TO authenticated;
