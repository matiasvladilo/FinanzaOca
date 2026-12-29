-- supabase/migrations/20261229121000_gestion_locales_gastos_fijos_catalogo_historial.sql

-- 1. Catálogo de categorías de gasto fijo (120 caracteres, desactivable).
ALTER TABLE public.gestion_locales_catalogos
  DROP CONSTRAINT gestion_locales_catalogos_catalogo_check,
  ADD CONSTRAINT gestion_locales_catalogos_catalogo_check CHECK (catalogo IN
    ('proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma', 'categoria_gasto_fijo')),
  -- El CHECK original de «valor» mira dos columnas, así que Postgres lo llamó
  -- «gestion_locales_catalogos_check».
  DROP CONSTRAINT gestion_locales_catalogos_check,
  ADD CONSTRAINT gestion_locales_catalogos_valor_check CHECK (
    valor ~ '[^[:space:]]'
    AND char_length(valor) <= CASE WHEN catalogo IN ('tipo_merma', 'categoria_gasto_fijo') THEN 120 ELSE 240 END
  ),
  DROP CONSTRAINT gestion_locales_catalogos_estado_check,
  ADD CONSTRAINT gestion_locales_catalogos_estado_check
    CHECK (estado IN ('pendiente', 'aprobado', 'descartado')
      OR (estado = 'inactivo' AND catalogo IN ('proveedor', 'producto_merma', 'categoria_gasto_fijo')));

