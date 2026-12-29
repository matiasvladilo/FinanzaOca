# Proyecto: Gestión de Locales — FinanzaOca

> Documento de referencia vigente desde el 25 de noviembre de 2026.
>
> Este documento incorpora la aclaración sobre autenticación, roles y navegación. En caso de contradicción, reemplaza cualquier instrucción previa que proponga crear otro login, duplicar usuarios o migrar el acceso de FinanzaOca a un sistema de autenticación distinto.

## 1. Contexto y objetivo

La Oca cuenta con múltiples sucursales que actualmente registran información financiera en planillas individuales de Google Sheets. FinanzaOca consume esa información y genera dashboards, indicadores, informes y comparaciones entre sucursales.

El objetivo es ampliar la aplicación existente con un módulo interno llamado **Gestión de Locales**, destinado al ingreso y administración de registros financieros por sucursal.

Decisiones obligatorias:

- Gestión de Locales forma parte del repositorio, dominio y aplicación actuales.
- No se crea una aplicación independiente.
- No se crea otro login ni otro sistema de autenticación.
- No se duplican cuentas, perfiles, roles ni asignaciones de sucursal.
- El dashboard y el área de análisis financiero actuales no se reconstruyen.
- Se conservan sus rutas, cálculos, indicadores y funcionalidades, salvo los cambios mínimos de navegación y autorización necesarios para integrar el módulo.
- La identidad visual debe seguir la skill corporativa `la-oca-corporate`: header navy, contenido claro, wordmark oficial y acentos de marca usados con moderación.

## 2. Decisión vigente de autenticación

FinanzaOca tendrá **un solo inicio de sesión y una sola sesión de aplicación**.

Después de autenticar correctamente al usuario, la aplicación debe resolver su identidad, rol y sucursal con los mecanismos existentes. Esa misma identidad se utilizará en las dos áreas de la plataforma:

1. **Ingreso de registros**: Facturas, Traspasos Financieros, Cierre de Caja, Merma e Historial.
2. **Análisis financiero**: plataforma actualmente construida.

Queda expresamente prohibido:

- agregar un segundo formulario de acceso para Gestión de Locales;
- crear cuentas paralelas para los mismos usuarios;
- pedir al usuario que vuelva a autenticarse al cambiar de área;
- confiar en el rol o la sucursal enviados por el navegador;
- utilizar la cookie de interfaz como fuente de autorización;
- reemplazar el login actual por Supabase Auth como parte de este proyecto sin una decisión posterior y explícita.

La especificación histórica `docs/superpowers/specs/2026-09-06-security-phase-1-design.md` proponía migrar el login a Supabase Auth. **Esa propuesta queda reemplazada para el alcance de Gestión de Locales**. Supabase puede utilizarse para persistencia y políticas de base de datos, pero no debe introducir un segundo directorio de usuarios ni cambiar la experiencia de inicio de sesión existente.

## 3. Auditoría del estado real al 25 de noviembre de 2026

Esta sección registra lo verificado en el código y en la configuración disponible antes de definir la ampliación.

### 3.1 Sesión y login actuales

- `src/lib/auth.ts` contiene actualmente los usuarios, roles y asignaciones de sucursal utilizados por el login.
- `POST /api/auth/login` valida esas credenciales y emite la sesión existente.
- La sesión de servidor se guarda en una cookie `session`, `httpOnly`, firmada con HMAC-SHA256 y con expiración incorporada al payload.
- La cookie `session_ui` es una copia legible por el cliente destinada únicamente a pintar la interfaz. No es una credencial y nunca debe autorizar una operación.
- `src/middleware.ts` verifica la firma y la expiración de la cookie de servidor antes de permitir el acceso a las rutas privadas.
- `requireAuth()` vuelve a verificar la sesión firmada dentro de las API que lo utilizan.

Por lo tanto, el nuevo módulo debe **reutilizar `session`, `verifySession()` y `requireAuth()`**. La ampliación puede endurecer y centralizar la autorización, pero no debe crear otro mecanismo de login.

