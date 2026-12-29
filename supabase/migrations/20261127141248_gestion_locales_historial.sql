-- La vista consulta los eventos con los privilegios y claims de cada sesión.
CREATE VIEW public.gestion_locales_historial
WITH (security_invoker = true, security_barrier = true) AS
SELECT id, modulo, registro_id, branch, destino, event_type, actor, reason, estado, referencia,
  anterior, actual, created_at, (created_at AT TIME ZONE 'America/Santiago')::date AS fecha
FROM (
  SELECT e.id, 'facturas'::text AS modulo, e.factura_id::text AS registro_id, e.branch, NULL::text AS destino,
    e.event_type, e.actor, e.reason, e.snapshot ->> 'estado' AS estado,
    concat_ws(' · ', e.snapshot ->> 'proveedor', nullif(e.snapshot ->> 'numero_factura', '')) AS referencia,
    e.previous_snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'informacion_pago', 'mes'] AS anterior,
    e.snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'informacion_pago', 'mes'] AS actual,
    e.created_at
  FROM public.gestion_locales_factura_events AS e
  UNION ALL
  SELECT e.id, 'traspasos', e.traspaso_id::text, e.origen, e.destino,
    e.event_type, e.actor, e.reason, e.snapshot ->> 'estado', e.snapshot ->> 'fecha_imputacion',
    e.previous_snapshot - ARRAY['id', 'request_id', 'origen', 'destino', 'factura_id', 'revision', 'created_at', 'created_by', 'updated_at'],
    e.snapshot - ARRAY['id', 'request_id', 'origen', 'destino', 'factura_id', 'revision', 'created_at', 'created_by', 'updated_at'],
    e.created_at
  FROM public.gestion_locales_traspaso_events AS e
  UNION ALL
  SELECT e.id, 'cierre-caja', e.cierre_id::text, e.branch, NULL,
    e.event_type, e.actor, NULL, 'registrada', e.snapshot ->> 'fecha', NULL,
    e.snapshot - ARRAY['id', 'request_id', 'branch', 'created_at', 'created_by', 'mes'], e.created_at
  FROM public.gestion_locales_cierre_events AS e
  UNION ALL
  SELECT e.id, 'merma', e.merma_id::text, e.branch, NULL,
    e.event_type, e.actor, e.reason, e.snapshot ->> 'estado', e.snapshot ->> 'producto',
    e.previous_snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'mes'],
    e.snapshot - ARRAY['id', 'request_id', 'branch', 'revision', 'created_at', 'created_by', 'updated_at', 'mes'],
    e.created_at
  FROM public.gestion_locales_merma_events AS e
  UNION ALL
  SELECT e.id, 'periodos', e.periodo::text, NULL, NULL, CASE WHEN e.cerrado THEN 'cerrar' ELSE 'reabrir' END,
    e.actor, e.reason, CASE WHEN e.cerrado THEN 'cerrado' ELSE 'abierto' END, to_char(e.periodo, 'YYYY-MM'),
    jsonb_build_object('cerrado', e.previo_cerrado), jsonb_build_object('cerrado', e.cerrado), e.created_at
  FROM public.gestion_locales_periodo_events AS e
) AS eventos;

REVOKE ALL ON public.gestion_locales_historial FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.gestion_locales_historial TO authenticated;