-- Igual que en 20261214164000, con el catálogo nuevo en el límite y en la lista.
CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_guardar(
  p_catalogo text, p_valor text, p_motivo text, p_id uuid, p_revision integer,
  p_tipo uuid, p_cambiar_tipo boolean
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  limpio text := btrim(regexp_replace(COALESCE(p_valor, ''), '[[:space:]]+', ' ', 'g'));
  limite integer := CASE WHEN p_catalogo IN ('tipo_merma', 'categoria_gasto_fijo') THEN 120 ELSE 240 END;
  motivo text := btrim(regexp_replace(COALESCE(p_motivo, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  original public.gestion_locales_catalogos%ROWTYPE;
  guardado public.gestion_locales_catalogos%ROWTYPE;
  alias_previo public.gestion_locales_catalogos%ROWTYPE;
  nuevo_tipo uuid;
  cambio timestamptz := clock_timestamp();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_catalogo IS NULL OR p_catalogo NOT IN ('proveedor', 'tipo_merma', 'producto_merma', 'persona_retiro', 'categoria_gasto_fijo')
    OR limpio = '' OR limpio ~ '[[:cntrl:]]' OR char_length(limpio) > limite
    OR motivo = '' OR char_length(motivo) > 500
    OR (p_id IS NULL AND p_revision IS NOT NULL)
    OR (p_id IS NOT NULL AND (p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646))
    OR p_cambiar_tipo IS NULL OR (p_cambiar_tipo AND p_catalogo <> 'producto_merma')
    OR (NOT p_cambiar_tipo AND p_tipo IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  -- Bloquea primero el tipo: las fusiones también toman el tipo de origen
  -- antes de mover sus productos. La relación nunca apunta a un tipo inválido.
  IF p_cambiar_tipo AND p_tipo IS NOT NULL THEN
    PERFORM id FROM public.gestion_locales_catalogos
    WHERE id = p_tipo AND catalogo = 'tipo_merma' AND estado = 'aprobado'
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.gestion_locales_catalogos
      (catalogo, valor, estado, pertenece_a, created_by, created_at, updated_at)
    VALUES (p_catalogo, limpio, 'aprobado', p_tipo, claims ->> 'actor', cambio, cambio)
    RETURNING * INTO STRICT guardado;
  ELSE
    SELECT * INTO original FROM public.gestion_locales_catalogos
    WHERE id = p_id AND catalogo = p_catalogo FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
    END IF;
    IF original.revision <> p_revision THEN
      RAISE EXCEPTION 'stale' USING ERRCODE = 'P0001';
    END IF;
    IF original.estado = 'descartado' THEN
      RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
    END IF;
    nuevo_tipo := CASE WHEN p_cambiar_tipo THEN p_tipo ELSE original.pertenece_a END;
    IF original.valor = limpio AND original.pertenece_a IS NOT DISTINCT FROM nuevo_tipo THEN
      RETURN original.id;
    END IF;

    SELECT * INTO alias_previo
    FROM public.gestion_locales_catalogos
    WHERE catalogo = original.catalogo
      AND estado = 'descartado' AND fusionado_en = original.id
      AND lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g'))) = lower(limpio)
    FOR UPDATE;

    IF alias_previo.id IS NOT NULL THEN
      -- Libera el nombre dentro de la transacción. El índice único verifica
      -- cada UPDATE y las filas conservan sus IDs y eventos.
      UPDATE public.gestion_locales_catalogos
      SET valor = '__alias_' || gen_random_uuid()::text
      WHERE id = alias_previo.id;
    END IF;

    UPDATE public.gestion_locales_catalogos
    SET valor = limpio, pertenece_a = nuevo_tipo, revision = original.revision + 1, updated_at = cambio
    WHERE id = original.id
    RETURNING * INTO STRICT guardado;

    IF alias_previo.id IS NOT NULL THEN
      UPDATE public.gestion_locales_catalogos
      SET valor = original.valor, revision = alias_previo.revision + 1, updated_at = cambio
      WHERE id = alias_previo.id;

      INSERT INTO public.gestion_locales_catalogo_events
        (catalogo_id, previo_estado, estado, destino, pertenece_a, actor, reason, created_at, valor_anterior, valor_nuevo)
      VALUES (alias_previo.id, 'descartado', 'descartado', original.id, alias_previo.pertenece_a,
              claims ->> 'actor', 'Actualización de alias', cambio, alias_previo.valor, original.valor);
    ELSIF original.estado IN ('aprobado', 'inactivo')
      AND lower(btrim(regexp_replace(original.valor, '[[:space:]]+', ' ', 'g'))) <> lower(limpio) THEN
      INSERT INTO public.gestion_locales_catalogos
        (catalogo, valor, estado, fusionado_en, created_by, created_at, updated_at)
      VALUES (original.catalogo, original.valor, 'descartado', original.id, claims ->> 'actor', cambio, cambio);
    END IF;
  END IF;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, destino, pertenece_a, actor, reason, created_at, valor_anterior, valor_nuevo)
  VALUES (guardado.id, COALESCE(original.estado, 'nuevo'), guardado.estado, NULL,
          guardado.pertenece_a, claims ->> 'actor', motivo, cambio, original.valor, guardado.valor);
  RETURN guardado.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_disponibilidad(
  p_id uuid, p_revision integer, p_activo boolean
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  original public.gestion_locales_catalogos%ROWTYPE;
  siguiente text := CASE WHEN p_activo THEN 'aprobado' ELSE 'inactivo' END;
  cambio timestamptz := now();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision < 1 OR p_activo IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO original FROM public.gestion_locales_catalogos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF original.revision <> p_revision THEN
    RAISE EXCEPTION 'stale' USING ERRCODE = 'P0001';
  END IF;
  IF original.catalogo NOT IN ('proveedor', 'producto_merma', 'categoria_gasto_fijo')
    OR original.estado <> (CASE WHEN p_activo THEN 'inactivo' ELSE 'aprobado' END)
  THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.gestion_locales_catalogos
  SET estado = siguiente, revision = revision + 1, updated_at = cambio
  WHERE id = p_id;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, pertenece_a, actor, reason, created_at)
  VALUES (p_id, original.estado, siguiente, original.pertenece_a, claims ->> 'actor',
    CASE WHEN p_activo THEN 'Reactivación de catálogo' ELSE 'Desactivación de catálogo' END, cambio);
END;
$$;

-- Las categorías de gasto fijo son solo de administración, también para leer y
-- proponer. Los demás catálogos conservan sus permisos.
ALTER POLICY gestion_locales_catalogos_read ON public.gestion_locales_catalogos
  USING (
    gestion_locales_private.factura_claims() IS NOT NULL AND eliminado_en IS NULL
    AND (catalogo <> 'categoria_gasto_fijo' OR gestion_locales_private.factura_claims() ->> 'scope' = 'admin')
  );

-- SECURITY DEFINER: mira el catálogo de la entrada sin la RLS de lectura, para
-- no esconder los eventos de entradas eliminadas de otros catálogos.
CREATE FUNCTION gestion_locales_private.catalogo_evento_visible(p_catalogo_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT COALESCE(gestion_locales_private.factura_claims() ->> 'scope' = 'admin', false)
    OR NOT EXISTS (
      SELECT 1 FROM public.gestion_locales_catalogos
      WHERE id = p_catalogo_id AND catalogo = 'categoria_gasto_fijo'
    )
$$;
REVOKE ALL ON FUNCTION gestion_locales_private.catalogo_evento_visible(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gestion_locales_private.catalogo_evento_visible(uuid)
  TO authenticated;

ALTER POLICY gestion_locales_catalogo_events_read ON public.gestion_locales_catalogo_events
  USING (
    gestion_locales_private.factura_claims() IS NOT NULL
    AND gestion_locales_private.catalogo_evento_visible(catalogo_id)
  );

-- Igual que en 20261128120000, salvo el rechazo de categorías sin ser admin.
CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_crear(p_catalogo text, p_valor text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  limpio text := btrim(regexp_replace(COALESCE(p_valor, ''), '[[:space:]]+', ' ', 'g'));
  nuevo uuid;
BEGIN
  IF claims IS NULL
    OR (p_catalogo = 'categoria_gasto_fijo' AND claims ->> 'scope' IS DISTINCT FROM 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.gestion_locales_catalogos (catalogo, valor, created_by)
    VALUES (p_catalogo, limpio, claims ->> 'actor')
    RETURNING id INTO nuevo;
  RETURN nuevo;
END;
$$;

-- 2. Registrar la categoría usada al guardar: nueva → aprobada; pendiente → aprobada.
CREATE OR REPLACE FUNCTION gestion_locales_private.gasto_fijo_categoria_registrar(p_valor text, p_actor text, p_cuando timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  clave text := lower(btrim(regexp_replace(p_valor, '[[:space:]]+', ' ', 'g')));
  existente public.gestion_locales_catalogos%ROWTYPE;
BEGIN
  SELECT * INTO existente FROM public.gestion_locales_catalogos
  WHERE catalogo = 'categoria_gasto_fijo' AND eliminado_en IS NULL
    AND lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g'))) = clave
  FOR UPDATE;
  IF FOUND THEN
    IF existente.estado = 'pendiente' THEN
      UPDATE public.gestion_locales_catalogos
      SET estado = 'aprobado', revision = revision + 1, updated_at = p_cuando
      WHERE id = existente.id;
      INSERT INTO public.gestion_locales_catalogo_events
        (catalogo_id, previo_estado, estado, pertenece_a, actor, reason, created_at)
      VALUES (existente.id, 'pendiente', 'aprobado', NULL, p_actor, 'Aprobada al registrar un gasto fijo', p_cuando);
    END IF;
    RETURN;
  END IF;
  BEGIN
    INSERT INTO public.gestion_locales_catalogos (catalogo, valor, estado, created_by, created_at, updated_at)
    VALUES ('categoria_gasto_fijo', btrim(regexp_replace(p_valor, '[[:space:]]+', ' ', 'g')), 'aprobado', p_actor, p_cuando, p_cuando);
  EXCEPTION WHEN unique_violation THEN
    NULL; -- otra transacción la creó al mismo tiempo
  END;
END;
$$;
REVOKE ALL ON FUNCTION gestion_locales_private.gasto_fijo_categoria_registrar(text, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Semilla con las categorías de la pestaña CONFG de «Gastos.Fijos».
INSERT INTO public.gestion_locales_catalogos (catalogo, valor, estado, created_by, created_at, updated_at)
SELECT 'categoria_gasto_fijo', valor, 'aprobado', 'semilla-confg', now(), now()
FROM unnest(ARRAY[
  'SUELDOS', 'ARRIENDO', 'ENEL', 'A.ANDINA', 'INTERNET', 'LEYES SOCIALES', 'CREDITO.BC', 'SEGURO AUTO',
  'IMPUESTOS', 'BSALE', 'CONTADORA', 'Otros', 'PARCELA', 'HORNO', 'VERISURE', 'DESRRATIZACION', 'DEV',
  'GEOVICTORIA', 'LIMPIEZA PARCELA', 'ELECTRICO', 'PROTECCION BANCARIA', 'RETIROS FEÑA', 'RETIROS',
  'TARJETA LIDER', 'TARJETA CREDITO', 'PC MATI', 'FINIQUITO', 'COMPRA BEBIDAS', 'PATENTE AUTO', 'ABOGADO',
  'HERMOSILLA', 'FERMENTADORA', 'PANSERVICE', 'REBANADORA', 'LUMINARIA', 'MICHEL TECHO', 'VACACIONES FRANY',
  'BASUALTO', 'NIKO', 'MAQUINA BATIDORA', 'POZO PARCELA', 'CAFETERA MARLEY', 'MANTECION AUTO ELECTRICO',
  'CERCADO PARCELA', 'ESCOMBRO', 'NOTARIO', 'PALOMAS', 'SEGURO BANCO', 'PRESTAMO'
]) AS semilla(valor)
WHERE NOT EXISTS (
  SELECT 1 FROM public.gestion_locales_catalogos c
  WHERE c.catalogo = 'categoria_gasto_fijo' AND c.eliminado_en IS NULL
    AND lower(btrim(regexp_replace(c.valor, '[[:space:]]+', ' ', 'g'))) = lower(semilla.valor)
);

-- 4. Importación única desde la planilla. Solo el dueño de la migración la ejecuta.
CREATE FUNCTION gestion_locales_private.gastos_fijos_importar(p_filas jsonb, p_actor text)
RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  fila jsonb;
  insertadas integer := 0;
  creado timestamptz := clock_timestamp();
  gasto public.gestion_locales_gastos_fijos%ROWTYPE;
  categoria text;
BEGIN
  IF jsonb_typeof(p_filas) IS DISTINCT FROM 'array' OR p_actor IS NULL OR btrim(p_actor) = '' THEN
    RAISE EXCEPTION 'invalid_import' USING ERRCODE = '22023';
  END IF;
  FOR fila IN SELECT value FROM jsonb_array_elements(p_filas) LOOP
    categoria := btrim(regexp_replace(fila ->> 'categoria', '[[:space:]]+', ' ', 'g'));
    PERFORM gestion_locales_private.gasto_fijo_validar(
      categoria, (fila ->> 'monto')::bigint, (fila ->> 'anio')::integer, (fila ->> 'mes')::integer, NULL);
    -- request_id determinista: la misma fila de la planilla siempre cae en el mismo id.
    INSERT INTO public.gestion_locales_gastos_fijos
      (request_id, linea, destino, categoria, monto, anio, mes, origen, created_by, created_at, updated_at)
    VALUES (
      md5('gastos-fijos-importacion:' || (fila ->> 'clave'))::uuid, 1, fila ->> 'destino', categoria,
      (fila ->> 'monto')::bigint, (fila ->> 'anio')::integer, (fila ->> 'mes')::integer,
      'importacion', p_actor, creado, creado)
    ON CONFLICT (destino, request_id, linea) DO NOTHING
    RETURNING * INTO gasto;
    IF FOUND THEN
      insertadas := insertadas + 1;
      INSERT INTO public.gestion_locales_gasto_fijo_events (gasto_fijo_id, destino, event_type, actor, snapshot, created_at)
      VALUES (gasto.id, gasto.destino, 'importado', p_actor, to_jsonb(gasto), creado);
      PERFORM gestion_locales_private.gasto_fijo_categoria_registrar(categoria, p_actor, creado);
    END IF;
  END LOOP;
  RETURN insertadas;
END;
$$;
REVOKE ALL ON FUNCTION gestion_locales_private.gastos_fijos_importar(jsonb, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 5. Historial: sumar los eventos de gastos fijos. La vista es security_invoker,
--    así que la RLS de los eventos (solo admin) aplica también acá.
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
  UNION ALL
  SELECT e.id, 'gastos-fijos', e.gasto_fijo_id::text, e.destino, NULL,
    CASE e.event_type WHEN 'importado' THEN 'created' ELSE e.event_type END, e.actor, e.reason,
    CASE e.snapshot ->> 'estado' WHEN 'registrado' THEN 'registrada' WHEN 'anulado' THEN 'anulada' END,
    concat_ws(' · ', e.snapshot ->> 'categoria', concat(e.snapshot ->> 'anio', '-', lpad(e.snapshot ->> 'mes', 2, '0'))),
    e.previous_snapshot - ARRAY['id', 'request_id', 'linea', 'destino', 'revision', 'created_at', 'created_by', 'updated_at', 'periodo'],
    e.snapshot - ARRAY['id', 'request_id', 'linea', 'destino', 'revision', 'created_at', 'created_by', 'updated_at', 'periodo'],
    e.created_at
  FROM public.gestion_locales_gasto_fijo_events AS e
) AS eventos;
