# FinanzasOca · Continuidad de Gestión de Locales

## Punto de partida

Continúa en `codex/gestion-locales`, en un worktree o clon dedicado. El último cambio funcional antes de esta entrega es `4ea9bd3`. Usa la rama remota de trabajo como punto de partida y conserva los cambios locales que encuentres. La entrega corresponde a staging. La puesta en producción requiere una autorización aparte.

Empieza por estos documentos.

- [Especificación vigente y validación antes de habilitar datos reales](docs/gestion-locales.md)
- [Estado del entorno y lista de pendientes](docs/gestion-locales-environment-status.md)
- [Pruebas y datos ficticios de la demostración](docs/superpowers/plans/2026-11-27-gestion-locales-cierre-mvp.md)
- [Reglas visuales La Oca](.claude/skills/la-oca-style/SKILL.md). Aplica esta guía a cambios de interfaz.

## Estado entregado

- El login emite la sesión existente. Administrador y usuario de local eligen entre Ingreso de registros y Análisis financiero y pueden cambiar de área durante la misma sesión. Los perfiles heredados mantienen sus rutas. La cookie de servidor firmada determina el alcance.
- Ingreso de registros incluye Facturas, Traspasos Financieros, Cierre de Caja, Merma e Historial. Facturas usa siempre el subtipo Factura y exige número de cheque solo con ese medio de pago. Administración gestiona todas las sucursales. Un perfil local opera en su sucursal y ve los traspasos en los que participa.
- Staging valida el alcance en las API y con políticas RLS de Supabase. Las diez migraciones de `supabase/migrations/` están aplicadas a `gestion-locales-staging`, una rama del proyecto existente creada sin copiar datos productivos. El puente emite un token de corta duración desde la sesión firmada. Usa ese mecanismo y una clave publicable para las solicitudes de los usuarios.
- Los indicadores de staging combinan registros nuevos con un histórico ficticio. Los cortes de demostración son el 1 de septiembre de 2026 para La Reina y Producción y el 3 de septiembre para Bilbao. Las ventas de ConectOca y de Pan Externo en esta vista son ficticias.
- Los informes de staging generan vistas previas con la entrega desactivada. Los disparadores semanal y mensual pasan la credencial por cabecera, distinguen omisiones y entregas parciales, y paran cuando el cron no puede consultar los interruptores.

## Repetir las comprobaciones

Usa [la plantilla de entorno aislado](.env.gestion-locales.example) si necesitas configurar otro checkout. Crea un secreto de sesión local y guarda los valores en `.env.local`. En esa configuración habilita `GESTION_LOCALES_ANALISIS_FICTICIO=1` y define `GESTION_LOCALES_CORTE_GASTOS={"la-reina":"2026-09-01","bilbao":"2026-09-03","produccion":"2026-09-01"}` para reproducir las cifras de la demostración. La configuración privada y las credenciales se aprovisionan por separado. El puente usa su [configuración local de staging](src/lib/gestion-locales/records-staging.ts), con permisos de archivo restringidos.

Desde el worktree, con las dependencias instaladas mediante `npm ci` y el entorno local configurado:

```sh
node scripts/run-gestion-locales-isolated.mjs -- npm test
node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/*.test.mjs
node scripts/run-gestion-locales-isolated.mjs -- node node_modules/typescript/bin/tsc --noEmit --incremental false
```

En macOS, inicia la vista de staging con:

```sh
node scripts/run-gestion-locales-isolated.mjs -- node scripts/run-gestion-locales-preview.mjs
```

Abre `http://127.0.0.1:3100/registros` e inicia sesión con los perfiles autorizados existentes. Comprueba el cambio de área, el alcance local y el historial. Desde Informes puedes generar la vista previa de staging. Next puede regenerar `next-env.d.ts` al iniciar el servidor. Revísalo como archivo generado al preparar commits.

La última validación funcional dio 285 pruebas Vitest locales, 47 pruebas de scripts y cero errores de TypeScript. Cinco pruebas remotas opcionales quedaron fuera de la ejecución local. Se verificó aparte la rama Supabase y los flujos desde localhost. `npm run build` pasó en una copia temporal, con Inter disponible localmente y sin credenciales operativas.

## Entrega del 28 de noviembre

Hay una sesión posterior a este documento. Lee primero su
[entrega](docs/gestion-locales-handoff-28-noviembre.md): revisó el módulo,
corrigió tres puntos de seguridad del cron, cambió el formulario de Facturas,
agregó filtros al listado y sumó catálogos compartidos para proveedores, tipos
de merma, productos y personas de retiro. También deja escritas las trampas del
entorno que costaron tiempo, para no repetirlas.

## Qué sigue

- [ ] Confirmar con el responsable el destino definitivo de los registros y la fecha real de corte de cada sucursal. El transporte de escritura entregado está limitado al staging local. Preparar la conexión al destino autorizado y verificar la sesión firmada y las políticas RLS antes de habilitarla.
- [ ] Conciliar las fuentes reales de Producción y los registros alrededor de cada corte según la [tabla de fuentes](docs/gestion-locales.md#17-validación-antes-de-habilitar-datos-reales). El histórico previo al corte conserva sus ajustes existentes.
- [ ] Validar los interruptores de Netlify Blobs, el remitente y un destinatario de prueba autorizado antes de habilitar entregas. Revisar la rotación del secreto del cron si la versión instalada registró la URL completa.
- [ ] Obtener la autorización de despliegue antes de aplicar migraciones o activar integraciones en producción.
- [ ] Gastos fijos: aplicar `20261229120000` y `20261229121000` al destino junto con las demás migraciones; correr `scripts/importar-gastos-fijos.mjs` contra la planilla, revisar el cuadre con el responsable y ejecutar el SQL resultante como dueño de la migración; recién entonces poner `GASTO_FIJO_FUENTE=supabase` en Netlify.
  - Antes de aplicar, confirmar en el destino el nombre real del CHECK de `valor` que se elimina: `gestion_locales_catalogos_check` (verificado en PGlite).
  - Después de aplicar, probar el RPC de resumen sin filtros, y el listado más el resumen con una categoría que contenga `%`.
  - Antes de poner `GASTO_FIJO_FUENTE=supabase`, hacer que el generador de informes registre o avise cuando falla la carga de gastos fijos: hoy un rechazo se convierte en un cero silencioso (`src/app/api/informes/generate/handler.ts`, cerca de la línea 561).
  - Antes de cargar sueldos reales, quitar el chip «Datos ficticios» de `/registros/gastos-fijos`.
  - La pestaña GASTOINDIRECTO ahora se lee `A1:ZZ` (antes `A1:F1000`). Se verificó el 2026-12-29 que tiene menos de 990 filas y nada más allá de la columna F, así que las cifras de los informes no cambian; si la pestaña pasa de 999 filas de datos, el código nuevo las cuenta (el anterior las ignoraba).
  - Definir el mes de corte: el módulo se usa solo para meses posteriores al último importado. El SQL del importador rechaza la importación completa si un destino y mes ya tiene gastos cargados en el módulo.
  - El futuro transporte de producción debe conservar la regla de que el propósito `gasto-fijo-lectura` solo llega a `/gastos-fijos` con GET `''` (hoy la imponen `openRecordsRelay` y la lista blanca del relay).
