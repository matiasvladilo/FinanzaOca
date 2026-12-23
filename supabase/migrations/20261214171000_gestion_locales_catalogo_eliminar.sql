ALTER TABLE public.gestion_locales_catalogos
  ADD COLUMN eliminado_en timestamptz,
  ADD CONSTRAINT catalogos_eliminado_descartado CHECK (eliminado_en IS NULL OR estado = 'descartado');

DROP INDEX public.gestion_locales_catalogos_valor_idx;
CREATE UNIQUE INDEX gestion_locales_catalogos_valor_idx
  ON public.gestion_locales_catalogos (
    catalogo, lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g')))
  )
  WHERE eliminado_en IS NULL;

ALTER POLICY gestion_locales_catalogos_read ON public.gestion_locales_catalogos
  USING (gestion_locales_private.factura_claims() IS NOT NULL AND eliminado_en IS NULL);

CREATE FUNCTION public.gestion_locales_catalogo_eliminar(p_id uuid, p_revision integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  entrada public.gestion_locales_catalogos%ROWTYPE;
  cambio timestamptz := clock_timestamp();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO entrada FROM public.gestion_locales_catalogos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF entrada.eliminado_en IS NOT NULL THEN
    RETURN;
  END IF;
  IF entrada.revision <> p_revision THEN
    RAISE EXCEPTION 'stale' USING ERRCODE = 'P0001';
  END IF;
  IF entrada.estado = 'descartado' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.gestion_locales_catalogos
    WHERE pertenece_a = p_id AND eliminado_en IS NULL
  ) THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;

  -- Se retiran también los alias, liberando sus nombres y conservando sus IDs
  -- y eventos. Facturas y mermas guardan su propio texto.
  WITH RECURSIVE retiradas(id, estado) AS (
    SELECT entrada.id, entrada.estado
    UNION
    SELECT c.id, c.estado FROM public.gestion_locales_catalogos c
    JOIN retiradas r ON c.fusionado_en = r.id
    WHERE c.eliminado_en IS NULL
  ), eliminadas AS (
    UPDATE public.gestion_locales_catalogos c
    SET eliminado_en = cambio, estado = 'descartado', updated_at = cambio, revision = c.revision + 1
    FROM retiradas r WHERE c.id = r.id
    RETURNING c.id, r.estado AS estado_anterior, c.fusionado_en, c.pertenece_a, c.valor
  )
  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, destino, pertenece_a, actor, reason, created_at, valor_anterior)
  SELECT id, estado_anterior, 'eliminado', fusionado_en, pertenece_a,
         claims ->> 'actor', 'Eliminación de catálogo', cambio, valor
  FROM eliminadas;
END;
$$;

REVOKE ALL ON FUNCTION public.gestion_locales_catalogo_eliminar(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestion_locales_catalogo_eliminar(uuid, integer)
  TO authenticated;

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
  FROM public.gestion_locales_catalogos WHERE id = p_id AND eliminado_en IS NULL FOR UPDATE;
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
    FROM public.gestion_locales_catalogos WHERE id = p_destino AND eliminado_en IS NULL AND fusionado_en IS NULL FOR SHARE;
    IF catalogo_destino IS DISTINCT FROM catalogo_origen OR estado_destino = 'inactivo' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
    IF p_estado <> 'descartado' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF catalogo_origen = 'tipo_merma' AND p_estado = 'descartado' THEN
    IF p_destino IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.gestion_locales_catalogos WHERE pertenece_a = p_id AND eliminado_en IS NULL) THEN
        RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
      END IF;
    ELSE
      -- Los eventos se anotan antes del UPDATE, mientras todavía se puede
      -- saber qué productos colgaban de este tipo.
      INSERT INTO public.gestion_locales_catalogo_events
        (catalogo_id, previo_estado, estado, destino, pertenece_a, actor, reason, created_at)
      SELECT id, estado, estado, NULL, p_destino, claims ->> 'actor',
             'Arrastrado por la fusión de su tipo. ' || motivo, now()
      FROM public.gestion_locales_catalogos WHERE pertenece_a = p_id AND eliminado_en IS NULL;

      UPDATE public.gestion_locales_catalogos
      SET pertenece_a = p_destino, revision = revision + 1, updated_at = now()
      WHERE pertenece_a = p_id AND eliminado_en IS NULL;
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

CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_asignar_tipo(
  p_id uuid, p_tipo uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  catalogo_producto text;
  estado_producto text;
  catalogo_tipo text;
  estado_tipo text;
  motivo text := btrim(COALESCE(p_motivo, ''));
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF motivo = '' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT catalogo, estado INTO catalogo_producto, estado_producto
  FROM public.gestion_locales_catalogos WHERE id = p_id AND eliminado_en IS NULL FOR UPDATE;
  IF catalogo_producto IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF catalogo_producto <> 'producto_merma' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  -- p_tipo nulo limpia la pertenencia: el producto vuelve a ofrecerse para
  -- cualquier tipo.
  IF p_tipo IS NOT NULL THEN
    SELECT catalogo, estado INTO catalogo_tipo, estado_tipo
    FROM public.gestion_locales_catalogos WHERE id = p_tipo AND eliminado_en IS NULL FOR SHARE;
    -- Colgar un producto de un proveedor, o de un tipo que se descartó,
    -- dejaría el producto fuera de toda lista.
    IF catalogo_tipo IS DISTINCT FROM 'tipo_merma' OR estado_tipo <> 'aprobado' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.gestion_locales_catalogos
  SET pertenece_a = p_tipo, revision = revision + 1, updated_at = now()
  WHERE id = p_id;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, destino, pertenece_a, actor, reason, created_at)
    VALUES (p_id, estado_producto, estado_producto, NULL, p_tipo,
            claims ->> 'actor', motivo, now());
END;
$$;
