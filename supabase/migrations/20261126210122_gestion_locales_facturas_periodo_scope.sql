CREATE OR REPLACE FUNCTION gestion_locales_private.check_factura_creation_period()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  -- El trigger BEFORE INSERT se ejecuta antes del WITH CHECK de RLS.
  IF NOT gestion_locales_private.facturas_may_access(NEW.branch) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF gestion_locales_private.factura_period_closed(NEW.fecha_emision, NULL) THEN
    RAISE EXCEPTION 'period_closed' USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END;
$$;
