# Plan de cierre de Gestión de Locales

**Objetivo** · Poner Gestión de Locales en operación con un catálogo de proveedores revisado, registros nuevos en Supabase y cifras conciliadas con el histórico. El alcance de cierre incluye el primer ciclo operativo y la validación de informes programados.

**Arquitectura** · Google Sheets aporta el histórico y Supabase recibe los registros nuevos desde el corte de cada sucursal. La agrupación de proveedores en análisis usa equivalencias aprobadas y conserva el texto original en el historial. El despliegue se apoya en Next.js, Supabase con RLS, Netlify y Resend.

**Punto de partida al 29 de noviembre de 2026** · `codex/gestion-locales`, con el fix de costos de Producción `28736ae` en local. Facturas, Traspasos, Cierre de Caja, Merma e Historial ya funcionan en el entorno aislado. Se verificó manualmente el alta, aprobación y fusión de proveedores ficticios en staging. La última ejecución local aprobó 359 pruebas Vitest y 53 de scripts, además de TypeScript y lint dirigido. Cinco pruebas remotas quedaron omitidas.

Las asignaciones son por rol. Confirmar una persona para Finanzas, una por sucursal y una para infraestructura antes del piloto.

| Orden | Frente | Responsable propuesto | Hito de salida |
| --- | --- | --- | --- |
| 1 | Preparar y aprobar el maestro de proveedores | Desarrollo prepara, Finanzas decide | Lista de nombres oficiales y equivalencias revisadas |
| 2 | Cargar catálogos y validar agrupación histórica | Desarrollo + Finanzas | Catálogo usable y rankings conciliados |
| En paralelo con 1 y 2 | Confirmar destino y preparar la conexión de despliegue | Infraestructura + Desarrollo + Finanzas | Aplicación desplegable con fuentes reales y permisos verificados |
| 3 | Conciliar cada corte y ejecutar piloto | Finanzas + responsables de sucursal | Cifras aprobadas y flujos aceptados por rol |
| 4 | Habilitar operación, validar informes y cerrar | Infraestructura + Finanzas + responsables de sucursal | Primer ciclo conciliado y entrega de prueba confirmada |

## 1. Construir el maestro de proveedores

- [ ] **P1. Exportar e inventariar.** Desde el entorno autorizado de lectura, exportar `Facturas` de La Reina, Providencia (PV), Puente (PT), Bilbao y Producción por el período que Finanzas usa para comparar. Incluir Distribuidora como fuente de revisión si Finanzas quiere compartir el maestro con sus rankings. Inventariar además las entradas del catálogo y los proveedores de las facturas registradas en el entorno de destino, cuando existan. Registrar fuente, pestaña, fecha de exportación, rango y conteo de filas. Conservar por fila el texto de proveedor, origen, referencia de fila, importe y RUT únicamente si existe y está disponible para este uso. Guardar el material en una ubicación autorizada fuera de Git.
- [x] **P2. Obtener la primera lista.** Se ejecutó `node scripts/extraer-catalogos.mjs <filas.json> <salida.json>` sobre el inventario de Sheets. Se conciliaron 10.777 filas: 10.775 con proveedor, 2 sin proveedor. Los 373 textos originales quedaron en 284 grupos por mayúsculas y espacios, 66 con más de una variante.
- [x] **P3. Generar sugerencias por lote.** `node scripts/revisar-proveedores.mjs <filas.json> <directorio-privado-existente>` genera un documento de revisión y un JSON. Distingue RUT validado, coincidencias normalizadas, posibles errores de escritura y referencias internas. Mantiene las decisiones pendientes y ordena por monto y frecuencia, con referencias de fila. El inventario inicial produjo 18 pares, cuatro de posibles referencias internas, cinco por nombre normalizado y nueve por posible error de escritura. Repetir el análisis si se incorporan más fuentes o se acota el período.
- [x] **P3b. Medir qué falta contra el catálogo cargado.** `node scripts/pendientes-proveedores.mjs <filas.json> <catalogo.json> <directorio-privado>` cruza el inventario con el catálogo de staging por la clave del índice único y produce la tabla de decisión de P4 con la columna de vigencia ya calculada. Avisa además de entradas aprobadas que se parecen entre sí y de las que el inventario no respalda, que es donde aparecen las variantes de QA.
- [ ] **P4. Aprobar la lista con Finanzas.** Entregar una tabla con `variante`, `proveedor canónico`, `origen`, `apariciones`, `monto`, `evidencia`, `decisión`, `revisor` y `motivo`. Empezar por candidatos de mayor monto y frecuencia. Resolver cada grupo como fusionar, mantener separado o aplazar con responsable. Conservar el texto original para los casos aplazados. Verificar que cada variante aprobada apunte a una sola entrada canónica y que las entradas que representen entidades distintas queden separadas. Finanzas aprueba el lote y su cobertura, medida por filas y monto.

**Terminado cuando** Finanzas tiene una lista explícita de equivalencias aprobadas, nombres independientes y casos aplazados. El número de candidatos de revisión se obtiene en P2 y P3.

**Nada de esto afectó el comportamiento vigente de FinanzasOca, verificado el 11 de diciembre.** `master` está en `6125ae9`, igual local que remoto, y producción es `master` en Netlify. La rama `codex/gestion-locales` no está pusheada: el remoto sigue en `a4291a5`. El proyecto de producción `xxmiujtywnnlqmekakzq` tiene **cero** tablas `gestion_locales%`, así que la tabla de catálogos no existe ahí. El catálogo de staging sí cambió, y solo ahí: pasó de 73 aprobados y 18 descartados a 83 y 52. Eso no mueve ninguna cifra de FinanzasOca, por diseño: la columna `proveedor` de la tabla de facturas es `text` sin clave foránea al catálogo, y ninguna otra tabla referencia `gestion_locales_catalogos`. Fusionar retira la variante del selector y no reescribe ningún registro. Lo único que movería números es C3, que no se tocó.