### 3.2 Roles encontrados

El código contiene cuatro valores de rol:

- `admin`;
- `usuario`;
- `local`;
- `produccion`.

El modelo funcional solicitado para Gestión de Locales distingue principalmente:

- **Administrador**: acceso a todas las sucursales.
- **Usuario de local**: acceso a su sucursal asignada y a los traspasos en los que esa sucursal participa.

Los roles heredados `usuario` y `produccion` no se deben eliminar, renombrar ni ampliar silenciosamente. Deben conservar su comportamiento en el área financiera. Antes de habilitarles operaciones de escritura en Gestión de Locales se debe acordar y probar su mapeo explícito. Hasta entonces, el nuevo módulo debe aplicar denegación por defecto a cualquier rol no contemplado en su matriz de permisos.

### 3.3 Asignación de sucursal

La sesión actual incluye `sucursal` para el rol `local`. Esa asignación es la que debe reutilizarse.

La sucursal efectiva de una lectura o escritura nunca debe provenir solamente de:

- un parámetro de URL;
- un campo oculto del formulario;
- `sessionStorage`;
- la cookie `session_ui`;
- un valor enviado en el cuerpo de la solicitud.

El servidor debe obtener el usuario desde la cookie firmada y restringir o reemplazar la sucursal solicitada con la sucursal autorizada. Para traspasos, debe comprobar la participación del local del usuario en el origen o destino según la acción.

### 3.4 Brechas de autorización existentes que no se deben copiar

La auditoría encontró que la protección actual no es uniforme:

- El middleware limita al rol `local` principalmente a `/ventas` y ciertas API relacionadas.
- `/api/ventas` exige sesión, pero devuelve datos agregados de todas las sucursales; el filtrado del usuario local ocurre después en el navegador.
- `/api/cierre-caja` queda protegido globalmente por middleware, pero no llama a `requireAuth()` dentro de la ruta y devuelve información de todos los locales.
- `/api/presupuesto` exige sesión, pero entrega el conjunto completo y delega el filtrado al consumidor.
- `/api/merma-data` exige sesión, pero el alcance de sucursal depende de parámetros y no valida la sucursal contra el usuario autenticado.
- `canAccessLocation()` no utiliza actualmente `user.sucursal` para el rol `local`, por lo que no constituye todavía una regla central suficiente.

Estas observaciones no autorizan a reconstruir el dashboard actual dentro del MVP. Sí establecen una condición de seguridad: **ninguna API nueva puede repetir el patrón de devolver todas las sucursales para luego ocultarlas en la interfaz**. El endurecimiento de endpoints existentes deberá hacerse de forma incremental, con pruebas de regresión de sus cálculos y respuestas.

### 3.5 Perfiles y Supabase

- Existe una ruta de perfil que lee y actualiza email en una tabla `user_profiles` configurada en un proyecto Supabase separado.
- Al momento de la auditoría, el host configurado para ese proyecto no resuelve por DNS; por tanto, esa integración no puede considerarse una fuente operativa de roles o sucursales.
- El proyecto Supabase principal responde, pero no contiene todavía tablas del módulo Gestión de Locales.
- La tabla `profiles` visible en ese proyecto pertenece a otro modelo de negocio y no contiene una asignación de sucursal compatible con esta autorización.
- No hay migraciones SQL versionadas en el repositorio para Gestión de Locales ni políticas RLS que puedan verificarse para estas entidades.
- `src/lib/supabase.ts` prefiere actualmente una clave `service_role`. Esa clave omite RLS y no puede ser el canal ordinario para las solicitudes de usuarios del nuevo módulo.

Conclusión: la base de datos para Gestión de Locales debe diseñarse y migrarse, pero su autorización debe derivar de la sesión actual, sin crear otro login ni cuentas duplicadas.

## 4. Navegación entre áreas

### 4.1 Selección posterior al login

