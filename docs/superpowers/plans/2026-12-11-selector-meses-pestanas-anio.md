# Selector de meses con pestañas de año Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar los bloques apilados por año del selector de período de `/ventas` por una pestaña de año con una grilla fija de 12 meses, donde los meses sin datos quedan deshabilitados en vez de desaparecer.

**Architecture:** Todo el cambio es interno a `src/components/ui/MonthMultiSelect.tsx`. Se agrega un estado `anioActivo` que decide qué año se ve, y se extraen dos funciones puras (`aniosDisponibles`, `anioInicial`) para poder testear la lógica de navegación sin montar el componente. Los props no cambian, así que la única call site (`src/app/ventas/page.tsx:1437`) queda intacta.

**Tech Stack:** Next.js, React, TypeScript, TailwindCSS, clsx, lucide-react, Vitest. Sin librerías nuevas.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-12-11-selector-meses-pestanas-anio-design.md`.
- Los props de `MonthMultiSelect` NO cambian: `mesesDisponibles: string[]`, `selected: Set<string>`, `onChange: (next: Set<string>) => void`, `label?: string`.
- No se toca `src/app/ventas/page.tsx` — ni una línea.
- No se toca `src/components/ui/PeriodSelect.tsx` — es otro componente, lo usan Dashboard, Merma y Factor Índice.
- No se toca `src/components/ui/MesPicker.tsx` — es el selector de Producción y Distribuidora, otro componente.
- No hay cambios de backend.
- El trigger del dropdown y su `formatLabel` quedan exactamente como están.
- Cada task termina con `npx tsc --noEmit | grep '^src/'` sin salida y `npm test` en verde.
- Los errores de `codex-security/` en `tsc` son preexistentes y NO cuentan: ese directorio está en `.gitignore`. Filtrar siempre por `^src/`.

---

## File Structure

- Modify: `src/components/ui/MonthMultiSelect.tsx` — se agregan dos funciones puras exportadas y se reescribe el cuerpo del panel (tabs + grilla + pie). El trigger y los helpers de label (`esContiguo`, `labelMes`, `formatLabel`) no se tocan.
- Create: `src/components/ui/MonthMultiSelect.test.ts` — tests de las dos funciones puras.

---

### Task 1: Funciones puras de navegación de año

Antes de tocar el render, se extrae y se cubre la lógica que decide qué años existen y en cuál abrir. Al terminar este task el componente sigue viéndose exactamente igual que hoy — sólo gana dos exports con tests.

**Files:**
- Modify: `src/components/ui/MonthMultiSelect.tsx`
- Test: `src/components/ui/MonthMultiSelect.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `aniosDisponibles(mesesDisponibles: string[]): string[]` — años únicos de cuatro dígitos, ordenados ascendente.
  - `anioInicial(selected: Set<string>, mesesDisponibles: string[]): string` — el año en el que abrir el panel.

- [ ] **Step 1: Escribir el test que falla**

Crear `src/components/ui/MonthMultiSelect.test.ts` con este contenido completo:

```ts
import { describe, expect, test } from 'vitest';
import { aniosDisponibles, anioInicial } from './MonthMultiSelect';

describe('aniosDisponibles', () => {
  test('devuelve los años únicos, ordenados de más viejo a más nuevo', () => {
    const meses = ['2026-03', '2025-11', '2026-01', '2027-01', '2025-04'];
    expect(aniosDisponibles(meses)).toEqual(['2025', '2026', '2027']);
  });

  test('con la lista vacía devuelve una lista vacía', () => {
    expect(aniosDisponibles([])).toEqual([]);
  });

  test('ignora entradas que no tengan un año de cuatro dígitos', () => {
    expect(aniosDisponibles(['2026-05', '', 'basura'])).toEqual(['2026']);
  });
});

describe('anioInicial', () => {
  const meses = ['2025-11', '2026-01', '2026-12', '2027-01'];

  test('abre en el año del mes seleccionado más reciente', () => {
    expect(anioInicial(new Set(['2025-11']), meses)).toBe('2025');
    // Con selección en varios años manda el más reciente.
    expect(anioInicial(new Set(['2025-11', '2026-12']), meses)).toBe('2026');
  });

  test('sin selección abre en el año más reciente con datos', () => {
    expect(anioInicial(new Set(), meses)).toBe('2027');
  });

  test('sin meses disponibles no rompe: devuelve el año en curso', () => {
    const esperado = String(new Date().getFullYear());
    expect(anioInicial(new Set(), [])).toBe(esperado);
  });

  test('si lo seleccionado es de un año que ya no tiene datos, cae en el más reciente', () => {
    expect(anioInicial(new Set(['2019-06']), meses)).toBe('2027');
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/components/ui/MonthMultiSelect.test.ts`
Expected: FAIL — el módulo no exporta `aniosDisponibles` ni `anioInicial`.

