CREATE FUNCTION gestion_locales_private.traspaso_exigir_aceptacion_destino()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'local'
    OR claims ->> 'branch' IS DISTINCT FROM OLD.destino THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION gestion_locales_private.traspaso_exigir_aceptacion_destino()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gestion_locales_traspaso_exigir_aceptacion_destino
BEFORE UPDATE OF estado ON public.gestion_locales_traspasos
FOR EACH ROW
WHEN (OLD.estado IS DISTINCT FROM NEW.estado AND NEW.estado = 'confirmado')
EXECUTE FUNCTION gestion_locales_private.traspaso_exigir_aceptacion_destino();