Tras un login exitoso, la aplicación debe mostrar una pantalla de selección con dos opciones:

#### Ingreso de registros

Acceso al nuevo módulo con:

- Facturas;
- Traspasos Financieros;
- Cierre de Caja;
- Merma;
- Historial.

#### Análisis financiero

Acceso a la plataforma actual, manteniendo:

- rutas existentes;
- dashboard actual;
- cálculos e indicadores;
- filtros, informes y comparaciones;
- restricciones vigentes que no contradigan esta especificación.

La pantalla de selección se encuentra en `/areas`. El administrador abre el análisis en `/` y el usuario de local lo abre en `/ventas`. Ingreso de registros tiene su espacio en `/registros`. Los roles heredados `usuario` y `produccion` conservan sus respectivas entradas en `/` y `/produccion`.

### 4.2 Selector permanente

Ambas áreas deben ofrecer un selector persistente que permita cambiar entre **Ingreso de registros** y **Análisis financiero** sin cerrar sesión.

El selector está en la barra lateral de escritorio y en la navegación inferior móvil. Al pasar de análisis a registros, pide confirmar porque algunos filtros transitorios pueden restablecerse.

Requisitos:

- reutiliza la sesión vigente;
- está disponible en escritorio y móvil;
- indica claramente el área activa;
- no borra filtros o borradores sin advertencia;
- no duplica la navegación interna de cada área;
- mantiene la identidad visual corporativa de La Oca;
- no expone enlaces que el usuario no pueda abrir.

### 4.3 Acceso a las áreas

Los administradores y usuarios de local pueden ingresar a cualquiera de las dos áreas. Entrar al área no amplía el alcance de datos: cada pantalla y cada operación debe aplicar la autorización por rol, sucursal y participación en traspasos.

## 5. Matriz funcional de permisos

| Recurso o acción | Administrador | Usuario de local |
|---|---|---|
| Entrar a Ingreso de registros | Sí | Sí |
| Entrar a Análisis financiero | Sí | Sí |
| Ver sucursales | Todas | Solo la asignada |
| Facturas | Crear, ver y gestionar todas | Crear, ver y gestionar las de su sucursal |
| Cierres de caja | Crear, ver y gestionar todos | Crear, ver y gestionar los de su sucursal |
| Merma | Crear, ver y gestionar toda | Crear, ver y gestionar la de su sucursal |
| Ver traspasos | Todos | Solo si su sucursal es origen o destino |
| Crear traspaso | Para cualquier origen autorizado | Con su sucursal como origen |
| Confirmar traspaso | Reabre el período si es necesario | Solo cuando su sucursal es destino |
| Observar discrepancia | Cualquier traspaso | Solo si su sucursal participa |
| Cancelar o corregir | Según reglas administrativas y período | Solicitar; no eliminar definitivamente |
| Ver historial y auditoría | Todas las sucursales | Registros visibles de su sucursal y traspasos participantes |
| Gestionar períodos | Sí | No |
| Autorizar ajustes en período cerrado | Sí | No |

Las acciones exactas de corrección, observación y cancelación deben modelarse como transiciones de estado auditadas, no como edición o borrado libre.

## 6. Autorización obligatoria en servidor y base de datos

La interfaz es solo una representación de permisos. La seguridad debe validarse nuevamente en cada capa.

### 6.1 Servidor

Toda API nueva debe:

1. ejecutar `requireAuth()`;
2. validar que el rol pueda realizar la acción;
3. derivar la sucursal autorizada desde la sesión firmada;
4. normalizar los nombres o identificadores de sucursal;
5. comprobar participación en traspasos cuando corresponda;
6. rechazar con `403` cualquier intento de cruzar el alcance;
7. ignorar o rechazar rol, usuario creador y sucursal creadora enviados por el cliente;
8. registrar el actor real desde la sesión.

Debe existir una capa central de autorización reutilizable. No se deben dispersar comparaciones de strings de rol y local por cada controlador.