- [ ] **Step 3: Implementar las dos funciones**

En `src/components/ui/MonthMultiSelect.tsx`, insertar justo después de la función `formatLabel` y antes de `export default function MonthMultiSelect`:

```tsx
/**
 * Años únicos presentes en la lista de meses, de más viejo a más nuevo.
 * Es el orden en que se dibujan las pestañas.
 */
export function aniosDisponibles(mesesDisponibles: string[]): string[] {
  const anios = new Set<string>();
  for (const m of mesesDisponibles) {
    const anio = m.slice(0, 4);
    if (/^\d{4}$/.test(anio)) anios.add(anio);
  }
  return [...anios].sort();
}

/**
 * En qué año abrir el panel: el del mes elegido más reciente, para que el
 * usuario caiga parado sobre lo que ya tiene seleccionado.
 *
 * Si no hay nada elegido —o lo elegido quedó en un año que ya no tiene datos,
 * que puede pasar si la planilla cambia— abre en el año más reciente con
 * datos. Sin ningún mes disponible devuelve el año en curso, que es lo único
 * sensato que se puede mostrar.
 */
export function anioInicial(selected: Set<string>, mesesDisponibles: string[]): string {
  const anios = aniosDisponibles(mesesDisponibles);
  const ordenados = [...selected].sort();
  const ultimo = ordenados[ordenados.length - 1];
  const anioDeUltimo = ultimo?.slice(0, 4);
  if (anioDeUltimo && anios.includes(anioDeUltimo)) return anioDeUltimo;
  return anios[anios.length - 1] ?? String(new Date().getFullYear());
}
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/components/ui/MonthMultiSelect.test.ts`
Expected: PASS — 7 tests.

- [ ] **Step 5: Verificar que no se rompió nada más**

Run: `npx tsc --noEmit 2>&1 | grep '^src/' ; npm test`
Expected: el `grep` no imprime nada y la suite completa queda en verde.

- [ ] **Step 6: Commit**

```bash
git add src/components/ui/MonthMultiSelect.tsx src/components/ui/MonthMultiSelect.test.ts
git commit -m "refactor: extraer la lógica de año del selector de meses a funciones puras"
```

---

### Task 2: Pestañas de año y grilla fija de 12

Reemplaza el cuerpo del panel. El trigger, los helpers de label y los props no se tocan.

**Files:**
- Modify: `src/components/ui/MonthMultiSelect.tsx`

**Interfaces:**
- Consumes: `aniosDisponibles`, `anioInicial` del Task 1.
- Produces: nada que otro task use.

- [ ] **Step 1: Agregar el estado del año activo y sus efectos**

Dentro de `MonthMultiSelect`, localizar:

```tsx
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
```

Reemplazar por:

```tsx
  const [open, setOpen] = useState(false);
  const [anioActivo, setAnioActivo] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
```

Después del `useEffect` que cierra el panel al hacer click afuera, agregar estos dos:

```tsx
  // Posicionarse en el año que corresponde, SÓLO al abrir. Si esto se
  // recalculara en cada render, pisaría la pestaña que el usuario acaba de
  // elegir a mano apenas tocara un mes.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setAnioActivo(anioInicial(selected, mesesDisponibles));
    // selected y mesesDisponibles quedan fuera a propósito: sólo importan en
    // el momento de abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Con muchos años la fila de pestañas scrollea; traer la activa a la vista
  // para que nunca quede cortada contra el borde.
  useEffect(() => {
    if (!open) return;
    tabsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [open, anioActivo]);
```

- [ ] **Step 2: Reemplazar los valores derivados**

Localizar y BORRAR este bloque, que agrupaba los meses por año para los bloques apilados:

```tsx
  const porAnio = new Map<string, string[]>();
  for (const m of [...mesesDisponibles].sort()) {
    const anio = m.slice(0, 4);
    if (!porAnio.has(anio)) porAnio.set(anio, []);
    porAnio.get(anio)!.push(m);
  }
```

En su lugar, insertar (debajo de `const ordenados = [...selected].sort();`):