Al 11 de diciembre, después de aplicar, **quedan 133 nombres por decidir, por 197.656.683 CLP**: 76 con facturas de los últimos tres meses que concentran 185.486.542, y 57 que suman 12.170.141 entre todos. Con los tres primeros se cubre la mitad del monto, encabezados por `san cristobal` con 67.098.487. La cobertura del catálogo subió del 77,0 % al 85,9 % de las filas y del 79,5 % al 85,0 % del monto.

### Inventario inicial de Sheets del 29 de noviembre de 2026

Se tomó todo el histórico disponible de `Facturas` para la primera revisión. El período de comparación y el cruce con los proveedores del destino Supabase quedan por confirmar con Finanzas e Infraestructura. Distribuidora queda pendiente de decisión de alcance. Se consultaron las columnas B, E, H e I por planilla y se conservaron las filas con proveedor o monto distinto de cero. Se encontraron cuatro filas sin vencimiento interpretable y catorce sin monto. La revisión usa el importe disponible para priorizar y no constituye una conciliación contable del período.

| Sucursal | Filas consultadas | Filas en inventario | Grupos de proveedor | Sin proveedor | Vencimientos observados |
| --- | ---: | ---: | ---: | ---: | --- |
| La Reina | 2–5.257 | 3.175 | 111 | 0 | 2025-11-03 a 2026-12-28 |
| PV | 2–2.969 | 1.978 | 89 | 0 | 2025-11-03 a 2027-01-07 |
| PT | 2–4.010 | 3.061 | 79 | 1 | 2025-03-03 a 2026-12-24 |
| Bilbao | 2–3.024 | 1.848 | 73 | 1 | 2025-11-01 a 2026-12-27 |
| Producción | 3–990 | 715 | 59 | 0 | 2025-11-23 a 2026-12-26 |

Los grupos por sucursal comparten nombres. Las filas originales y la lista de revisión se guardaron en un directorio local privado fuera del repositorio. El material del 29 de noviembre se perdió al cerrar la sesión, así que desde el 9 de diciembre vive en `~/.local/share/finanzaoca-gestion-locales/`, con permisos `700` y cada archivo en `600`. Contiene el inventario de filas, la lista de revisión, la lectura del catálogo de staging y el documento de pendientes. Nada de eso entra al repositorio; para regenerarlo hacen falta las credenciales de Google Sheets.

### Primer lote confirmado

Matías confirmó ocho grupos, incluidos Panadería y Pastelería y Distribuidora Oca. Se simularon 21 altas, 8 aprobaciones y 13 fusiones con `scripts/simular-lote-proveedores.mjs` sobre una lectura del catálogo de staging. El resultado fue cero conflictos y cero operaciones adicionales en una segunda pasada simulada.

El lote combinado de ocho grupos confirmados y 60 grupos de mayúsculas o espacios se aplicó el 29 de noviembre mediante la API del preview de staging. La lectura posterior verificó 68 nombres aprobados, 13 variantes fusionadas a sus destinos y las dos entradas previas conservadas. Matías confirmó después los cuatro pares pendientes. Se aplicó y verificó un segundo lote con cuatro aprobaciones y cuatro fusiones. El total cargado en staging es de 72 nombres aprobados y 17 variantes fusionadas, además de las dos entradas previas. Quedan por definir los proveedores vigentes del resto del inventario, probar los selectores con ambos roles y agrupar los proveedores en informes históricos.

### Lo que falta decidir, medido el 9 de diciembre de 2026

Se reexportó el inventario completo de `Facturas` y se cruzó con el catálogo leído de la rama `gestion-locales-staging`. El inventario creció a 11.094 filas con proveedor y 286 nombres, 319 filas más que el 29 de noviembre. El catálogo de staging confirmó 73 entradas aprobadas y 18 descartadas, de las cuales una de cada grupo es la variante ficticia de QA.

| Medida | Valor |
| --- | ---: |
| Nombres del inventario | 286 |
| Ya aprobados | 70 |
| Ya fusionados | 17 |
| **Por decidir** | **199** |
| Filas cubiertas por el catálogo | 8.547 de 11.094 (77,0 %) |
| Monto cubierto por el catálogo | 1.082.267.912 de 1.361.867.408 CLP (79,5 %) |
| Monto por decidir | 279.150.095 CLP |

Los 87 nombres resueltos cubren cerca del 80 % del gasto: lo que falta es la cola larga. De los 199 por decidir, 122 tienen facturas de los últimos tres meses y 77 no. Los diez primeros por monto concentran la mitad de lo pendiente, encabezados por `san cristobal` con 67.098.487 CLP en 59 facturas de PV y Producción, vigente hasta enero de 2027.

Dos puntos que la revisión anterior no podía ver y conviene llevar a Finanzas:

- **`PALTA` y `PALTAS`, y `VERDURA` y `VERDURAS`, están aprobados por separado.** Son singular y plural del mismo valor. Las heurísticas del 29 de noviembre no los proponen porque el chequeo de digitación exige al menos ocho caracteres y `nameKey` no normaliza el plural. El cruce ahora los marca con la evidencia `singular y plural`.
- **Varios nombres del catálogo son productos, no proveedores** (`PALTA`, `VERDURA`, `Huevos`, `Aceituna`, `Cabritas`, `PILAS`, `AGUA BIDON`, `MANI CONFITADO`, `Frutos Secos`), y entre los pendientes hay proveedores reales con el mismo producto en el nombre, como `PALTA RODITO` y `RICARDO PALTAS`. Decidir si esas entradas genéricas se conservan o se mapean a proveedores reales cambia el ranking histórico y conviene resolverlo antes de C3.

El ejercicio no encontró ningún pendiente cuyo nombre normalizado coincida con una entrada ya aprobada: los dos lotes anteriores ya absorbieron esas equivalencias.

### Tercer lote, aplicado y verificado el 11 de diciembre

**Aplicado en staging el 11 de diciembre y verificado.** Se aplicó desde el preview local con la sesión de administrador de Matías, para que cada operación quedara en el historial con su actor; no se escribió por SQL con `service_role`, que habría salteado la auditoría. El catálogo pasó de 91 entradas (73 aprobadas, 18 descartadas) a **135 (86 aprobadas, 49 descartadas) y cero pendientes**.

Resultado contra lo simulado, operación por operación: **39 altas, 15 aprobaciones y 24 fusiones, cero errores y cero salteadas**, exactamente las 78 previstas. Una segunda pasada del mismo lote dio **cero operaciones**, que es la comprobación de idempotencia que pide C1. Después se aplicaron las reversiones: cinco altas, dos aprobaciones y ocho resoluciones, incluido el reapunte de `aceitunas` de `Aceituna` a `Deleite aceitunas`, hecho **antes** de descartar `Aceituna` para que la fusión no apuntara ni un instante a una entrada descartada.

Por último se descartó la entrada de QA. `QA Catálogo Codex mx172d9a` era la única aprobada sin ninguna fila en el inventario: la variante ficticia que la sesión del 28 de noviembre creó para probar el circuito. C1 pide no promover las variantes de QA. Se descartó **sin destino**, que es lo correcto porque no es alias de nadie, y antes se soltó su variante `QA Catálogo Codex mx172d9a SpA`, que estaba fusionada dentro de ella y habría quedado apuntando a una entrada descartada. Con eso el catálogo llegó a 84 aprobadas y 51 descartadas.

Descartar sin destino retira la entrada del selector y, igual que una fusión, no toca ninguna factura guardada.

### Vigencia de lo ya aprobado

Se pasó el filtro de vigencia sobre las aprobadas, resolviendo primero las fusiones para que la actividad de un canónico incluya la de sus variantes. **Quince de las 85 llevaban dos meses o más sin una factura.** La que pesa es `Chiper`: 259 facturas por 102.673.378 CLP en los cuatro locales, el 91 % del monto dormido. No se fue apagando —venía con 50 a 60 facturas mensuales— sino que **se cortó en seco a mediados de abril de 2026**, con último vencimiento el 20 de abril. Eso parece un cambio de proveedor o de plataforma, y los 23 millones mensuales que movía deberían aparecer bajo otro nombre entre los pendientes: vale identificarlo al resolverlos.

Matías decidió descartar `Chiper` y conservar el resto, incluidos `Gas Pasteleria` y `activos pasteleria`. El criterio para los demás es que descartar un proveedor que vuelve obliga a recrearlo, y dejarlo en el selector cuesta poco. El catálogo quedó en **135 entradas, 83 aprobadas y 52 descartadas**. Matías confirmó después que Chiper dejó de ser proveedor en abril y que no hubo reemplazo, así que la hipótesis de que sus 23 millones mensuales reaparecían bajo otro nombre entre los pendientes queda descartada.

### Decisión: el catálogo sale en MVP con 83 proveedores

El 11 de diciembre Matías decidió **no esperar a decidir los 133 nombres restantes** y operar con los 83 proveedores ya identificados. Es una decisión razonable y el diseño la soporta, por dos propiedades que se verificaron en el código antes de tomarla:

- **Un perfil de local puede agregar un proveedor nuevo sin esperar a nadie.** El `POST` de `src/app/api/gestion-locales/catalogos/route.ts` solo pide ser actor de registros; el rol de administrador se exige únicamente en el `PATCH` que resuelve. La entrada nace `pendiente` y el formulario avisa «Se agregó y queda pendiente de revisión».
- **Un proveedor fuera del catálogo no bloquea cargar la factura.** El campo de `CatalogoSelect.tsx` es un `<input>` con `<datalist>`, no un `<select>`: la lista sugiere, no restringe, y la columna `proveedor` de la tabla sigue siendo texto libre.

Con eso, el 85 % del gasto se elige de la lista y el 15 % restante se escribe como hoy, sin fricción nueva. El riesgo que queda es el conocido: cada nombre tipeado a mano puede nacer como una variante más, que es exactamente el problema que esta limpieza vino a resolver. Lo que lo contiene es la cola de pendientes, así que **antes de abrir el MVP a los locales hay que acordar quién la revisa y con qué frecuencia** (C2). Sin dueño de esa cola, el catálogo se vuelve a ensuciar al ritmo al que se cargan facturas.

Queda diferido, por orden de impacto: decidir los 133 nombres (197.656.683 CLP, de los cuales 185 millones son los 76 vigentes), C3, y los otros tres catálogos de C4.