### 6.2 Base de datos y RLS

Las tablas nuevas deben habilitar Row Level Security con denegación por defecto. Las políticas deben reflejar la misma matriz del servidor:

- administrador: todas las sucursales;
- local: filas de su sucursal;
- traspasos: filas donde su sucursal sea origen o destino;
- confirmación: receptor o administrador;
- auditoría: inserción controlada y sin eliminación desde la aplicación.

La sesión HMAC existente debe seguir siendo la autenticación de la aplicación. Para que PostgreSQL pueda aplicar RLS sin crear usuarios duplicados, la implementación debe incorporar un **puente de identidad de corta duración** desde la sesión validada hacia Supabase, con claims verificables de usuario, rol y sucursal. Ese token técnico no constituye otro login y no debe almacenarse como una segunda cuenta.

Antes de implementar las tablas se debe validar en un entorno de pruebas que el método de claims elegido sea compatible con la configuración real de claves del proyecto Supabase. Las políticas no deben depender de `auth.uid()` si la identidad actual no proporciona un UUID compatible; pueden usar claims de aplicación validados, siempre que no sean controlables por el cliente.

Reglas adicionales:

- Las solicitudes normales del módulo no usarán `service_role`, porque omite RLS.
- `service_role` queda reservado para migraciones, mantenimiento y tareas administrativas aisladas.
- No se acepta como validación de RLS una prueba realizada únicamente con `service_role`.
- Cada política debe probarse con al menos un administrador, dos locales distintos y un usuario sin participación en el registro.
- Las pruebas deben cubrir `SELECT`, `INSERT`, `UPDATE` y cualquier RPC financiera.

### 6.3 Trazabilidad

Cada registro financiero debe conservar:

- identificador estable;
- usuario creador tomado de la sesión;
- fechas de creación y actualización;
- estado;
- historial de cambios;
- valor anterior y valor nuevo cuando corresponda;
- motivo de corrección, observación o cancelación;
- usuario que confirma o autoriza;
- sucursal efectiva.

No habrá eliminación definitiva de registros financieros desde la interfaz. Las anulaciones deben ser reversibles, visibles y auditables.

## 7. Fuentes de información y transición

FinanzaOca trabajará con:

- **Google Sheets** para información histórica;
- **Supabase** para nuevos registros creados desde Gestión de Locales.

Ambas fuentes deben consolidarse mediante una capa de normalización que:

- evite duplicidades;
- mantenga compatibilidad con los indicadores existentes;
- respete una fecha de transición configurable por sucursal;
- identifique el origen de cada registro;
- no modifique las planillas históricas de producción;
- no aplique retroactivamente la nueva fórmula de traspasos a períodos históricos ya ajustados manualmente.

En la vista aislada de Análisis, cada local con corte configurado toma las facturas y los cierres de la demostración de Sheets anteriores al corte. Desde ese día, inclusive, toma los registros de Supabase staging. Las ventas de los indicadores provienen de Cierre de Caja. Los importes de las facturas conservan su proveedor y medio de pago.

La configuración `GESTION_LOCALES_CORTE_GASTOS` admite `pv`, `pt`, `la-reina`, `bilbao` y `produccion`. Los locales sin fecha configurada conservan la lectura histórica y sus traspasos quedan fuera de esta transición. En el worktree de pruebas se usaron el 1 de septiembre de 2026 para La Reina y Producción, y el 3 de septiembre para Bilbao. Estas fechas pertenecen a la demostración.

El análisis de Producción conserva su agregado propio. En staging combina el costo histórico ficticio con facturas, mermas y el lado correspondiente de los traspasos confirmados. Las ventas de ConectOca y Pan Externo se simulan y se identifican en pantalla. El perfil existente de Producción recibe un permiso de lectura de corta duración, limitado al análisis de su sucursal.

La vista previa de informes reutiliza los cierres, gastos, mermas y ajustes de staging. El cron de prueba genera el informe correspondiente al período sin llamar a servicios externos. Los envíos, el análisis externo y los cambios de configuración de correo están deshabilitados en el entorno aislado.