```tsx
  const anios = aniosDisponibles(mesesDisponibles);
  const conDatos = new Set(mesesDisponibles);
  // Antes de la primera apertura `anioActivo` está vacío; el fallback evita
  // renderizar una grilla sin año mientras tanto.
  const anioVisible = anioActivo || anios[anios.length - 1] || String(new Date().getFullYear());

  // Meses elegidos que no están en la pestaña visible. Sostienen el aviso del
  // pie, que es lo que evita que una selección multi-año se vuelva invisible.
  const enOtrosAnios = ordenados.filter(m => m.slice(0, 4) !== anioVisible);
  const anioDelAviso = enOtrosAnios[enOtrosAnios.length - 1]?.slice(0, 4);

  function seleccionarTodoElAnio() {
    const next = new Set(selected);
    for (const m of mesesDisponibles) if (m.slice(0, 4) === anioVisible) next.add(m);
    onChange(next);
  }
```

- [ ] **Step 3: Reemplazar el cuerpo del panel**

Localizar el `<div>` del panel abierto (el que empieza con `{open && (`) y reemplazar TODO su contenido interno — desde el `<div className="flex items-center gap-2 mb-3">` de los botones Todos/Ninguno hasta el cierre del `.map` de años — por:

```tsx
          {/* Pestañas de año, de más viejo a más nuevo. No envuelven: con
              muchos años scrollean en horizontal, así el panel nunca crece
              en alto. */}
          <div
            ref={tabsRef}
            role="tablist"
            aria-label="Año"
            className="flex gap-1 mb-3 overflow-x-auto scrollbar-none"
            style={{ borderBottom: '1px solid var(--border)' }}
          >
            {anios.map(a => {
              const activa = a === anioVisible;
              return (
                <button
                  key={a}
                  type="button"
                  role="tab"
                  aria-selected={activa}
                  onClick={() => setAnioActivo(a)}
                  className={clsx(
                    'text-[11px] font-semibold px-2.5 py-1.5 shrink-0 border-b-2 -mb-px transition-colors',
                    activa
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent hover:text-blue-600',
                  )}
                  style={activa ? undefined : { color: 'var(--text-3)' }}
                >
                  {a}
                </button>
              );
            })}
          </div>

          {/* Grilla fija de 12: los meses sin datos ocupan su celda apagados,
              así las columnas alinean y cada mes está siempre en el mismo
              lugar, mire el año que mire. */}
          <div className="grid grid-cols-4 gap-1.5">
            {Array.from({ length: 12 }, (_, i) => {
              const mes = i + 1;
              const key = `${anioVisible}-${String(mes).padStart(2, '0')}`;
              const disponible = conDatos.has(key);
              const activo = selected.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!disponible}
                  aria-pressed={activo}
                  title={disponible ? undefined : 'Sin facturas cargadas en este mes'}
                  onClick={() => toggleMes(key)}
                  className={clsx(
                    'text-[11px] font-medium rounded-lg px-2 py-1.5 border transition-colors',
                    !disponible
                      ? 'border-transparent cursor-default'
                      : activo
                        ? 'bg-blue-50 dark:bg-blue-950 border-transparent text-blue-600 dark:text-blue-400 font-bold'
                        : 'bg-white border-gray-200 text-gray-600 hover:border-blue-400 hover:text-blue-600',
                  )}
                  style={!disponible ? { color: 'var(--text-3)', opacity: 0.35 } : undefined}
                >
                  {MESES_ABREV[mes]}
                </button>
              );
            })}
          </div>

          {/* Aviso de selección fuera de la pestaña visible. Línea propia, no
              comparte fila con los botones, para que el pie no se mueva. */}
          {anioDelAviso && (
            <button
              type="button"
              onClick={() => setAnioActivo(anioDelAviso)}
              className="mt-2.5 w-full text-left text-[10.5px] font-semibold text-blue-600 dark:text-blue-400"
            >
              {enOtrosAnios.length === 1
                ? `1 mes elegido en ${anioDelAviso} ›`
                : `${enOtrosAnios.length} meses elegidos en otros años ›`}
            </button>
          )}

          <div className="flex items-center gap-2 mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--border)' }}>
            <button
              type="button"
              onClick={seleccionarTodoElAnio}
              className="flex-1 text-[11px] font-medium rounded-lg px-2 py-1.5 border border-gray-200 hover:border-blue-400 hover:text-blue-600 transition-colors"
              style={{ color: 'var(--text-2)' }}
            >
              Todo el año
            </button>
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={() => onChange(new Set())}
              className="flex-1 text-[11px] font-medium rounded-lg px-2 py-1.5 border border-gray-200 enabled:hover:border-red-400 enabled:hover:text-red-500 disabled:opacity-40 disabled:cursor-default transition-colors"
              style={{ color: 'var(--text-2)' }}
            >
              Limpiar
            </button>
          </div>
```