Después se cerró el último par de singular y plural: Matías confirmó que `VERDURA` y `VERDURAS` son lo mismo. Ambos estaban aprobados, así que es otra reversión; el canónico es `VERDURA`, el más usado, con 80 facturas en PT y PV contra 45 en La Reina y Bilbao. El catálogo quedó en **135 entradas, 85 aprobadas y 50 descartadas**, y **ya no queda ningún par de singular y plural entre las aprobadas**: la clase de problema que abrió el aviso `aprobadosParecidos` está cerrada.

Verificación de integridad sobre las 135 entradas: **cero fusiones apuntando a algo que no esté aprobado, cero entradas incoherentes y cero pendientes**. En la UI, el `datalist` de «Proveedor o emisor» ofrece una opción por entrada aprobada —86 antes de cerrar `VERDURAS`, 85 después— con `Savory` y `Nestle Froneri` presentes y separados —la distinción más delicada del día— y sin ninguna de las 26 variantes fusionadas ni de los traspasos comprobados. Sin errores de consola.

Matías confirmó veintiún grupos. El lote está en el directorio privado y simula **78 operaciones: 39 altas, 15 aprobaciones y 24 fusiones, con cero conflictos y cero operaciones en la segunda pasada**. Las reversiones van en su propio archivo y el simulador rechaza sus cinco entradas con el motivo `Variante resuelta previamente`, que es lo que tiene que hacer: cada una deshace una decisión del lote anterior y se aplica a mano con su motivo.

`moldes pasteleria`, `Gas Pasteleria` y `activos pasteleria` entran como gastos de Producción, no como traspasos: Matías aclaró que son gastos de la pastelería. Se aprueban tal cual para que el selector los ofrezca y nadie vuelva a inventar variantes, aunque sean categorías de gasto y no proveedores con nombre propio.

| Canónico | Absorbe |
| --- | --- |
| `PALTA` | `PALTA ESP` |
| `PALTA RODITO` | `rodito paltas` |
| `RICARDO PALTAS` | `palta ricardo salazar` |
| `PALTAS MIGUEL` | — |
| `Piyan` | `bazar piyan`, `MARY LUZ BAZAR`, `bazar y electronica` |
| `CAROZZI` | `COSTA CAROZZI/ TAURUS`, `Taurus` |
| `Café Marley` | `INSUMOS CAFE` |
| `Savory` | `froneri helados`, `FRONERI (SAVORY)` |
| `Chinos` | — |
| `Helados de Perro` | `Helados Perro`, `HELADO PERROS` |
| `Ghali` | `GHALI KOMBUCHA` |
| `CIAL` | `WINTER` |
| `Bosque luz (Matacaña)` | `RESACA` |
| `Castellana` | `LA CASTELLANA`, `COLIUMO` |
| `Huevos Cordillera` | `hernan benjamin huevos`, `queso de cabra` |
| `huevos francisco` | — |
| `Distribuidora Oca` | `frutos secos dist`, `FRUTOS OCA`, `distribudoca` |
| `moldes pasteleria` | — |
| `Gas Pasteleria` | — |
| `activos pasteleria` | — |
| `SOPROLE` | `soprole quesos` |

La decisión de fondo en paltas fue **unir variantes y no proveedores**: los genéricos quedan juntos y cada proveedor con nombre propio conserva su entrada, para no perder la comparación de precios entre proveedores de palta. `paltifrut` no se toca.

Quedaron fuera del lote, cada uno por su razón:

- **`PALTAS` dentro de `PALTA`.** Es la única pieza de la decisión que el simulador rechaza, con el motivo `Variante resuelta previamente`: `PALTAS` ya está aprobado, así que fusionarlo revierte una aprobación del lote anterior. El guard está bien puesto y no se esquiva; va en su propio lote, como reversión explícita.
- **Soprole y Nestlé.** En espera. Son dos empresas distintas y entre las dos son 31 M. `soprole quesos` es el único de los cinco nombres que viene de Producción.
- **`Aceituna`, `DELEITE` y `aceitunas`.** Matías pidió que el canónico se llame `Deleite aceitunas`. Las tres entradas van al lote de reversiones: `Aceituna` está aprobado y `aceitunas` ya está fusionado dentro de él, así que hay que reapuntarlo o queda colgando de una entrada descartada.
- **`Casa Costa`, `kombuchacha` y `Patricio Cantillana ACEITUNAS`.** Se parecen a grupos confirmados pero nadie los nombró, y los tres tienen nombre propio. Siguen pendientes.

### Los traspasos escritos como proveedor, medidos el 9 de diciembre

Matías señaló que **todo nombre que mencione un local, OCA o un préstamo es un traspaso y no un proveedor**, y que resolver eso es el motivo del módulo. El inventario tiene 34 nombres así. Medidos contra el gasto total del inventario, 1.361.867.408 CLP:

| Grupo | Nombres | Facturas | Monto CLP | Del gasto |
| --- | ---: | ---: | ---: | ---: |
| Ya aprobados como internos | 5 | 2.796 | 242.425.461 | 17,8 % |
| Traspasos sin discusión | 15 | 123 | 3.288.386 | 0,2 % |
| Proveedor con sufijo de local | 9 | 40 | 3.423.486 | 0,3 % |
| Compras internas de Producción | 4 | 11 | 313.092 | 0,0 % |

**El 18 % del gasto del inventario es movimiento interno**, y casi todo está en dos entradas que el catálogo ya aprobó a propósito: el grupo `Panadería y Pastelería` con 183.141.085 CLP en 2.256 facturas, y `Distribuidora Oca` con el resto. Los nombres con forma de préstamo son muchos pero chicos: 3,3 millones entre los quince.