Planillas identificadas:

- `PLANILLA.PV.G`;
- `PLANILLA.PT.G`;
- `PLANILLA.LAREINA.G`;
- `PLANILLA.BILBAO.G`;
- `PLANILLA.PRODUCCION.G`.

Hojas principales: Facturas, MERMA, Traspaso, Cierre de Caja y Config.

## 8. Módulo de facturas

Campos compatibles con la estructura histórica:

- local;
- fecha;
- tipo: ingreso o gasto;
- subtipo fijo de documento: Factura;
- proveedor;
- número de cheque (obligatorio para Cheque);
- medio de pago: Cheque, Transferencia o Tarjeta. Puede quedar sin definir;
- total factura;
- fecha de vencimiento (campo `fecha_emision`);
- estado o información de pago;
- número de factura;
- mes.

Reglas:

- La factura se registra como gasto por su monto original completo.
- Un traspaso confirmado ajusta el gasto de ambos locales y conserva íntegro el monto de la factura y del pago.
- El análisis conserva el importe registrado de los documentos históricos, incluidos los etiquetados como `INGRESO`.
- El campo `fecha_emision` contiene la **fecha de vencimiento**, es obligatorio y determina el mes financiero: el negocio se mide por caja, así que el gasto se imputa por cobro y no por recepción. El identificador conserva el nombre `fecha_emision` porque replica la columna `FECHA_EMITIDA` de la planilla histórica de Ventas, que ya usaba ese nombre para el vencimiento. En la interfaz se muestra como «Fecha de vencimiento».
- El campo `fecha` es la **fecha de ingreso**: cuándo llega el producto. No influye en el mes financiero. En la interfaz se muestra como «Fecha de ingreso».
- Se validan duplicidades de folio por sucursal, tipo y proveedor, normalizando espacios y mayúsculas.
- El subtipo se asigna automáticamente. El número de cheque se guarda como texto para conservar los ceros iniciales. El formulario solo lo muestra y exige al seleccionar Cheque.
- Debe existir trazabilidad y vínculo con los traspasos financieros.
- El usuario local solo opera sobre facturas de su sucursal, validado en servidor y base de datos.

### 8.1 Correcciones, anulaciones y períodos

- El usuario de local puede solicitar una corrección o anulación en su sucursal, con un motivo obligatorio. Cada factura puede tener una solicitud pendiente.
- El administrador puede corregir, anular y restaurar facturas. Ante una solicitud, puede efectuar la acción solicitada o rechazarla, siempre con motivo.
- Una factura anulada conserva el folio y el historial. Su restauración queda registrada como un movimiento nuevo.
- Los períodos son meses calendario de emisión y empiezan abiertos. El administrador los cierra o reabre con motivo y auditoría.
- La corrección valida tanto el período original como el de la nueva fecha de emisión. Corregir, anular o restaurar en un período cerrado requiere autorización explícita del administrador y deja constancia en el historial. Para crear una factura nueva en un mes cerrado se debe reabrir el período.
- Desde el listado se abre el detalle con el actor, la fecha, el motivo y los valores anteriores y nuevos de cada cambio. Hay paginación y un filtro de solicitudes pendientes. Las revisiones impiden sobrescribir una factura que cambió desde que se abrió.

## 9. Traspasos financieros

Los traspasos son exclusivamente financieros. No representan movimientos bancarios, deudas, cuentas por cobrar, cuentas por pagar ni control de inventario. Solo registran montos monetarios.

### 9.1 Tipo A: asociado a factura

Ejemplo: La Reina recibe una factura de $1.000.000 pagada íntegramente por La Reina. De ese monto, $400.000 corresponden a Bilbao.

Resultado:

- gasto imputado a La Reina: $600.000;
- gasto imputado a Bilbao: $400.000;
- cheque emitido por La Reina: $1.000.000;
- gasto consolidado de La Oca: $1.000.000.