- [ ] **Step 4: Ajustar el ancho del panel**

Localizar en el `className` del panel abierto:

```tsx
          className="absolute left-0 top-full mt-1.5 rounded-xl z-50 p-3 w-[280px] max-h-[360px] overflow-y-auto"
```

Reemplazar por (la grilla ya no necesita scroll vertical: mide siempre lo mismo):

```tsx
          className="absolute left-0 top-full mt-1.5 rounded-xl z-50 p-3 w-[280px]"
```

- [ ] **Step 5: Verificar tipos, lint y tests**

Run: `npx tsc --noEmit 2>&1 | grep '^src/' ; npx eslint src/components/ui/MonthMultiSelect.tsx ; npm test`
Expected: el `grep` no imprime nada; eslint sin errores nuevos; la suite en verde.

Si eslint se queja de que `MESES_ABREV` o algún helper quedó sin uso, borrar lo que de verdad ya no se usa — pero `esContiguo`, `labelMes` y `formatLabel` SÍ se siguen usando, los consume el trigger.

- [ ] **Step 6: Verificación visual en `/ventas`**

Levantar el server (`preview_start` con la config `dashboard`, o `npm run dev`) y entrar a `/ventas` con un usuario con sesión. Abrir el selector "Período" y comprobar:

1. Se ve UNA pestaña por año (2025, 2026, 2027), de izquierda a derecha, y una grilla de 12 celdas en 4 columnas.
2. El panel abre en la pestaña del mes que estaba seleccionado.
3. En 2025 los meses sin datos (Ene, Feb, May, Ago, Sep, Oct) están apagados y no responden al click.
4. Elegir Dic 2026, cambiar a la pestaña 2027: la selección de 2026 NO se borra y aparece el aviso "1 mes elegido en 2026 ›". Clickear el aviso vuelve a 2026.
5. "Todo el año" selecciona sólo los meses con datos del año visible.
6. "Limpiar" arranca deshabilitado sin selección y borra todo cuando hay.
7. El trigger sigue mostrando el label de siempre ("Dic 2026", "Dic 2026 – Ene 2027", "3 meses").

- [ ] **Step 7: Commit**

```bash
git add src/components/ui/MonthMultiSelect.tsx
git commit -m "feat: el selector de meses pasa a pestañas de año con grilla fija de 12"
```

---

## Self-Review

Cobertura del spec, sección por sección:

| Requisito del spec | Dónde se implementa |
|---|---|
| Pestañas cronológicas, más viejo a la izquierda | Task 2, Step 3 (`anios` viene ordenado ascendente de `aniosDisponibles`) |
| Scroll horizontal, sin crecer en alto | Task 2, Step 3 (`overflow-x-auto` + `shrink-0`) y Step 4 (se saca `max-h`/`overflow-y`) |
| Año inicial = el del mes elegido más reciente | Task 1 (`anioInicial`) + Task 2, Step 1 (efecto al abrir) |
| Cambiar de pestaña no borra la selección | Task 2, Step 1: `setAnioActivo` sólo cambia la vista, nunca llama a `onChange` |
| Aviso de meses en otros años, clickeable | Task 2, Step 3 (`anioDelAviso`) |
| Meses sin datos deshabilitados, no ausentes | Task 2, Step 3 (`disabled={!disponible}`, grilla de 12 fija) |
| "Todos" → "Todo el año", acotado al año visible | Task 2, Step 2 (`seleccionarTodoElAnio`) y Step 3 |
| "Ninguno" → "Limpiar", global, deshabilitado si no hay selección | Task 2, Step 3 |
| El aviso no comparte fila con los botones | Task 2, Step 3: el aviso es un `<button>` de ancho completo arriba del `<div>` de los botones |
| Props sin cambios, call site intacta | Global Constraints + ningún step toca `ventas/page.tsx` |
| Tests de las funciones puras | Task 1, Step 1 (7 tests, cubre los 6 casos del spec más uno de entradas basura) |