Lo que hace el código hoy, verificado: `normalizeProveedorName` unifica las variantes de Panadería para que no aparezcan como tres proveedores distintos en Top Proveedores, en `src/lib/data/gastos.ts` y en `src/app/api/ventas/handler.ts`. **No hay ninguna exclusión por ser compra interna.** La consecuencia es que el proveedor más grande del tablero es la propia empresa. Para el gasto de un local aislado eso es correcto, porque comprarle a Producción le cuesta plata de verdad; en la vista consolidada y en el ranking no lo es. Separar una cosa de la otra es trabajo de C3 y no se tocó.

Los quince nombres con forma de traspaso quedaron **fuera del tercer lote**: no están en el catálogo, así que no crearlos alcanza para que el selector no los ofrezca y no hace falta rechazarlos. Los nueve con sufijo de local quedaron pendientes porque no todos son lo mismo: `COMECH.PV` tiene 22 facturas por 3.474.268 CLP registradas en PT y sigue activo en diciembre, lo que se parece más a una sucursal del proveedor que a un traspaso, mientras que `COLUN P.V`, `SAVORY P.V` y `EUROPASTRY P.V` tienen monto negativo, que es la forma de un descargo entre locales.

### Decisiones del 11 de diciembre

**Lo que viene de la Distribuidora se escribe `Distribuidora Oca`.** `frutos secos dist` (PT) y `FRUTOS OCA` (PV) se fusionan ahí, igual que el typo `distribudoca` (Producción, 5 facturas), que había quedado suelto al lado del `distribuidoca` ya fusionado.

**`Frutos Secos` queda como el único proveedor universal de frutos secos** y no se toca. Cada local lo escribía distinto: el 93 % de `Frutos Secos` es Bilbao, PT empezó a escribir `frutos secos dist` y PV `FRUTOS OCA`. El gasto que antes tomaba Bilbao lo asume Producción de ahora en adelante, pero eso no es asunto del catálogo: la sucursal es un campo aparte de la factura. La instrucción explícita fue **no tocar nada hacia atrás**, y eso es justamente lo que el catálogo garantiza: fusionar retira la variante del selector y no reescribe ningún registro guardado.

**Froneri se parte en dos y la distinción es deliberada.** El lado de helados, `froneri helados` y `FRONERI (SAVORY)`, va a `Savory`. El lado de lácteos, `froneri lacteos`, va con `NESTLE LACTEOS` y `Nestle` a un canónico nuevo, `Nestle Froneri`. Una revisión anterior de esta misma sesión había mandado `froneri lacteos` a `Savory` por parecido de nombre; está mal y se corrigió.

**`COMECH.PV` es un traspaso de Comech a PV**, confirmado el 11 de diciembre, así que sale del catálogo y no se crea. Era el más grande del grupo con sufijo de local: 22 facturas por 3.474.268 CLP registradas en PT y activo en diciembre. Después de eso Matías pidió aplicar la misma regla a los ocho restantes con sufijo de local: `COLUN P.V`, `SAVORY P.V`, `EUROPASTRY P.V`, `SUK BILBAO`, `SUK P.T`, `SUK P.V`, `EVERCRISP P.V` y `tienda chinos PV`. Con eso los traspasos que quedan fuera del catálogo son **24 nombres, 163 facturas y 6.711.872 CLP**, listados en `traspasos-fuera-del-catalogo.json` del directorio privado.

**`Soprole Nestle` fue un mal enrolamiento**: era Nestlé, así que va a `Nestle Froneri` y no a `SOPROLE`. `soprole quesos` sí va a `SOPROLE`.

**`PALTIFRUT` está muerto**: 28 facturas por 2.154.495 CLP en La Reina, PT y PV, y ninguna en los últimos dos meses; el último vencimiento es del 12 de agosto de 2026. Igual `Nestle`, cuya última factura venció el 29 de septiembre, y `NESTLE LACTEOS` en PT, cortado en octubre. Las cifras históricas de un nombre no dicen si sigue vigente; hay que mirar el último vencimiento.

Los canónicos de `Castellana` y `Huevos Cordillera` se eligieron por volumen de facturas, no por razón social: conviene confirmarlos antes de aplicar, porque es el nombre que van a mostrar los informes. `BOSQUE LUZ` parece la razón social de `RESACA` y `hernan benjamin` la persona detrás de `Huevos Cordillera`, que además vende queso de cabra, así que ese canónico puede quedar angosto.

## 2. Cargar y verificar catálogos