Se permiten múltiples traspasos asociados a una factura, siempre que la suma confirmada y reservada no supere el importe disponible.

El local de origen puede buscar la factura por número completo o parcial. Los resultados muestran el proveedor, el folio, el vencimiento y el monto para distinguir folios que coinciden. Los participantes pueden consultar esos cuatro datos tal como quedaron al momento de solicitar el traspaso. Para los traspasos anteriores a esta función se muestran los valores disponibles al habilitarla.

### 9.2 Tipo B: traspaso interno

Redistribución financiera de mercadería previamente adquirida. Disminuye el gasto del local de origen y aumenta el del local de destino por el mismo monto. No exige factura, pero sí una observación justificativa. No genera movimiento de dinero.

### 9.3 Campos

- identificador único;
- tipo de traspaso;
- local de origen;
- local de destino;
- monto en CLP;
- fecha de imputación financiera;
- factura vinculada, cuando corresponda;
- observación;
- estado;
- usuario creador;
- usuario que confirma;
- fecha y hora de creación;
- fecha y hora de confirmación.

### 9.4 Estados

- Pendiente.
- Confirmado.
- Observado.
- Cancelado.

El receptor confirma el traspaso o informa una discrepancia. Solo los traspasos confirmados afectan los gastos.

La confirmación debe ser una operación atómica e idempotente: ajusta ambos locales una sola vez o no ajusta ninguno.

En la vista de Traspasos, el local de origen registra el movimiento y puede volver a enviar uno observado. Los locales participantes pueden observar un traspaso pendiente. La confirmación corresponde al local de destino. Un administrador puede cancelar un traspaso, incluido uno confirmado. Cada acción guarda el motivo y el actor. Un traspaso cancelado libera el saldo reservado.

En el historial de cada local, la vista **Por aceptar** muestra las solicitudes pendientes que recibió esa sucursal.

### 9.5 Fórmula financiera

```text
Gasto ajustado = gastos originales
               + traspasos recibidos confirmados
               - traspasos enviados confirmados

Índice 50 = gasto ajustado / ventas × 100
```

El gasto consolidado de la empresa no cambia por un traspaso entre sucursales incluidas en el mismo consolidado. El control de cheques conserva el monto original pagado.

En staging, Traspasos muestra los ajustes confirmados por mes y sucursal. El tablero, Ventas y Factor Índice incorporan ambos lados de un traspaso cuando su fecha de imputación alcanza el corte de ambos locales. Los ajustes entran en las series financieras diarias y mensuales. El ranking por proveedor, los medios de pago y los cheques siguen mostrando importes de facturas.

### 9.6 Fecha de imputación y períodos

Si un traspaso se registra el 30 de noviembre y se confirma el 2 de diciembre, se imputa al 30 de noviembre en ambos locales si el período sigue abierto. Si está cerrado, administración debe reabrirlo con motivo antes de que el destino confirme.

## 10. Cierre de caja

Campos base:

- local;
- fecha;
- responsable;
- efectivo final;
- tarjetas;
- transferencias;
- total de ventas;
- mes.

El formulario de Cierre de Caja está disponible en el entorno aislado. Se admite un cierre por sucursal y día, incluidos los días sin ventas. Efectivo final, tarjetas y transferencias se registran en pesos chilenos enteros y no negativos. Supabase calcula la suma y el mes a partir de los datos guardados.

La sesión existente identifica al actor de auditoría. El responsable se prellena a partir de la sesión y se puede editar. El alta y su evento de auditoría se guardan juntos, con bloqueo de períodos cerrados y protección contra duplicados por sucursal y fecha. Repetir el mismo envío devuelve el cierre original.

El administrador registra y consulta cierres de todas las sucursales. El usuario de local opera en su sucursal asignada. El servidor y las políticas de Supabase aplican este alcance. El historial de cierres permite filtrar por mes y por sucursal según rol.

