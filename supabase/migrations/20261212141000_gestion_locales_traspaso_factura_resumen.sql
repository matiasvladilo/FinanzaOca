CREATE TABLE gestion_locales_private.traspaso_factura_resumen (
  traspaso_id uuid PRIMARY KEY REFERENCES public.gestion_locales_traspasos (id),
  numero_factura text,
  proveedor text NOT NULL,
  fecha_emision date NOT NULL,
  total_factura bigint NOT NULL
);

REVOKE ALL ON TABLE gestion_locales_private.traspaso_factura_resumen
FROM PUBLIC, anon, authenticated, service_role;

-- El RPC de alta ya tiene acceso a la factura del origen y mantiene su
-- bloqueo hasta el fin de la operación. Guardamos solo los datos de revisión.
CREATE FUNCTION gestion_locales_private.traspaso_guardar_factura_resumen()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO gestion_locales_private.traspaso_factura_resumen
    (traspaso_id, numero_factura, proveedor, fecha_emision, total_factura)
  SELECT NEW.id, factura.numero_factura, factura.proveedor, factura.fecha_emision, factura.total_factura
  FROM public.gestion_locales_facturas AS factura
  WHERE factura.id = NEW.factura_id AND factura.branch = NEW.origen;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_invoice' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION gestion_locales_private.traspaso_guardar_factura_resumen()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gestion_locales_traspaso_guardar_factura_resumen
AFTER INSERT ON public.gestion_locales_traspasos
FOR EACH ROW WHEN (NEW.factura_id IS NOT NULL)
EXECUTE FUNCTION gestion_locales_private.traspaso_guardar_factura_resumen();

-- El bloqueo del ALTER se conserva hasta restaurar FORCE. El dueño completa
-- una vez los resúmenes de los traspasos anteriores, sin cambiar las facturas.
DO $$
BEGIN
  ALTER TABLE public.gestion_locales_facturas NO FORCE ROW LEVEL SECURITY;
  INSERT INTO gestion_locales_private.traspaso_factura_resumen
    (traspaso_id, numero_factura, proveedor, fecha_emision, total_factura)
  SELECT traspaso.id, factura.numero_factura, factura.proveedor, factura.fecha_emision, factura.total_factura
  FROM public.gestion_locales_traspasos AS traspaso
  JOIN public.gestion_locales_facturas AS factura
    ON factura.id = traspaso.factura_id AND factura.branch = traspaso.origen
  ON CONFLICT (traspaso_id) DO NOTHING;
  ALTER TABLE public.gestion_locales_facturas FORCE ROW LEVEL SECURITY;
END;
$$;

CREATE FUNCTION public.gestion_locales_traspaso_factura(p_traspaso uuid)
RETURNS TABLE (numero_factura text, proveedor text, fecha_emision date, total_factura bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT resumen.numero_factura, resumen.proveedor, resumen.fecha_emision, resumen.total_factura
  FROM public.gestion_locales_traspasos AS traspaso
  JOIN gestion_locales_private.traspaso_factura_resumen AS resumen ON resumen.traspaso_id = traspaso.id
  WHERE traspaso.id = p_traspaso
    AND (gestion_locales_private.facturas_may_access(traspaso.origen)
      OR gestion_locales_private.facturas_may_access(traspaso.destino));
$$;

REVOKE ALL ON FUNCTION public.gestion_locales_traspaso_factura(uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestion_locales_traspaso_factura(uuid) TO authenticated;
