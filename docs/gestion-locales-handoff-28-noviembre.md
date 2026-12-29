# Gestión de Locales · Entrega del 28 de noviembre de 2026

Continuación del handoff de `CLAUDE.md`. Esta sesión trabajó sobre `codex/gestion-locales` y dejó veinte commits nuevos, todos **sin pushear al cerrar**.

## Por dónde empezar

1. Esta página.
2. [Estado del entorno](gestion-locales-environment-status.md), que tiene la línea base y los pendientes.
3. Las dos especificaciones nuevas: [valores por defecto y filtros](superpowers/specs/2026-11-27-facturas-valores-por-defecto-y-filtros-design.md) y [catálogos](superpowers/specs/2026-11-28-catalogos-gestion-locales-design.md).

## Qué se hizo

### Revisión del módulo entregado

Se revisaron los veinte commits anteriores. Las políticas RLS, la derivación del alcance por rol y sucursal, la emisión de tokens y el manejo de credenciales fuera del repositorio están correctos y no se tocaron. Se corrigieron tres puntos de seguridad del disparador de informes y del marcador de aislamiento.

### Hallazgo que sigue abierto y es operativo

**`CRON_SECRET` debe rotarse.** Las funciones programadas anteriores a `4ea9bd3` construían la URL con `?secret=` y la registraban completa con `console.log`, así que el valor vigente quedó en los logs de funciones de cualquier despliegue que haya corrido esa versión.

El orden importa: el arreglo de código tiene que estar **desplegado antes** de rotar. Si se rota con la versión vieja en producción, el valor nuevo se quema en el mismo lugar.

### Facturas

El campo Tipo desapareció: toda factura se guarda como `GASTO`, porque el lado que se parecería a un ingreso se representa con un traspaso financiero. La fecha de ingreso se precarga con hoy. Si el vencimiento cae fuera del mes en curso, el primer envío se frena y pide confirmación; no bloquea, porque cargar una factura del mes anterior es normal.

El listado se filtra por rango de fecha (a elección sobre vencimiento o ingreso), número de factura parcial y monto exacto, resueltos en el servidor.

### Catálogos compartidos

Proveedor, tipo de merma, producto y persona de retiro corporativo se eligen de un catálogo compartido. Quien carga puede agregar un valor nuevo y seguir trabajando: nace `pendiente` y un administrador lo aprueba o lo fusiona desde `/registros/catalogos`, visible solo para administradores.

Decisión central, con su razón: **fusionar no reescribe los registros ya guardados**, porque saltearía el historial de auditoría, que registra cada corrección con su motivo y su actor. Una fusión de catálogo no es una corrección aprobada de cada factura. La consecuencia es que el beneficio es hacia adelante; resolver alias hacia atrás en los informes es un trabajo aparte.

El catálogo es consultivo: los registros siguen guardando texto y no se modificó ninguna tabla existente.

### Montos: solo dígitos

`Total factura` y `Monto` de merma usaban `type="number"`, que admite notación científica: escribir `1e5` guardaba 100000 sin ningún aviso, y el formulario tiene `noValidate`. Ahora ambos descartan todo lo que no sea un dígito, al escribir y al pegar. El número de cheque sigue guardándose como texto para conservar los ceros iniciales, pero solo admite dígitos y el servidor lo valida.

## Estado de la base de datos

La migración `20261128120000_gestion_locales_catalogos.sql` **está aplicada** en la rama `gestion-locales-staging` (`mjvauumikbzgensszcuj`), donde figura con la marca `20261128194439` que asigna el servidor.

Producción (`xxmiujtywnnlqmekakzq`, *conectocadev*) **no tiene ninguna** de las once migraciones del módulo; su última migración sigue siendo la del 16 de noviembre. Son instancias distintas y la rama se creó sin copiar datos.

La rama figura en el panel con estado `MIGRATIONS_FAILED`, heredado de un intento anterior a esta sesión. Las once migraciones están aplicadas y el esquema está completo.

## Trampas verificadas, para no repetirlas

Cada una costó un ciclo de depuración:

