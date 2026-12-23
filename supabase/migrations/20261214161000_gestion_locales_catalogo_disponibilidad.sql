ALTER TABLE public.gestion_locales_catalogos
  DROP CONSTRAINT gestion_locales_catalogos_estado_check,
  ADD CONSTRAINT gestion_locales_catalogos_estado_check
    CHECK (estado IN ('pendiente', 'aprobado', 'descartado')
      OR (estado = 'inactivo' AND catalogo IN ('proveedor', 'producto_merma')));

CREATE FUNCTION public.gestion_locales_catalogo_disponibilidad(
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
  IF original.catalogo NOT IN ('proveedor', 'producto_merma')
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

REVOKE ALL ON FUNCTION public.gestion_locales_catalogo_disponibilidad(uuid, integer, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestion_locales_catalogo_disponibilidad(uuid, integer, boolean)
  TO authenticated;

-- Una entrada inactiva se reactiva por disponibilidad, con su revisión.
CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_resolver(
  p_id uuid, p_estado text, p_destino uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  previo text;
  catalogo_origen text;
  catalogo_destino text;
  estado_destino text;
  motivo text := btrim(COALESCE(p_motivo, ''));
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_estado NOT IN ('aprobado', 'descartado') OR motivo = '' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT estado, catalogo INTO previo, catalogo_origen
  FROM public.gestion_locales_catalogos WHERE id = p_id FOR UPDATE;
  IF previo IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF previo = 'inactivo' THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;

  IF p_destino IS NOT NULL THEN
    -- Fusionar entre catálogos distintos mezclaría un proveedor con un tipo
    -- de merma: el destino tiene que ser del mismo catálogo.
    SELECT catalogo, estado INTO catalogo_destino, estado_destino
    FROM public.gestion_locales_catalogos WHERE id = p_destino;
    IF catalogo_destino IS DISTINCT FROM catalogo_origen OR estado_destino = 'inactivo' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
    IF p_estado <> 'descartado' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF catalogo_origen = 'tipo_merma' AND p_estado = 'descartado' THEN
    IF p_destino IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.gestion_locales_catalogos WHERE pertenece_a = p_id) THEN
        RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
      END IF;
    ELSE
      -- Los eventos se anotan antes del UPDATE, mientras todavía se puede
      -- saber qué productos colgaban de este tipo.
      INSERT INTO public.gestion_locales_catalogo_events
        (catalogo_id, previo_estado, estado, destino, pertenece_a, actor, reason, created_at)
      SELECT id, estado, estado, NULL, p_destino, claims ->> 'actor',
             'Arrastrado por la fusión de su tipo. ' || motivo, now()
      FROM public.gestion_locales_catalogos WHERE pertenece_a = p_id;

      UPDATE public.gestion_locales_catalogos
      SET pertenece_a = p_destino, revision = revision + 1, updated_at = now()
      WHERE pertenece_a = p_id;
    END IF;
  END IF;

  UPDATE public.gestion_locales_catalogos
  SET estado = p_estado, fusionado_en = p_destino,
      revision = revision + 1, updated_at = now()
  WHERE id = p_id;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, destino, actor, reason, created_at)
    VALUES (p_id, previo, p_estado, p_destino, claims ->> 'actor', motivo, now());
END;
$$;

-- La edición preserva los alias de las entradas inactivas.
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
  limite integer := CASE WHEN p_catalogo = 'tipo_merma' THEN 120 ELSE 240 END;
  motivo text := btrim(regexp_replace(COALESCE(p_motivo, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  original public.gestion_locales_catalogos%ROWTYPE;
  guardado public.gestion_locales_catalogos%ROWTYPE;
  nuevo_tipo uuid;
  cambio timestamptz := clock_timestamp();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_catalogo IS NULL OR p_catalogo NOT IN ('proveedor', 'tipo_merma', 'producto_merma', 'persona_retiro')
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

    UPDATE public.gestion_locales_catalogos
    SET valor = limpio, pertenece_a = nuevo_tipo, revision = original.revision + 1, updated_at = cambio
    WHERE id = original.id
    RETURNING * INTO STRICT guardado;

    -- El nombre anterior sigue resolviendo al mismo ID cuando cambia su
    -- clave. Es el mismo mecanismo de alias que ya usan los tipos fusionados.
    IF original.estado IN ('aprobado', 'inactivo')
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