Los usuarios de local pueden solicitar una corrección o anulación. El administrador puede corregir, anular, restaurar o rechazar una solicitud con un motivo registrado. La revisión exige partir de la versión vigente. Los cierres anulados se conservan en el historial y salen de los indicadores de staging hasta que se restauran.

El tablero, Ventas y Factor Índice de la vista aislada incorporan los cierres de staging para La Reina y Bilbao desde sus cortes de prueba. El registro admite todas las sucursales existentes. Las sucursales sin corte conservan la lectura histórica en Análisis. [Datos para repetir la demostración](superpowers/plans/2026-11-27-gestion-locales-cierre-caja.md)

## 11. Merma

Campos base:

- producto o descripción;
- tipo de merma;
- monto;
- fecha;
- mes;
- local asociado.

El alta registra montos positivos en pesos chilenos enteros. Se ingresa el tipo como texto para conservar las categorías de las planillas. La base calcula el mes desde la fecha. Una repetición del mismo envío conserva su identificador.

La sucursal asignada limita las consultas y solicitudes de los usuarios de local. El administrador puede corregir, anular, restaurar o rechazar solicitudes. Las transiciones conservan estado, actor, motivo y valores anterior y nuevo. El servidor y Supabase aplican el alcance y el bloqueo de períodos.

El indicador de Merma de la vista aislada lee la demostración histórica hasta el corte y los registros vigentes de Supabase a partir del corte. Conserva la normalización de tipos y retiros corporativos que usa el indicador existente.

## 12. Historial

El Historial reúne los eventos de Facturas, Traspasos Financieros, Cierre de Caja, Merma y períodos. La vista de solo lectura hereda las políticas RLS de las tablas de eventos. Los filtros se aplican en el servidor y admiten módulo, fecha del evento en Chile, sucursal, usuario, estado y acción. El detalle muestra el motivo y los valores auditados.

El administrador consulta todas las sucursales y los eventos de períodos. El usuario de local consulta los eventos de su sucursal y de los traspasos donde figura como origen o destino.

## 13. Diseño visual

Aplicar la identidad corporativa La Oca:

- navy principal `#053B84`;
- fondo claro `#F5F6FA`;
- tarjetas blancas;
- bordes sutiles `#E5E7EB`;
- texto principal `#111827`;
- texto secundario `#6B7280`;
- wordmark oficial sobre header navy;
- tipografía del sistema/Inter;
- interfaz compacta, profesional y adaptable a computador y móvil.

Los módulos de registros deben usar tablas, filtros, búsqueda y formularios sencillos, conservando la familiaridad de las planillas. El selector de áreas debe integrarse al lenguaje visual actual, sin gradientes, glassmorphism, controles decorativos ni un tema oscuro nuevo.

## 14. MVP y secuencia de implementación

Objetivo inmediato: disponer de un flujo demostrable en localhost sin tocar datos de producción.

Orden recomendado:

1. Conservar esta auditoría como línea base.
2. Definir y probar la capa central de autorización de servidor.
3. Validar el puente de identidad y las políticas RLS en un Supabase de pruebas.
4. Agregar la pantalla de selección posterior al login y el selector permanente de áreas.
5. Implementar Facturas.
6. Implementar Traspasos Financieros y su confirmación atómica.
7. Implementar Cierre de Caja.
8. Implementar Merma.
9. Implementar Historial y auditoría.
10. Integrar la capa de normalización Sheets + Supabase.
11. Conectar el gasto ajustado con los indicadores existentes sin reconstruir el dashboard.
12. Ejecutar pruebas de permisos, regresión financiera y revisión visual desktop/móvil.

Flujo ideal de demostración:

1. Iniciar sesión con un usuario existente.
2. Elegir Ingreso de registros.
3. Ingresar una factura de La Reina.
4. Crear un traspaso financiero a Bilbao.
5. Probar la vista como usuario existente de Bilbao.
6. Confirmar el traspaso.
7. Cambiar a Análisis financiero sin cerrar sesión.
8. Visualizar los gastos ajustados y el efecto en el Índice 50.
9. Verificar que el gasto consolidado permanece intacto.

