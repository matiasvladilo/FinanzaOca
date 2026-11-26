# Plan de registro y consulta de Facturas

La primera entrega de Facturas permite crear y consultar registros en localhost contra `gestion-locales-staging`. Correcciones, anulación y traspasos tendrán sus propias transiciones auditadas.

- [x] Crear y probar la migración `supabase/migrations/20261126142536_gestion_locales_facturas.sql`. Registrar el valor original y el actor en una sola transacción. Aislar sucursales con RLS. Prevenir duplicados por folio y reintentos de envío. Aplicada solo a `gestion-locales-staging`.
- [x] Conectar `GET /api/gestion-locales/facturas` y `POST /api/gestion-locales/facturas` a la rama de pruebas. Resolver identidad y sucursal con la sesión firmada y devolver mensajes claros para validación, alcance y duplicados.
- [x] Habilitar `/registros/facturas` y añadir su enlace en Ingreso de registros. Mostrar las últimas 50 facturas. Los administradores pueden filtrar y elegir sucursal. Los usuarios de local ven su sucursal asignada.
- [x] Levantar el servidor con salida restringida al puente local de Facturas. El puente solo conecta con la tabla de la rama de pruebas. Las integraciones existentes quedan fuera de esa salida.
- [x] Verificar guardado, listado, deduplicación y trazabilidad con registros ficticios en staging, además del formulario de escritorio y móvil.

El mes se calcula desde la fecha de emisión. Para documentos con folio, la coincidencia se verifica por sucursal, tipo, subtipo, proveedor y folio normalizados. Una clave de envío evita repetición por reintento incluso sin folio. La auditoría de creación registra la misma identidad derivada del token.

## Vista local

Desde el worktree aislado, usar el lanzador de staging. Requiere el archivo privado de esta rama que se generó para las pruebas de la Data API.

```sh
/usr/local/bin/node scripts/run-gestion-locales-isolated.mjs -- \
  /usr/local/bin/node scripts/run-gestion-locales-preview.mjs
```

Abrir `http://127.0.0.1:3100/registros/facturas`. Next mantiene bloqueada la salida salvo el puente local en `127.0.0.1:3191`. Ese proceso únicamente reenvía lecturas y creaciones de Facturas a la ruta fijada de `gestion-locales-staging`. El lanzador original sigue disponible para la vista sin salida de red.

## Evidencia

- Migración `20261126142536` registrada en la rama `mjvauumikbzgensszcuj`.
- La API local devolvió 201 al guardar, 403 para una sucursal ajena y 409 para un folio duplicado o reintento. Se comprobó lectura con administrador, Bilbao y La Reina.
- Tres facturas ficticias tuvieron tres eventos de creación. Coincidieron actor, sucursal e importe con el registro original.
- El formulario guardó y actualizó el listado en Chrome. La interfaz se comprobó a 1280 y 375 px.
- Pasaron 129 pruebas Vitest locales, 42 del entorno aislado y su puente, ESLint dirigido y TypeScript de `src/`.