- [x] **C1. Preparar una carga idempotente.** Cumplido el 11 de diciembre: el lote se simuló con `scripts/simular-lote-proveedores.mjs`, se aplicó desde el preview con la sesión de administrador y una segunda pasada dio cero operaciones. Las variantes de QA se excluyeron y además se descartaron las que habían quedado cargadas. Usar `src/lib/gestion-locales/catalogo-store.ts` y `supabase/migrations/20261128120000_gestion_locales_catalogos.sql` como contrato. Preparar una simulación que liste altas, aprobaciones, fusiones, entradas existentes y conflictos. Usar coincidencia exacta con la clave normalizada del catálogo. Si hace falta automatizar, usar operaciones administrativas auditadas y destino explícito. Cada fusión debe apuntar a una entrada aprobada del mismo catálogo y quedar registrada con su motivo. Ejecutar dos veces en staging y comprobar que la segunda pasada no agrega entradas ni eventos duplicados. Excluir variantes de QA de la lista que se promueve.
- [ ] **C2. Validar con los usuarios que registran.** Cargar primero una muestra aprobada en staging y probarla desde Facturas con un administrador y un perfil local. Buscar por nombre, seleccionar un proveedor frecuente y comprobar que una variante fusionada ya no se ofrece. Probar el flujo de alta pendiente para un proveedor nuevo y acordar quién revisa la cola de Catálogos y con qué frecuencia. Cargar el resto del lote de proveedores en staging tras aprobar la muestra. Guardar el resumen de la simulación y el resultado efectivo.
- [ ] **C3. Unificar los rankings históricos.** La fusión actual retira una variante del selector; la agrupación de los registros ya guardados requiere una capa de lectura. Propuesta para el cierre: resolver por equivalencias aprobadas antes de agrupar, con un único criterio para Sheets y Supabase. Inventariar consumidores en `src/app/api/ventas/handler.ts`, `src/lib/data/gastos.ts`, `src/app/api/produccion-data/handler.ts`, `src/app/api/distribuidora-data/route.ts` y `src/app/api/informes/generate/handler.ts`. Revisar también los filtros que identifican Distribuidora Oca y otras compras internas. Conservar el texto original en los registros e historial, y usar el nombre canónico en análisis. Validar destinos inválidos o ciclos y mantener visible la variante original si no hay una equivalencia aprobada. Probar con dos variantes de una entidad, dos entidades parecidas, un proveedor desconocido y un traspaso.
- [x] **C4. Completar los otros tres catálogos.** Cargados y verificados en staging el 12 de diciembre. Se exportaron las 2.505 filas de `MERMA` de las cinco planillas, con dos layouts distintos: los locales llevan producto, tipo, monto y fecha desde la fila 2, y Producción tiene el encabezado en la fila 2 con columnas propias. El extractor ahora separa a la persona que retiró, que era el hueco conocido.

  | Catálogo | Valores del histórico | Cargados | Fusiones |
  | --- | ---: | ---: | ---: |
  | `tipo_merma` | 17 | 6 | 1 |
  | `producto_merma` | 171 | 37 | 4 |
  | `persona_retiro` | 26 | 5 | 13 |

  Los tres se simularon con cero conflictos y cero operaciones en la segunda pasada, y se aplicaron desde el preview con la sesión de administrador. Verificado en el formulario de Merma: 6 tipos, 37 productos en lista desplazable y cero pendientes.

  **La persona que retiró.** Confirmado lo que el plan anticipaba: en las 535 filas corporativas la columna de producto no anota un producto sino a quién se le entregó, y cada local escribe a la misma persona distinto —PT antepone «DON», La Reina usa apodos, PV el nombre—. Cinco personas absorben 18 grafías y cubren el 94,6 % de esas filas. Dos equivalencias no se deducen del texto y las aportó Matías: `VALE` es Niko y `MACA` es Fernando. Queda anotado que ambos apodos **conviven en PT con el otro nombre de la misma persona a lo largo de todo el período**, en vez de sucederse en el tiempo; es compatible con dos apodos en uso simultáneo, pero si alguna vez las cifras por persona no cuadran, ese es el primer lugar donde mirar. Los 10 valores corporativos que no son personas (`Otros`, `Desayuno`, `asado`, `p.v`, `Tomate`, `coca mini`, `INTEGRACION OCA`, `Limon`, `Palta`, `VARIOS`) no se cargaron: son filas donde se anotó qué se entregó en vez de a quién.

  **Criterio de corte.** Los tipos se limitaron a los seis reales; los nueve de una sola aparición que son productos o notas en la columna equivocada no se crearon. Los productos se limitaron al núcleo de cinco apariciones o más: 37 entradas que cubren el 88,6 % de las filas. Lo excepcional se escribe a mano y entra como pendiente.

  **Duplicados evitados.** Antes de cargar aparecieron cinco pares que son el mismo valor escrito distinto y que la clave del catálogo no colapsa porque no normaliza tildes ni plurales: `Produccion`/`Producción`, `platano`/`Plátano`, `PAPAS`/`papa`, `empanada`/`Empanadas` y `Sopaipillas`/`sopaipilla`. Cargarlos por separado habría repetido en merma el problema que se acababa de limpiar en proveedores.

- [x] **C4 ter. El producto se ofrece según el tipo de merma.** Cargando una merma de Verdura el selector ofrecía igual `QUEQUE` y `Soprole`, que son de Produccion y de Productos, porque la lista de productos era una sola y plana. La migración `20261212120000_gestion_locales_producto_pertenece_a_tipo.sql` agrega la pertenencia, el panel de administración la asigna y la decisión queda en el historial como cualquier otra.

  La pertenencia es **opcional a propósito**: un producto sin tipo se sigue ofreciendo para todos, así nada queda inalcanzable mientras se completan, y un tipo que no está en el catálogo no filtra nada en vez de dejar el campo vacío. `Otros` quedó deliberadamente sin tipo, por comodín.

  Se sembraron las 36 asignaciones con el tipo dominante de cada producto en el histórico. El resultado en el formulario: Verdura pasa de 37 opciones a 15, Produccion ofrece 16, Productos 7 y Fruta 2. `Producción` con tilde filtra igual que sin ella.

  Dos cosas que aparecieron al construirlo y conviene no repetir:
  - **La ruta del relay es `/catalogos/tipo`, sin guion bajo.** La expresión de prefijos que corre antes de la tabla de rutas solo admite minúsculas, así que `/asignar_tipo` daría 404 aunque esté listada. Es una vuelta de tuerca de la trampa ya documentada.
  - **La siembra asignó el tipo a la variante descartada `Plátano` en vez de a `platano`**, porque el script mapeaba los productos con una clave que ignora tildes y las dos colisionaban. Se corrigió con dos operaciones auditadas. Al normalizar para buscar una entrada conviene usar la clave del índice único, no la aproximada.