- **El relay filtra las rutas dos veces.** Hay una expresión regular de prefijos en `forwardInvoiceRequest` que corre **antes** de la tabla `routes`. Agregar una ruta a la tabla sin agregar su prefijo a la expresión la deja en 404. Hay una prueba que recorre el catálogo y sus acciones para que no vuelva a pasar.
- **El relay no recarga en caliente.** Cambiar su tabla de rutas exige reiniciar el preview; el proceso viejo sigue con la configuración anterior.
- **`FORCE ROW LEVEL SECURITY` alcanza al dueño de la tabla.** Las funciones `SECURITY DEFINER` corren como dueño, así que FORCE las bloquea. La barrera real para el cliente es la ausencia de `GRANT INSERT` y `UPDATE`.
- **Un input controlado rompe `form.reset()`.** El selector del catálogo va sin controlar, con escucha del evento `reset`.
- **El linter rechaza llamar desde un efecto a una función externa con `setState`.** El patrón del repo es definir la función `async` dentro del efecto, como en `InvoiceHistory`.
- **`vi.useFakeTimers()` y `userEvent` se cuelgan juntos.** Para fechas en pruebas con interacción, calcular respecto del mes real. Tres pruebas de `FacturasWorkspace` no lo hicieron y caducaron solas al cambiar de mes: su vencimiento fijo de noviembre pasó a caer fuera del mes en curso, el primer envío empezó a pedir confirmación y el guardado nunca ocurrió. Se corrigió el 9 de diciembre usando el ayudante `diaQuinceDesplazado` que el mismo archivo ya tenía.
- **El índice único del catálogo no protege contra tildes ni plurales.** Normaliza mayúsculas y espacios, nada más. Así nacieron `PALTA`/`PALTAS`, `VERDURA`/`VERDURAS`, `Produccion`/`Producción` y cuatro pares más en merma. **No se puede endurecer el índice**: las variantes ya fusionadas conviven a propósito con su canónica —son lo que le dice al selector que esa grafía apunta a la otra— y un índice más estricto rechazaría justamente esas filas; al 12 de diciembre son trece pares. La protección va **al crear**, en `src/lib/gestion-locales/catalogo-equivalencia.ts`, que usan la ruta y el selector.
- **La fecha local no se arma con `toISOString()`**: devuelve UTC y en Chile adelanta un día desde las 21:00.
- **`npx tsc` se cuelga** en el sandbox; usar `node node_modules/typescript/bin/tsc`.
- **Vitest necesita `--pool=forks`** en el árbol principal.
- **No correr la suite con el preview levantado.** Siete pruebas de base de datos usan PGlite, un Postgres WASM en memoria, y su `beforeAll` se cae por timeout de 15 s cuando el dev server le compite la CPU. Falla como si el código estuviera roto. Bajar el preview y volver a correr.

## Verificación

Desde el worktree, con todo pasando por el guard:

```sh
node scripts/run-gestion-locales-isolated.mjs -- npm test
node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/*.test.mjs
node scripts/run-gestion-locales-isolated.mjs -- node node_modules/typescript/bin/tsc --noEmit --incremental false
```

Línea base al cerrar: **358 pruebas Vitest** pasando y 5 omitidas, **53 de scripts**, cero errores de TypeScript y lint limpio en los archivos tocados. El lint global conserva sus 76 errores heredados.

Para la vista de staging:

```sh
node scripts/run-gestion-locales-isolated.mjs -- node scripts/run-gestion-locales-preview.mjs
```

Entrar a `http://127.0.0.1:3100/registros` con una cuenta de administrador.

## Qué sigue

- [x] **Probar el circuito del catálogo en staging.** Se agregaron dos variantes ficticias desde Facturas. Ambas aparecieron pendientes en `/registros/catalogos`. Se aprobó la entrada principal, se fusionó la variante y se verificó que el selector de Facturas solo ofreciera la entrada principal entre las dos probadas.
- [ ] **Sembrar los catálogos.** Exportar las filas de las planillas a un JSON y correr `node scripts/extraer-catalogos.mjs <filas.json> <salida.json>`. Devuelve cuántos valores hay y cuántos tienen más de una variante, que es el número que nunca se pudo medir. Necesita credenciales de Google Sheets, así que no corre en el worktree aislado. Revisar la salida antes de cargar nada.
- [ ] **Rotar `CRON_SECRET`** después de desplegar el arreglo del cron.
- [ ] Confirmar el destino definitivo de los registros y las fechas de corte reales por sucursal. Las actuales son ficticias: 1 de septiembre para La Reina y Producción, 3 para Bilbao.
- [ ] Conciliar las fuentes reales de Producción alrededor de cada corte.
- [ ] Validar interruptores, remitente y un destinatario de prueba antes de habilitar envíos.
- [ ] Obtener la autorización de despliegue antes de llevar nada a producción.

## Una pregunta abierta que conviene no perder

`totalIngresos` y el `margen` de `/api/ventas` se eliminaron porque nadie los consumía y, bajo la regla de que toda factura es un gasto, el numerador no representaba ingresos. Los márgenes que se muestran en el tablero, en Ventas y en Informes se calculan aparte, con las ventas reales de los cierres de caja, y están correctos.

Queda por revisar si en el resto de la aplicación hay otros indicadores que mezclen facturas de tipo INGRESO con ingresos reales.
