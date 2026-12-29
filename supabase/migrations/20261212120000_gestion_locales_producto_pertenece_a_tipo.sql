-- Un producto de merma pertenece a un tipo. Sin esto el selector ofrece los
-- mismos productos para cualquier tipo, y cargando una merma de Verdura
-- aparecen QUEQUE o Soprole, que son de Produccion y de Productos.
--
-- La pertenencia es opcional a propósito: un producto sin tipo asignado se
-- sigue ofreciendo siempre, así nada queda inalcanzable mientras se asignan.
ALTER TABLE public.gestion_locales_catalogos
  ADD COLUMN pertenece_a uuid REFERENCES public.gestion_locales_catalogos (id);

ALTER TABLE public.gestion_locales_catalogos
  -- Solo un producto pertenece a algo: un proveedor o una persona de retiro
  -- no cuelgan de un tipo de merma.
  ADD CONSTRAINT catalogos_pertenencia_solo_productos
    CHECK (pertenece_a IS NULL OR catalogo = 'producto_merma'),
  ADD CONSTRAINT catalogos_sin_autopertenencia
    CHECK (pertenece_a IS DISTINCT FROM id);

-- La asignación también queda en el historial: es una decisión de catálogo
-- como la aprobación o la fusión, y se revisa igual.
ALTER TABLE public.gestion_locales_catalogo_events
  ADD COLUMN pertenece_a uuid REFERENCES public.gestion_locales_catalogos (id);

CREATE FUNCTION public.gestion_locales_catalogo_asignar_tipo(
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
  FROM public.gestion_locales_catalogos WHERE id = p_id FOR UPDATE;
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
    FROM public.gestion_locales_catalogos WHERE id = p_tipo;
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

REVOKE ALL ON FUNCTION public.gestion_locales_catalogo_asignar_tipo(uuid, uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (pertenece_a) ON TABLE public.gestion_locales_catalogos TO authenticated;
GRANT SELECT (pertenece_a) ON TABLE public.gestion_locales_catalogo_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestion_locales_catalogo_asignar_tipo(uuid, uuid, text)
TO authenticated;
