-- El ALTER mantiene bloqueadas las escrituras mientras se normaliza el subtipo.
-- La actualización se ejecuta como propietario. La auditoría original se conserva.
ALTER TABLE public.gestion_locales_facturas
  ALTER COLUMN subtipo SET DEFAULT 'Factura',
  ADD CONSTRAINT gestion_locales_facturas_payment_details_check CHECK (
    CASE
      WHEN medio_pago = 'Cheque' THEN numero_cheque IS NOT NULL AND numero_cheque ~ '[^[:space:]]'
      WHEN medio_pago IS NULL OR medio_pago IN ('Transferencia', 'Tarjeta') THEN numero_cheque IS NULL
      ELSE false
    END
  );

-- La unicidad por folio se aplica a todo el módulo, incluidos los registros previos.
DROP INDEX public.gestion_locales_facturas_unique_folio_idx;
CREATE UNIQUE INDEX gestion_locales_facturas_unique_folio_idx
ON public.gestion_locales_facturas (
  branch,
  tipo,
  lower(btrim(regexp_replace(proveedor, '[[:space:]]+', ' ', 'g'))),
  lower(btrim(regexp_replace(numero_factura, '[[:space:]]+', ' ', 'g')))
)
WHERE numero_factura ~ '[^[:space:]]';

ALTER TABLE public.gestion_locales_facturas NO FORCE ROW LEVEL SECURITY;
UPDATE public.gestion_locales_facturas
SET subtipo = 'Factura'
WHERE subtipo IS DISTINCT FROM 'Factura';
ALTER TABLE public.gestion_locales_facturas FORCE ROW LEVEL SECURITY;

ALTER TABLE public.gestion_locales_facturas
  ADD CONSTRAINT gestion_locales_facturas_subtipo_factura_check CHECK (subtipo IS NOT NULL AND subtipo = 'Factura');
