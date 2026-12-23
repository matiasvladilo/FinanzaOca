-- Permite que una entrada vuelva a usar el nombre de uno de sus alias.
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
  alias_previo public.gestion_locales_catalogos%ROWTYPE;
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
