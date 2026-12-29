-- Consolidación bancaria: el administrador marca una factura como ya cruzada
-- contra la cartola del banco. Es una marca de control, no un cambio
-- financiero: no toca montos ni fechas, no suma revisión y no mueve
-- updated_at (la cola "Por revisar" empareja updated_at con la hora del
-- evento de la solicitud, y moverlo rompería ese emparejamiento).
ALTER TABLE public.gestion_locales_facturas
  ADD COLUMN consolidada_en timestamptz,
  ADD COLUMN consolidada_por text,
  ADD CONSTRAINT gestion_locales_facturas_consolidacion_check CHECK (
    (consolidada_en IS NULL) = (consolidada_por IS NULL)
  );

GRANT SELECT (consolidada_en, consolidada_por) ON public.gestion_locales_facturas TO authenticated;

-- Marca o desmarca. Desmarcar existe para deshacer un clic equivocado.
CREATE FUNCTION public.gestion_locales_factura_consolidar(
  p_id uuid, p_sucursal text, p_consolidada boolean
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin'
    OR NOT gestion_locales_private.facturas_may_access(p_sucursal) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_consolidada IS NULL THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;

  UPDATE public.gestion_locales_facturas AS f SET
    consolidada_en = CASE WHEN p_consolidada THEN COALESCE(f.consolidada_en, clock_timestamp()) END,
    consolidada_por = CASE WHEN p_consolidada THEN COALESCE(f.consolidada_por, claims ->> 'actor') END
  WHERE f.id = p_id AND f.branch = p_sucursal;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.gestion_locales_factura_consolidar(uuid, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestion_locales_factura_consolidar(uuid, text, boolean) TO authenticated;