- [x] **C4 quater. Verdura y Fruta se unifican en `Verdura/Fruta`.** Los locales nunca se pusieron de acuerdo en si la fruta iba en uno o en otro —`Naranja` tenía 62 filas en Verdura y 12 en Fruta, `Pera` al revés— y el histórico quedaba partido. Matías decidió un solo tipo. Quedan cinco: `Corporativo`, `Otros`, `Produccion`, `Productos` y `Verdura/Fruta`.

  Fusionar un tipo dejaba a sus productos apuntando a una entrada descartada, así que el tipo ya no se ofrecía y esos productos no coincidían con ninguno: solo aparecían con el campo vacío. La migración `20261212130000_gestion_locales_fusionar_tipo_arrastra_productos.sql` hace que **la fusión los arrastre al destino**, con un evento por producto, y rechaza descartar un tipo sin destino mientras tenga productos, porque los dejaría igual de huérfanos. Verificado con PGlite sobre las migraciones reales. Al aplicarlo, los 14 productos de Verdura y el de Fruta viajaron solos: 15 en el tipo nuevo, cero huérfanos.

  Faltaba una segunda mitad que apareció al verificar: escribir a mano el nombre viejo dejaba la lista en un solo producto, porque el tipo descartado seguía coincidiendo por nombre y filtraba por un id al que ya no apunta nadie. Ahora **un tipo fusionado resuelve a su destino**, igual que las variantes de un proveedor: escribir `Verdura` o `Fruta` ofrece las mismas 16 opciones que `Verdura/Fruta`.

- [ ] **C4 bis. Lo que quedó fuera de la carga inicial de merma.** Tres cosas, todas deliberadas y ninguna bloqueante, porque el campo acepta texto libre y lo nuevo entra como pendiente.
  - **Los 134 productos de menos de cinco apariciones**, que son el 11,4 % de las filas. Revisar la cola cuando haya un par de meses de uso real: lo que se repita en el formulario nuevo merece entrar, lo que no, no.
  - **Los nueve tipos de una sola aparición** que son productos o notas en la columna del tipo. Si alguno vuelve a aparecer, es señal de que falta un tipo real, no de que haya que crearlo tal cual.
  - **Los 10 valores corporativos que no son personas.** Vale decidir si `Otros` merece una entrada propia para los retiros sin dueño identificado, o si conviene exigir siempre una persona.
  - **Probar Merma con un perfil de local**, no solo con administrador, incluyendo un retiro corporativo de punta a punta. La carga se verificó con administrador.

**Terminado cuando** los selectores funcionan con ambos roles y una comparación antes/después confirma que solo cambia la agrupación de proveedores. El total de gastos, las ventas, el margen y el tratamiento de traspasos y compras internas deben cuadrar al peso en la muestra. El lote queda listo para aplicarse al destino aprobado durante el despliegue.

## 3. Preparar destino y cortes reales

**Fecha objetivo de corte.** El 31 de diciembre de 2026 es el último día previsto de carga en Google Sheets. Desde el 1 de enero de 2027, los registros nuevos se ingresan en Gestión de Locales y se guardan en Supabase. Los registros ya ingresados conservan Sheets como su fuente histórica. Cada registro se carga y se cuenta una sola vez.

- [ ] **D1. Aprobar una matriz de transición.** Para La Reina, PV, PT, Bilbao y Producción, registrar planilla y pestañas, responsable, último día de ingreso en Sheets, primer día de ingreso en Supabase y tratamiento de registros ya digitados tras el corte. Definir el destino exacto de escritura y quién administra sus permisos. Dejar documentadas las sucursales que se mantienen temporalmente en Sheets. Usar las fechas de corte reales aprobadas por Finanzas.
- [ ] **D2. Preparar el transporte desplegable.** El acceso actual en `src/lib/gestion-locales/records-staging.ts` depende de un relay local y configuración del equipo de desarrollo. Definir e implementar el transporte de servidor hacia el destino autorizado, reutilizando `src/lib/gestion-locales/access-token.ts` y la sesión firmada. Usar credenciales de servidor en el entorno de despliegue, una clave publicable y tokens acotados por rol y sucursal para operaciones de usuarios. Aplicar en servidor la habilitación de escritura por sucursal para que el piloto pueda convivir con locales que siguen en Sheets. Probar el rechazo de configuración incompleta y de solicitudes fuera de alcance o de sucursales aún inactivas. Verificar lectura y escritura con RLS desde la instancia desplegada.
- [ ] **D3. Revisar y ensayar las migraciones.** Comparar las once migraciones del módulo en `supabase/migrations/` con el estado del destino. Registrar el orden, el respaldo verificable y los pasos de recuperación. Conciliar el estado `MIGRATIONS_FAILED` que figura en el handoff de staging con el historial y el esquema antes de usarlo como referencia de despliegue. Ensayar la aplicación en un entorno autorizado y confirmar tablas, funciones, permisos y carga de catálogos. Cualquier cambio posterior de esquema debe incorporarse al mismo inventario.
- [ ] **D4. Conectar históricos y análisis reales.** Revisar las rutas actualmente ligadas a la vista aislada en `src/lib/gestion-locales/analysis-preview.ts` y los handlers de Ventas, Cierre de Caja, Merma, Producción e Informes. Conectar el lector híbrido al despliegue con cortes configurados por sucursal y origen trazable por registro. Probar que el generador programado use las mismas fuentes con acceso de servidor de solo lectura, sin requerir una sesión interactiva. Verificar por separado los costos y mermas de Producción, las ventas netas de ConectOca y Pan Externo. Revisar la conciliación con Distribuidora para evitar contar sus ventas por duplicado. Actualizar la descripción de las fuentes y la regla vigente de Facturas en `docs/gestion-locales.md` cuando se valide el flujo desplegable.
  - En la conciliación, el corte de ingreso determina la fuente del registro. El vencimiento sigue determinando el mes del gasto. Una factura ingresada en Sheets en diciembre que vence en enero se cuenta una vez en enero desde Sheets. Los locales sin corte siguen operando en Sheets. Aplicar traspasos confirmados desde el corte de ambas sucursales y preservar los ajustes históricos.
  - La revisión previa encontró una omisión de costos, corregida en `28736ae`. Al conectar las fuentes reales, volver a comprobar que las facturas históricas etiquetadas `INGRESO` sumen como gasto según la regla vigente y que las ventas de los locales provengan de Cierre de Caja.

