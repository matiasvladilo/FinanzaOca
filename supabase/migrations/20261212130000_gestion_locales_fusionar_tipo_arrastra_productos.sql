-- Fusionar un tipo de merma dejaba a sus productos apuntando a una entrada
-- descartada: el tipo ya no se ofrece, así que esos productos no coincidían
-- con ningún tipo elegido y solo aparecían con el campo vacío. Ahora la
-- fusión los arrastra al destino, y descartar un tipo sin destino se rechaza
-- mientras tenga productos, porque los dejaría igual de huérfanos.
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

  IF p_destino IS NOT NULL THEN
    -- Fusionar entre catálogos distintos mezclaría un proveedor con un tipo
    -- de merma: el destino tiene que ser del mismo catálogo.
    SELECT catalogo INTO catalogo_destino
    FROM public.gestion_locales_catalogos WHERE id = p_destino;
    IF catalogo_destino IS DISTINCT FROM catalogo_origen THEN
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
