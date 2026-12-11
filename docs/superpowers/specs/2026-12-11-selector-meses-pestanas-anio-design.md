# Selector de meses: pestañas de año + grilla fija

**Fecha:** 2026-12-11
**Componente:** `src/components/ui/MonthMultiSelect.tsx`

## Problema

El selector de período de `/ventas` apila un bloque por año, y dentro de cada
bloque pone sólo los meses que tienen datos, en un `flex-wrap`. Eso produce dos
defectos que se agravan con el tiempo:

1. **El panel crece sin techo.** Un bloque nuevo por cada año que pasa. Con
   2025, 2026 y 2027 ya hay que scrollear dentro del dropdown.
2. **Las columnas no alinean.** 2025 tiene datos en Mar, Abr, Jun, Jul, Nov y
   Dic; los meses faltantes no dejan hueco, así que las filas quedan dentadas y
   cada año arma una grilla distinta.

Se ve descuidado y cuesta encontrar un mes puntual, porque su posición cambia
según qué meses tengan datos.

## Uso real que guía el diseño

Según el usuario: **el caso dominante por lejos es "este mes" o "cómo viene el
que entra"** — un solo mes, reciente. La comparación entre meses de años
distintos existe pero es puntual.

El plan original del componente
(`docs/superpowers/plans/2026-10-26-ventas-selector-meses-multiples.md`) tomó
como requisito las combinaciones **no contiguas entre años** (ej. Oct 2025 +
Oct 2026 + Oct 2027). Este rediseño lo conserva: cambia la navegación, no el
modelo de selección.

## Diseño

Pestañas de año arriba, grilla fija de 12 meses abajo. Un año visible por vez.

```
┌────────────────────────────────┐
│  2025   2026   2027            │  ← pestañas, la activa subrayada
│ ───────────────────────────────│
│  Ene  Feb  Mar  Abr            │
│  May  Jun  Jul  Ago            │  ← siempre 12 celdas, 4 columnas
│  Sep  Oct  Nov  Dic            │
│ ───────────────────────────────│
│  1 mes elegido en 2026 ›       │  ← sólo si hay selección en otro año
│  Todo el año        Limpiar    │
└────────────────────────────────┘
```

El aviso de otros años y los dos botones **no comparten fila**: el aviso es una
línea propia que aparece arriba de los botones sólo cuando corresponde, así
"Todo el año" y "Limpiar" quedan siempre en el mismo lugar. Con la selección
vacía, "Limpiar" se muestra deshabilitado en vez de desaparecer, para que el
pie no cambie de alto.

### Reglas

1. **Pestañas en orden cronológico**, el año más viejo a la izquierda. La fila
   no envuelve: si no entran, scrollea en horizontal. El panel nunca crece en
   alto, tenga 3 años de historia o diez.

2. **Año inicial al abrir:** el del mes seleccionado más reciente. Sin
   selección, el año más reciente con datos.

3. **Cambiar de pestaña no modifica la selección.** Si quedan meses elegidos en
   otro año, el pie lo indica ("1 mes elegido en 2026 ›") y el texto es un botón
   que salta a ese año. Así la comparación entre años sigue disponible sin
   ocupar el lugar principal.

4. **Meses sin datos: deshabilitados, no ausentes.** Se pintan apagados y no
   responden al click, pero ocupan su celda. Es lo que mantiene las columnas
   alineadas y la posición de cada mes estable entre años.

### Cambio de comportamiento: "Todos" → "Todo el año"

Hoy "Todos" selecciona todos los meses de todos los años de una. Con pestañas
eso seleccionaría meses que el usuario no está viendo, así que se acota al año
visible y se renombra **"Todo el año"**: selecciona los meses **con datos** del
año activo, sin tocar la selección de otros años.

"Ninguno" se renombra **"Limpiar"** y mantiene su alcance global: borra la
selección completa, de todos los años. Es la vía de escape cuando el pie avisa
que hay meses elegidos en un año que no estás mirando.

Decisión tomada explícitamente con el usuario; la alternativa (conservar un
"Todos" global) se descartó por invisible.

### Fuera de alcance

- **Atajos** ("Este mes", "Mes que viene", "Últimos 3"): propuestos y
  descartados por el usuario. El panel queda con menos cosas que entender.
- El trigger del dropdown (`Período · Dic 2026`) y su `formatLabel` no cambian.
- `PeriodSelect.tsx` no se toca: es otro componente, lo usan Dashboard, Merma y
  Factor Índice.

## Interfaz y alcance técnico

Los props del componente **no cambian**:

```ts
interface MonthMultiSelectProps {
  mesesDisponibles: string[];   // "YYYY-MM", cualquier orden
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  label?: string;
}
```

Todo el rediseño es interno. La única call site,
`src/app/ventas/page.tsx:1437`, queda intacta. No hay cambios de backend.

### Estado interno nuevo

`anioActivo: string` — qué pestaña se está viendo. Se inicializa con la regla 2
y se recalcula cuando el panel se abre, no en cada render, para no pisar la
pestaña que el usuario eligió a mano mientras el panel está abierto.

### Funciones puras a extraer

El componente no tiene tests. Se extraen las dos piezas con lógica real para
poder cubrirlas:

- `aniosDisponibles(mesesDisponibles: string[]): string[]` — años únicos,
  ordenados ascendente.
- `anioInicial(selected: Set<string>, mesesDisponibles: string[]): string` —
  regla 2, con sus bordes: sin selección, sin meses disponibles, selección en un
  año que ya no tiene datos.

El resto (grilla de 12, pintado de estados) es render y se verifica en pantalla.

## Testing

Archivo nuevo `src/components/ui/MonthMultiSelect.test.ts` para las funciones
puras:

- `aniosDisponibles` ordena ascendente y deduplica.
- `aniosDisponibles` con lista vacía devuelve `[]`.
- `anioInicial` devuelve el año del mes seleccionado más reciente.
- `anioInicial` sin selección devuelve el año más reciente con datos.
- `anioInicial` sin meses disponibles no rompe.
- `anioInicial` con una selección de un año sin datos disponibles cae en el año
  más reciente con datos.

Verificación visual en `/ventas`: 2025 (año incompleto, mayoría de celdas
apagadas), 2026 (completo) y 2027 (sólo Ene con datos), más el salto entre
pestañas conservando la selección.

## Riesgos

- **Regresión en la selección múltiple.** Es la función que el plan de octubre
  construyó a propósito. El pie que anuncia meses en otros años es justamente
  la mitigación: hace visible lo que antes se veía por estar todo apilado.
- **Un mes deshabilitado puede leerse como "roto"** en vez de "sin datos". Se
  mitiga con el contraste del estado apagado; si en uso resulta confuso, el
  paso siguiente sería un `title` explicativo, no volver a ocultarlos.
