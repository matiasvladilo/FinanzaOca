-- El perfil histórico de Producción recibe un token técnico de solo lectura.
CREATE FUNCTION gestion_locales_private.produccion_analysis_may_read(candidate text)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT COALESCE(candidate = 'produccion'
    AND claims ->> 'role' = 'authenticated'
    AND claims #>> '{finanza_oca,purpose}' = 'gestion-locales-analisis-produccion'
    AND claims #>> '{finanza_oca,scope}' = 'produccion'
    AND jsonb_typeof(claims #> '{finanza_oca,actor}') = 'string'
    AND claims #>> '{finanza_oca,actor}' ~ '[^[:space:]]', false)
  FROM (SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb AS claims) AS request
$$;

REVOKE ALL ON FUNCTION gestion_locales_private.produccion_analysis_may_read(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gestion_locales_private.produccion_analysis_may_read(text) TO authenticated;

CREATE POLICY gestion_locales_facturas_produccion_read ON public.gestion_locales_facturas
  FOR SELECT TO authenticated USING (gestion_locales_private.produccion_analysis_may_read(branch));
CREATE POLICY gestion_locales_mermas_produccion_read ON public.gestion_locales_mermas
  FOR SELECT TO authenticated USING (gestion_locales_private.produccion_analysis_may_read(branch));
CREATE POLICY gestion_locales_traspasos_produccion_read ON public.gestion_locales_traspasos
  FOR SELECT TO authenticated USING (gestion_locales_private.produccion_analysis_may_read(origen)
    OR gestion_locales_private.produccion_analysis_may_read(destino));