**Terminado cuando** el entorno de validación reproduce el flujo de despliegue con configuración propia, fuentes verificadas y evidencia de permisos. La fecha del piloto depende de D1, D2, D3 y D4.

## 4. Conciliar y ejecutar el piloto

- [ ] **V1. Conciliar los cortes.** Comparar por sucursal el día anterior, el día del corte y el siguiente para Facturas, Cierre de Caja y Merma. Registrar conteos, montos y origen esperado por día. En el mes del corte, comprobar los totales de tablero, Ventas, Factor Índice, Producción e Informes en las vistas que correspondan. Incluir una factura histórica `INGRESO` y comprobar que sus efectos se reflejen en gastos y margen con ventas de Cierre de Caja. Conciliar un traspaso entre dos locales con fecha de corte distinta antes y después del segundo corte, comprobando origen, destino y consolidado. Incluir un local sin corte y contrastar un período histórico de control. Documentar diferencias justificadas y resolver con Finanzas las que queden abiertas.
- [ ] **V2. Validar permisos y flujos operativos.** Ensayar como administrador, usuarios locales y perfil de Producción. Recorrer login y cambio de área, carga y filtros de factura, corrección y anulación con historial, períodos, confirmación de traspaso, cierre de caja, merma y catálogos. Probar escritorio y móvil en los formularios más usados. Probar contra la API y RLS con sesiones y tokens de cada rol, sin `service_role`. Verificar el rechazo de lectura y escritura entre sucursales, la visibilidad de traspasos solo para participantes y administradores, y la confirmación solo por receptor o administrador. Repetir la confirmación y comprobar un único ajuste y evento de confirmación, con aplicación atómica.
- [ ] **V3. Verificar la rama candidata.** Incorporar el fix local `28736ae` y la evidencia de la prueba manual de catálogos en la rama de revisión. Ejecutar los comandos de verificación del [handoff](../../gestion-locales-handoff-28-noviembre.md#verificación), las pruebas remotas autorizadas y `npm run build` en un entorno controlado. Registrar el SHA de la rama candidata, los resultados y la aprobación de Finanzas y de la sucursal piloto.

**Terminado cuando** hay un acta de piloto con la matriz de permisos y los montos conciliados para cada fuente y corte. Repetir la validación de cada sucursal antes de su activación.

## 5. Habilitar operación e informes

- [ ] **S1. Preparar el cambio.** Obtener autorización de despliegue, fijar ventana y responsables, y acordar cómo suspender nuevas escrituras si falla la conciliación. Registrar el último folio o cierre de Sheets y el primer registro esperado en Supabase. Definir cómo preservar y conciliar los registros capturados durante una reversión para evitar reingresarlos dos veces.
- [ ] **S2. Activar primero una sucursal.** Aplicar las migraciones y la carga aprobada al destino autorizado. Verificar el resultado contra la simulación. Desplegar con el corte de la sucursal piloto y hacer una comprobación de apertura con el responsable. Después del primer cierre conciliado, activar las siguientes sucursales según la matriz y registrar su primer cierre.
- [ ] **S3. Habilitar informes programados.** Coordinar con infraestructura la pausa de los disparadores afectados hasta poder desplegar el arreglo del cron. Confirmar que la versión activa de `netlify/functions/report-weekly.mts`, `netlify/functions/report-monthly.mts` y `/api/informes/cron` envía la credencial por cabecera. Rotar `CRON_SECRET` después de desplegar ese arreglo y antes de reactivar envíos. Validar interruptores de Netlify Blobs, sitio, remitente de Resend y destinatario de prueba autorizado. Generar vista previa, verificar una entrega controlada y activar los grupos definitivos según aprobación.
- [ ] **S4. Cerrar el primer ciclo.** Verificar el primer cierre de cada sucursal activa y el primer ciclo de informes habilitado. Entregar una guía breve para registrar, tramitar correcciones, aprobar o fusionar proveedores y escalar problemas. Dejar una lista con responsable para los casos de proveedores aplazados y las incidencias pendientes.

**Cierre del proyecto** · Sucursales acordadas operando con cortes conciliados, catálogo aprobado con mantenimiento asignado, permisos comprobados e informes validados. Finanzas y el responsable operativo aceptan el resultado con la evidencia del primer ciclo.