## 15. Criterios de aceptación de autenticación y permisos

La integración no se considera terminada hasta demostrar que:

- un usuario inicia sesión una sola vez;
- la selección de áreas aparece después del login;
- el selector permite cambiar de área sin cerrar sesión;
- administrador y local pueden abrir ambas áreas;
- el administrador puede gestionar todas las sucursales;
- un usuario local no puede leer ni modificar registros de otra sucursal cambiando URL, body, cookies de interfaz o llamadas directas a la API;
- un usuario local solo ve traspasos donde su sucursal participa;
- solo el receptor autorizado puede confirmar un traspaso;
- las API aplican la autorización aunque se invoquen sin la interfaz;
- RLS bloquea el mismo acceso directamente en la base de datos;
- las pruebas de RLS se ejecutan sin `service_role`;
- las operaciones de confirmación son atómicas e idempotentes;
- las rutas, cálculos e indicadores financieros existentes continúan funcionando;
- no se crearon usuarios, perfiles o credenciales duplicados.

## 16. Restricciones

- No crear una aplicación independiente.
- No crear un nuevo sistema de autenticación.
- No duplicar usuarios existentes.
- No modificar Google Sheets de producción.
- No modificar la base de datos de producción sin migración revisada y autorización.
- No desplegar sin autorización.
- No exponer credenciales, cookies, tokens o claves de servicio.
- No sobrescribir cambios locales existentes.
- No reconstruir el dashboard actual.
- No aplicar la nueva fórmula de traspasos retroactivamente al histórico.
- No asumir que ocultar datos en React equivale a autorización.
- No declarar validada la seguridad de base de datos si las pruebas usaron una clave que omite RLS.

## 17. Validación antes de habilitar datos reales

Se comprobó mediante metadatos de Supabase que `gestion-locales-staging` está activa, pertenece al proyecto existente, es independiente de la rama principal y se creó sin copiar sus datos. Las diez migraciones versionadas de Gestión de Locales coinciden con las de staging. El destino de un despliegue sigue pendiente de confirmación. El adaptador de escritura actual está habilitado para la vista local de staging.

| Uso | Origen identificado en el código | Qué falta confirmar |
| --- | --- | --- |
| Histórico de las cuatro sucursales | `SHEET_LA_REINA_ID`, `SHEET_PV_ID`, `SHEET_PT_ID`, `SHEET_BILBAO_ID` | Planilla, pestañas y último día de captura de cada local |
| Costos y mermas de Producción | `SHEET_PRODUCCION_ID` | Planilla y corte de Producción |
| Pedidos y productos de Producción | ConectOca con `SUPABASE_URL`, pedidos e ítems de pedido | Conexión autorizada y conciliación de ventas netas |
| Pan Externo | Proyecto separado con `CONTROLPAN_SUPABASE_URL`, salidas y pagos | Conexión autorizada y conciliación de los importes |
| Registros nuevos | Destino de Supabase con las migraciones del módulo | Rama de destino y acceso con sesión firmada y RLS |
| Informes programados | Netlify, Netlify Blobs y Resend | URL del sitio, interruptores, remitente verificado y grupos de destinatarios |

Las fechas de corte confirmadas se concilian por sucursal para el día anterior, el día del corte y el siguiente. Los traspasos se incorporan desde el corte de ambos locales y se comprueban con su ajuste de origen y destino.

Las funciones programadas del worktree transmiten la credencial del cron por cabecera. Distinguen informes omitidos, enviados y con entrega parcial. Una falla de lectura de los interruptores detiene el envío programado. Si la versión instalada registra la URL completa del cron, la rotación de esa credencial forma parte del cambio autorizado. Primero se valida la generación en vista previa y después se confirma una entrega a un destinatario de prueba autorizado.
