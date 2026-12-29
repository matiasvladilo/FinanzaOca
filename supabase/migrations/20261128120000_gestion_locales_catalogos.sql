CREATE TABLE public.gestion_locales_catalogos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogo text NOT NULL CHECK (catalogo IN
    ('proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma')),
  -- El valor tiene que caber en la columna de destino: mermas.tipo admite 120
  -- y el resto 240. Si no, se crearía una entrada que ningún registro puede
  -- guardar.
  valor text NOT NULL CHECK (
    valor ~ '[^[:space:]]'
    AND char_length(valor) <= CASE WHEN catalogo = 'tipo_merma' THEN 120 ELSE 240 END
  ),
  estado text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'aprobado', 'descartado')),
  fusionado_en uuid REFERENCES public.gestion_locales_catalogos (id),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL DEFAULT (gestion_locales_private.factura_claims() ->> 'actor'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Fusionar implica descartar, pero se puede descartar sin fusionar: una
  -- entrada mal escrita que no corresponde a ninguna existente.
  CONSTRAINT catalogos_fusion_coherente CHECK (fusionado_en IS NULL OR estado = 'descartado'),
  CONSTRAINT catalogos_sin_autofusion CHECK (fusionado_en IS DISTINCT FROM id)
);

-- Misma normalización que el índice de folios de facturas: impide crear
-- «Coca Cola» cuando ya existe «coca  cola».
CREATE UNIQUE INDEX gestion_locales_catalogos_valor_idx
ON public.gestion_locales_catalogos (
  catalogo,
  lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g')))
);

CREATE TABLE public.gestion_locales_catalogo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogo_id uuid NOT NULL REFERENCES public.gestion_locales_catalogos (id),
  previo_estado text NOT NULL,
  estado text NOT NULL,
  destino uuid REFERENCES public.gestion_locales_catalogos (id),
  actor text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE FUNCTION public.gestion_locales_catalogo_crear(p_catalogo text, p_valor text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  limpio text := btrim(regexp_replace(COALESCE(p_valor, ''), '[[:space:]]+', ' ', 'g'));
  nuevo uuid;
BEGIN
  IF claims IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.gestion_locales_catalogos (catalogo, valor, created_by)
    VALUES (p_catalogo, limpio, claims ->> 'actor')
    RETURNING id INTO nuevo;
  RETURN nuevo;
END;
$$;

CREATE FUNCTION public.gestion_locales_catalogo_resolver(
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

  UPDATE public.gestion_locales_catalogos
  SET estado = p_estado, fusionado_en = p_destino,
      revision = revision + 1, updated_at = now()
  WHERE id = p_id;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, destino, actor, reason, created_at)
    VALUES (p_id, previo, p_estado, p_destino, claims ->> 'actor', motivo, now());
END;
$$;

-- Sin FORCE: toda escritura entra por funciones SECURITY DEFINER, que corren
-- como dueño de la tabla, y FORCE las alcanzaría también a ellas. La barrera
-- para el cliente no es el FORCE sino la ausencia de GRANT INSERT y UPDATE:
-- authenticated solo puede leer. Mismo criterio que la tabla de eventos de
-- facturas, cuyo trigger depende de que su dueño pueda insertar.
ALTER TABLE public.gestion_locales_catalogos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_catalogo_events ENABLE ROW LEVEL SECURITY;

-- Los catálogos son compartidos: alcanza con tener acceso al módulo. Los
-- registros transaccionales siguen acotados por sucursal en sus propias
-- políticas.
CREATE POLICY gestion_locales_catalogos_read ON public.gestion_locales_catalogos
FOR SELECT TO authenticated
USING (gestion_locales_private.factura_claims() IS NOT NULL);

CREATE POLICY gestion_locales_catalogo_events_read ON public.gestion_locales_catalogo_events
FOR SELECT TO authenticated
USING (gestion_locales_private.factura_claims() IS NOT NULL);

REVOKE ALL ON TABLE public.gestion_locales_catalogos, public.gestion_locales_catalogo_events
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gestion_locales_catalogo_crear(text, text),
  public.gestion_locales_catalogo_resolver(uuid, text, uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

-- Sin INSERT ni UPDATE directos: toda escritura pasa por las funciones, que
-- son las que fijan el autor desde el token.
GRANT SELECT (id, catalogo, valor, estado, fusionado_en, revision, created_by, created_at, updated_at)
ON TABLE public.gestion_locales_catalogos TO authenticated;
GRANT SELECT (id, catalogo_id, previo_estado, estado, destino, actor, reason, created_at)
ON TABLE public.gestion_locales_catalogo_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestion_locales_catalogo_crear(text, text),
  public.gestion_locales_catalogo_resolver(uuid, text, uuid, text)
TO authenticated;
