# Venta real de Producción — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que Producción reporte como venta solo el pan a clientes externos, y que su gasto deje de sumar al total consolidado, para que el costo del pan se cuente una sola vez.

**Architecture:** La venta que Producción le hace a las sucursales por ConectOca es intercompañía: el local ya anota esa misma plata como gasto propio bajo el proveedor `Panadería y Pastelería`. Hoy el dashboard suma la venta ficticia *y* los insumos de Producción encima de ese gasto del local, así que el error se compensa por casualidad. La corrección es simétrica: la venta ConectOca pasa a ser "volumen producido" (visible, no sumable) y el gasto de Producción pasa a referencial, exactamente el trato que ya tiene Distribuidora. Las Facturas de los locales no se tocan.

**Tech Stack:** Next.js 16 (App Router), TypeScript, React, Vitest + @testing-library/react, Recharts, Supabase, Google Sheets API.

## Global Constraints

- Las Facturas de los locales y su Índice 60 **no se tocan** en ninguna tarea.
- El gasto de Producción se sigue mostrando en `gastosPorSucursal['Producción']`; lo único que cambia es que deja de entrar en los totales.
- Todo lo que hoy se calcula contra `kpi.totalVentas` dentro de la página de Producción pasa a calcularse contra `kpi.volumenProducido`. Nada de porcentajes contra la venta externa sola.
- Distribuidora no cambia: ya es referencial (`src/app/page.tsx:313`, `src/app/page.tsx:440`).
- Los tests nuevos de funciones puras siguen la convención de `src/app/api/produccion-data/route.test.ts`: mockear `@/lib/google-sheets`, `@/lib/supabase`, `@/lib/supabase-controlpan` y `@/lib/auth-api` a nivel de módulo para evitar que `server-only` rompa bajo Vitest.
- Suite completa: `npm test`. Debe quedar verde al final de cada tarea.

---

### Task 1: Separar venta interna de venta externa en el API

**Files:**
- Modify: `src/app/api/produccion-data/route.ts:114-121` (agregar función nueva después de `calcularVentasPorMes`)
- Modify: `src/app/api/produccion-data/route.ts:672-683` (KPIs y series)
- Modify: `src/app/api/produccion-data/route.ts:807-809` (`rentabilidadFinDeMes`)
- Modify: `src/app/api/produccion-data/route.ts:827-828` (respuesta JSON)
- Test: `src/app/api/produccion-data/route.test.ts`

**Interfaces:**
- Produces: `calcularVentasExternasPorMes(panExternoPorMes: Record<string, number>): { key: string; mes: string; ventas: number }[]` — exportada desde `src/app/api/produccion-data/route.ts`. La consume el handler `GET` de este mismo archivo y, vía el campo `ventasExternasPorMes` de la respuesta JSON, la Task 3 en `src/app/page.tsx`.
- Produces: campos nuevos en la respuesta JSON — `kpi.ventasInternas: number`, `kpi.volumenProducido: number`, `ventasExternasPorMes`. Los consumen la Task 3 (`src/app/page.tsx`) y la Task 4 (`src/app/produccion/page.tsx`).
- `kpi.totalVentas` cambia de significado: pasa de "ConectOca + pan externo" a "solo pan externo". `ventasPorMes` **no** cambia: sigue siendo el volumen mensual, y lo usa el gráfico de la página de Producción.

- [ ] **Step 1: Escribir el test que falla**

Agregar al final de `src/app/api/produccion-data/route.test.ts`:

```ts
describe('calcularVentasExternasPorMes', () => {
  test('devuelve un punto por mes con pan externo, ordenado por mes', () => {
    const resultado = calcularVentasExternasPorMes({ '2026-09': 517000, '2026-08': 430000 });
    expect(resultado.map(v => v.key)).toEqual(['2026-08', '2026-09']);
    expect(resultado.map(v => v.ventas)).toEqual([430000, 517000]);
  });

  test('cada punto trae la etiqueta de mes legible', () => {
    const resultado = calcularVentasExternasPorMes({ '2026-09': 517000 });
    expect(resultado[0].mes).toEqual(expect.any(String));
    expect(resultado[0].mes.length).toBeGreaterThan(0);
  });

  test('sin pan externo no hay ventas', () => {
    expect(calcularVentasExternasPorMes({})).toEqual([]);
  });
});
```

Y cambiar la línea 14 del mismo archivo:

```ts
import { calcularVentasPorMes, fetchControlPan } from './route';
```

por:

```ts
import { calcularVentasExternasPorMes, calcularVentasPorMes, fetchControlPan } from './route';
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/app/api/produccion-data/route.test.ts`
Expected: FAIL — `calcularVentasExternasPorMes is not a function` (no está exportada todavía).

- [ ] **Step 3: Agregar la función**

En `src/app/api/produccion-data/route.ts`, justo después del cierre de `calcularVentasPorMes` (línea 121, la `}` que cierra la función) y antes del comentario `// ── Rango de fechas ──`, insertar:

```ts
/**
 * Venta real de Producción por mes: solo el pan a clientes externos.
 *
 * Lo que Producción le vende a las sucursales por ConectOca no es venta del
 * grupo — la sucursal registra esa misma plata como costo propio (proveedor
 * "Panadería y Pastelería", ver normalizeProveedorName en
 * src/lib/data/parsers.ts), así que contarla acá la duplicaría. Lo único que
 * entra plata de afuera es el pan externo (Control Pan).
 *
 * Distinta de calcularVentasPorMes, que devuelve el VOLUMEN producido
 * (interno + externo) y solo sirve para los ratios de la página de Producción.
 */
export function calcularVentasExternasPorMes(
  panExternoPorMes: Record<string, number>,
): { key: string; mes: string; ventas: number }[] {
  return Object.entries(panExternoPorMes)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, monto]) => {
      const [anio, mes] = key.split('-');
      return { key, mes: getMesLabel(parseInt(mes), parseInt(anio)), ventas: monto };
    });
}
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/app/api/produccion-data/route.test.ts`
Expected: PASS (3 tests nuevos, 10 en total en el archivo).

- [ ] **Step 5: Cambiar los KPIs del handler GET**

En `src/app/api/produccion-data/route.ts`, reemplazar las líneas 672-683, que hoy dicen:

```ts
    const ventasConectOca = totalOrdersSum - bebidasItems;
    const totalPedidos    = orders.length;
    // Pan externo: se usa deuda total generada (= lo vendido, independiente de cobro)
    const panExternoKpi   = controlPan?.kpi.totalDeudaGenerada ?? 0;
    const totalVentas     = ventasConectOca + panExternoKpi;
    const rentabilidad    = totalVentas > 0
      ? Math.round(((totalVentas - totalCostos - totalMerma) / totalVentas) * 100)
      : 0;

    // ── Ventas por mes: (orders.total - bebidas del mes real) + pan externo del mes ──
    const panExternoPorMes = controlPan?.deudaPorMes ?? {};
    const ventasPorMes = calcularVentasPorMes(orders, items, productCategoryMap, categoriasExcluidas, panExternoPorMes);
```

por:

```ts
    // Venta intercompañía: lo que Producción le vende a las sucursales por
    // ConectOca, ya neto de la rama Distribuidora (ver esCategoriaDistribuidora).
    const ventasInternas  = totalOrdersSum - bebidasItems;
    const totalPedidos    = orders.length;
    // Pan externo: se usa deuda total generada (= lo vendido, independiente de cobro)
    const panExternoKpi   = controlPan?.kpi.totalDeudaGenerada ?? 0;
    // Venta real del grupo = SOLO la externa. La venta a las sucursales no es
    // plata que entre de afuera: el local ya la anota como costo propio
    // (proveedor "Panadería y Pastelería"), así que sumarla acá la duplicaría.
    const totalVentas      = panExternoKpi;
    // Volumen producido: base de TODOS los ratios de la página de Producción
    // (% de costos, % de merma, rentabilidad, participación por producto,
    // ticket promedio). Nunca entra en un total consolidado.
    const volumenProducido = ventasInternas + panExternoKpi;
    const rentabilidad    = volumenProducido > 0
      ? Math.round(((volumenProducido - totalCostos - totalMerma) / volumenProducido) * 100)
      : 0;

    // ── Series por mes ───────────────────────────────────────────────────────
    // ventasPorMes = volumen producido, para el gráfico de la página de
    // Producción. ventasExternasPorMes = lo único que puede sumar al dashboard.
    const panExternoPorMes = controlPan?.deudaPorMes ?? {};
    const ventasPorMes = calcularVentasPorMes(orders, items, productCategoryMap, categoriasExcluidas, panExternoPorMes);
    const ventasExternasPorMes = calcularVentasExternasPorMes(panExternoPorMes);
```

- [ ] **Step 6: Corregir `rentabilidadFinDeMes`**

En el mismo archivo, reemplazar las líneas 807-809, que hoy dicen:

```ts
    const rentabilidadFinDeMes = totalVentas > 0
      ? Math.round(((totalVentas - totalCostosFinDeMes - totalMerma) / totalVentas) * 100)
      : 0;
```

por:

```ts
    const rentabilidadFinDeMes = volumenProducido > 0
      ? Math.round(((volumenProducido - totalCostosFinDeMes - totalMerma) / volumenProducido) * 100)
      : 0;
```

- [ ] **Step 7: Exponer los campos nuevos en la respuesta**

En el mismo archivo, reemplazar las líneas 827-828, que hoy dicen:

```ts
      kpi: { totalVentas, totalCostos, totalMerma, rentabilidad, totalPedidos, totalUnidades },
      ventasPorMes,
```

por:

```ts
      kpi: { totalVentas, ventasInternas, volumenProducido, totalCostos, totalMerma, rentabilidad, totalPedidos, totalUnidades },
      ventasPorMes,
      ventasExternasPorMes,
```

- [ ] **Step 8: Verificar que compila y que la suite sigue verde**

Run: `npx tsc --noEmit --skipLibCheck -p tsconfig.json`
Expected: sin errores en `src/app/api/produccion-data/route.ts`. Si aparece `error TS2688: Cannot find type definition file for 'estree 2'`, es un problema preexistente del entorno (una carpeta duplicada en `node_modules/@types`), no de este cambio — ignorarlo.

Run: `npm test`
Expected: todos los tests PASS.

- [ ] **Step 9: Commit**

```bash
git add src/app/api/produccion-data/route.ts src/app/api/produccion-data/route.test.ts
git commit -m "feat: separar venta interna de venta externa en el API de Producción"
```

---

### Task 2: Marcar gastos referenciales en el Resumen por Sucursal

**Files:**
- Modify: `src/components/dashboard/ResumenSucursales.tsx:16-41` (prop nueva y cálculo del total)
- Modify: `src/components/dashboard/ResumenSucursales.tsx:65-89` (render de la fila)
- Test: `src/components/dashboard/ResumenSucursales.test.tsx` (crear)

**Interfaces:**
- Produces: prop opcional `gastosReferenciales?: string[]` en `ResumenSucursalesProps`. La pasa la Task 3 desde `src/app/page.tsx`. Es aditiva: omitirla deja el comportamiento actual intacto.

**Por qué hace falta:** el componente calcula su propio total de gastos (líneas 33-35) sumando toda unidad que tenga ventas. Hoy Distribuidora queda afuera "de rebote", porque no tiene ventas. Producción sí va a tener venta externa, así que entraría al total del pie aunque `src/app/page.tsx` deje de sumarla — y el pie contradiría a la tarjeta KPI. Por eso el distintivo tiene que calificar al gasto, no a la fila: `SOLO GASTOS` no sirve, Producción sí tiene una venta real que mostrar.

- [ ] **Step 1: Escribir el test que falla**

Crear `src/components/dashboard/ResumenSucursales.test.tsx`:

```tsx
import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import ResumenSucursales from './ResumenSucursales';

const distribucion = [
  { nombre: 'La Reina',   valor: 1_000_000, porcentaje: 67, color: '#3B82F6' },
  { nombre: 'Producción', valor:   500_000, porcentaje: 33, color: '#10B981' },
];
const gastosPorSucursal = {
  'La Reina':   { gastos: 400_000 },
  'Producción': { gastos: 900_000 },
};

describe('ResumenSucursales', () => {
  test('sin gastosReferenciales suma todas las unidades con ventas al total', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    // 400.000 + 900.000
    expect(screen.getByText('$1.300.000')).toBeInTheDocument();
  });

  test('una unidad referencial muestra su gasto pero no entra en el total del pie', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    expect(screen.getByText('$900.000')).toBeInTheDocument();  // se sigue mostrando
    expect(screen.getByText('$400.000')).toBeInTheDocument();  // total del pie = solo La Reina
    expect(screen.queryByText('$1.300.000')).not.toBeInTheDocument();
  });

  test('una unidad referencial no muestra Índice 60', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    // La Reina sí tiene índice (400.000 / 1.000.000 = 40,0%)
    expect(screen.getByText('40.0%')).toBeInTheDocument();
    // Producción no: 900.000 / 500.000 no significa nada
    expect(within(filaProduccion).queryByText(/%$/)).not.toBeInTheDocument();
  });

  test('marca el gasto referencial con la etiqueta "ref."', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    expect(within(filaProduccion).getByText('ref.')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/components/dashboard/ResumenSucursales.test.tsx`
Expected: FAIL — el primer test pasa, pero los tres con `gastosReferenciales` fallan: la prop no existe, así que el total sigue siendo `$1.300.000` y no aparece `ref.`.

- [ ] **Step 3: Agregar la prop y excluirla del total**

En `src/components/dashboard/ResumenSucursales.tsx`, reemplazar las líneas 16-39, que hoy dicen:

```tsx
interface ResumenSucursalesProps {
  distribucion: SucursalRow[];
  gastosPorSucursal: Record<string, { gastos: number }>;
  totalVentas: number;
  loading: boolean;
}

export default function ResumenSucursales({
  distribucion, gastosPorSucursal, totalVentas, loading,
}: ResumenSucursalesProps) {
  if (loading) return <Skeleton className="h-full min-h-[200px]" />;

  // Unidades que aportan gastos pero no ventas (hoy: Distribuidora, que
  // vende a costo a los locales — su gasto ya está contado en las Facturas
  // de cada local, por eso se muestra como fila referencial pero NO entra
  // en el total del pie, igual que en "Gastos Totales" del dashboard).
  const conVentas  = new Set(distribucion.map(d => d.nombre));
  const totalGastos = Object.entries(gastosPorSucursal)
    .filter(([nombre]) => conVentas.has(nombre))
    .reduce((s, [, v]) => s + v.gastos, 0);
  const soloGastos = Object.entries(gastosPorSucursal)
    .filter(([nombre, v]) => !conVentas.has(nombre) && v.gastos > 0)
    .sort(([, a], [, b]) => b.gastos - a.gastos)
    .map(([nombre, v]) => ({ nombre, gastos: v.gastos }));
```

por:

```tsx
interface ResumenSucursalesProps {
  distribucion: SucursalRow[];
  gastosPorSucursal: Record<string, { gastos: number }>;
  totalVentas: number;
  loading: boolean;
  /**
   * Unidades cuyo gasto se muestra pero NO suma al total del pie: su costo ya
   * está contado en las Facturas del local que les compró. Hoy: Producción,
   * que le vende pan a las sucursales a costo. Distinto de las filas "solo
   * gastos" (Distribuidora), que ni siquiera tienen venta propia que mostrar.
   */
  gastosReferenciales?: string[];
}

export default function ResumenSucursales({
  distribucion, gastosPorSucursal, totalVentas, loading, gastosReferenciales = [],
}: ResumenSucursalesProps) {
  if (loading) return <Skeleton className="h-full min-h-[200px]" />;

  // Unidades que aportan gastos pero no ventas (hoy: Distribuidora, que
  // vende a costo a los locales — su gasto ya está contado en las Facturas
  // de cada local, por eso se muestra como fila referencial pero NO entra
  // en el total del pie, igual que en "Gastos Totales" del dashboard).
  const referenciales = new Set(gastosReferenciales);
  const conVentas  = new Set(distribucion.map(d => d.nombre));
  const totalGastos = Object.entries(gastosPorSucursal)
    .filter(([nombre]) => conVentas.has(nombre) && !referenciales.has(nombre))
    .reduce((s, [, v]) => s + v.gastos, 0);
  const soloGastos = Object.entries(gastosPorSucursal)
    .filter(([nombre, v]) => !conVentas.has(nombre) && v.gastos > 0)
    .sort(([, a], [, b]) => b.gastos - a.gastos)
    .map(([nombre, v]) => ({ nombre, gastos: v.gastos }));
```

- [ ] **Step 4: Marcar la fila referencial en el render**

En el mismo archivo, reemplazar las líneas 65-89 (del `{distribucion.map((suc) => {` hasta el `</td>` que cierra la celda de Índice 60), que hoy dicen:

```tsx
            {distribucion.map((suc) => {
              const gastos = gastosPorSucursal[suc.nombre]?.gastos ?? 0;
              const indice = suc.valor > 0 ? (gastos / suc.valor) * 100 : null;
              const indiceOk = indice !== null && indice <= 50;
              return (
                <tr key={suc.nombre} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: suc.color }} />
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{suc.nombre}</span>
                    </div>
                  </td>
                  <td className="py-2.5 text-right font-semibold text-gray-900 dark:text-white">
                    {formatCLPInt(suc.valor)}
                  </td>
                  <td className="py-2.5 text-right text-red-500 dark:text-red-400 font-medium hidden sm:table-cell">
                    {gastos > 0 ? formatCLPInt(gastos) : '—'}
                  </td>
                  <td className="py-2.5 text-right hidden md:table-cell">
                    {indice !== null ? (
                      <span className={`font-semibold ${indiceOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
                        {indice.toFixed(1)}%
                      </span>
                    ) : '—'}
                  </td>
```

por:

```tsx
            {distribucion.map((suc) => {
              const gastos = gastosPorSucursal[suc.nombre]?.gastos ?? 0;
              const esReferencial = referenciales.has(suc.nombre);
              // Sin Índice 60 para las referenciales: su gasto y su venta no
              // se corresponden (el gasto produce lo que vendió el local, no
              // lo que vendió afuera), así que el ratio no significa nada.
              const indice = !esReferencial && suc.valor > 0 ? (gastos / suc.valor) * 100 : null;
              const indiceOk = indice !== null && indice <= 50;
              return (
                <tr key={suc.nombre} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: suc.color }} />
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{suc.nombre}</span>
                    </div>
                  </td>
                  <td className="py-2.5 text-right font-semibold text-gray-900 dark:text-white">
                    {formatCLPInt(suc.valor)}
                  </td>
                  <td className="py-2.5 text-right font-medium hidden sm:table-cell">
                    {gastos > 0 ? (
                      <span className={esReferencial ? 'text-gray-400 dark:text-gray-500' : 'text-red-500 dark:text-red-400'}>
                        {formatCLPInt(gastos)}
                        {esReferencial && (
                          <span className="ml-1 text-[9px] uppercase tracking-wider">ref.</span>
                        )}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="py-2.5 text-right hidden md:table-cell">
                    {indice !== null ? (
                      <span className={`font-semibold ${indiceOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
                        {indice.toFixed(1)}%
                      </span>
                    ) : '—'}
                  </td>
```

- [ ] **Step 5: Correr el test para verificar que pasa**

Run: `npx vitest run src/components/dashboard/ResumenSucursales.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 6: Correr la suite completa**

Run: `npm test`
Expected: todos PASS. Ninguna otra llamada a `ResumenSucursales` se rompe, porque la prop es opcional.

- [ ] **Step 7: Commit**

```bash
git add src/components/dashboard/ResumenSucursales.tsx src/components/dashboard/ResumenSucursales.test.tsx
git commit -m "feat: marcar gastos referenciales en el Resumen por Sucursal"
```

---

### Task 3: Corregir el dashboard

**Files:**
- Modify: `src/app/page.tsx:74-80` (estados históricos)
- Modify: `src/app/page.tsx:328-332` (`computed`: total de gastos)
- Modify: `src/app/page.tsx:345-364` (`realChartData`)
- Modify: `src/app/page.tsx:393` (dependencias de `computed`)
- Modify: `src/app/page.tsx:433-437` (`computedDateRange`: total de gastos)
- Modify: `src/app/page.tsx:558-575` (fetch de la serie histórica)
- Modify: `src/app/page.tsx:905-910` (pasar `gastosReferenciales`)

**Interfaces:**
- Consumes: `ventasExternasPorMes: { key: string; mes: string; ventas: number }[]` y `kpi.totalVentas` (ya solo externo) del API — Task 1.
- Consumes: la prop `gastosReferenciales?: string[]` de `ResumenSucursales` — Task 2.

**Nota:** `produccionSummary.ventas` sale de `d.kpi?.totalVentas` (`src/app/page.tsx:194`), que la Task 1 ya convirtió en venta externa. Por eso no hay que tocar ese `fetch` ni las líneas 304-306 / 433-435: el Resumen por Sucursal se corrige solo.

- [ ] **Step 1: Dejar un solo estado histórico de Producción**

En `src/app/page.tsx`, reemplazar las líneas 74-80, que hoy dicen:

```tsx
  // Series históricas de Producción (todos los meses, no solo el filtrado):
  // ventas por mes (ya se usaba para "comparar por sucursal"; ahora también
  // alimenta el gráfico "Ventas vs Gastos — Por Mes") y su gasto propio por
  // mes (nuevo, mismo gráfico).
  const [produccionPorMes, setProduccionPorMes] = useState<Record<string, number>>({});
  const [produccionGastosPorMesHistorico, setProduccionGastosPorMesHistorico] = useState<Record<string, number>>({});
  const [produccionGastosPorMesHistoricoFinDeMes, setProduccionGastosPorMesHistoricoFinDeMes] = useState<Record<string, number>>({});
```

por:

```tsx
  // Venta EXTERNA de Producción por mes (todos los meses, no solo el
  // filtrado). Alimenta el gráfico "Ventas vs Gastos — Por Mes" y la línea de
  // Producción en "comparar por sucursal". Su gasto ya no se guarda: dejó de
  // sumar a ningún total (es referencial, igual que Distribuidora).
  const [produccionPorMes, setProduccionPorMes] = useState<Record<string, number>>({});
```

- [ ] **Step 2: Sacar el gasto de Producción del total en `computed`**

En el mismo archivo, reemplazar las líneas 328-332, que hoy dicen:

```tsx
    // Distribuidora vende a costo: lo que compra a terceros para abastecerse
    // no se suma acá — ya quedó anotado como gasto del local cuando este le
    // compró (proveedor "Distribuidora Oca" en sus Facturas, ver
    // normalizeProveedorName). Sumarlo de nuevo lo duplicaba.
    if (!filtroActivo) totalGastos += produccionGastosActivo;
```

por:

```tsx
    // Ni Distribuidora ni Producción suman acá. Las dos le venden a los
    // locales a costo, así que lo que compran a terceros ya quedó anotado como
    // gasto del local cuando este les compró (proveedores "Distribuidora Oca"
    // y "Panadería y Pastelería" en sus Facturas, ver normalizeProveedorName).
    // Sumar sus insumos encima contaría el mismo costo dos veces. Se siguen
    // mostrando en gastosPorSucursal, solo como referencia.
```

- [ ] **Step 3: Corregir el gráfico mensual**

En el mismo archivo, reemplazar las líneas 345-364, que hoy dicen:

```tsx
    const realChartData = mesesDisponibles.map((key, i) => {
      const mes = parseInt(key.split('-')[1], 10);
      let ventas = !filtroActivo
        ? (chartData[i]?.ventas ?? 0)
        : sucursales.reduce((s, suc) => s + (porLocalMes[suc]?.[key]?.ventas ?? 0), 0);
      let gastos = !filtroActivo
        ? (gastosPorMes[key] ?? 0)
        : sucursales.reduce((s, suc) => s + (gastosPorMesSucursal[suc]?.[key] ?? 0), 0);
      if (!filtroActivo) {
        // Mismo criterio que la tarjeta KPI (ver Task 3): venta COMPLETA de
        // Producción (no se excluye nada, se cancela sola con el costo que
        // el local ya anotó) y su gasto propio, mes a mes. Distribuidora
        // queda afuera, solo referencial.
        ventas += produccionPorMes[key] ?? 0;
        gastos += (modoEfectivo === 'total'
          ? (produccionGastosPorMesHistoricoFinDeMes[key] ?? produccionGastosPorMesHistorico[key])
          : produccionGastosPorMesHistorico[key]) ?? 0;
      }
      return { dia: MESES_SHORT[mes] + ' ' + key.split('-')[0], ventas, gastos };
    });
```

por:

```tsx
    const realChartData = mesesDisponibles.map((key, i) => {
      const mes = parseInt(key.split('-')[1], 10);
      let ventas = !filtroActivo
        ? (chartData[i]?.ventas ?? 0)
        : sucursales.reduce((s, suc) => s + (porLocalMes[suc]?.[key]?.ventas ?? 0), 0);
      const gastos = !filtroActivo
        ? (gastosPorMes[key] ?? 0)
        : sucursales.reduce((s, suc) => s + (gastosPorMesSucursal[suc]?.[key] ?? 0), 0);
      if (!filtroActivo) {
        // Mismo criterio que las tarjetas KPI: solo la venta EXTERNA de
        // Producción. Su gasto no se suma — es referencial, ya contado en las
        // Facturas del local, igual que Distribuidora.
        ventas += produccionPorMes[key] ?? 0;
      }
      return { dia: MESES_SHORT[mes] + ' ' + key.split('-')[0], ventas, gastos };
    });
```

- [ ] **Step 4: Limpiar las dependencias de `computed`**

En el mismo archivo, reemplazar la línea 393, que hoy dice:

```tsx
  }, [ccData, vData, filters.sucursales, mesFiltro, modoFiltro, modoGastos, produccionSummary, distribuidoraGastos, totalSucursales, produccionPorMes, produccionGastosPorMesHistorico, produccionGastosPorMesHistoricoFinDeMes]);
```

por:

```tsx
  }, [ccData, vData, filters.sucursales, mesFiltro, modoFiltro, modoGastos, produccionSummary, distribuidoraGastos, totalSucursales, produccionPorMes]);
```

- [ ] **Step 5: Sacar el gasto de Producción del total en `computedDateRange`**

En el mismo archivo, reemplazar las líneas 433-437, que hoy dicen:

```tsx
    if (!filtroActivo && produccionSummary && (produccionSummary.ventas > 0 || produccionGastosActivo > 0)) {
      ventasPorLocal['Producción'] = produccionSummary.ventas;
      gastosPorSucursal['Producción'] = { gastos: produccionGastosActivo };
      totalGastos += produccionGastosActivo;
    }
```

por:

```tsx
    // Producción: su venta externa sí suma; su gasto no (mismo criterio que en
    // `computed` y que Distribuidora — ya está contado en el local).
    if (!filtroActivo && produccionSummary && (produccionSummary.ventas > 0 || produccionGastosActivo > 0)) {
      ventasPorLocal['Producción'] = produccionSummary.ventas;
      gastosPorSucursal['Producción'] = { gastos: produccionGastosActivo };
    }
```

- [ ] **Step 6: Traer la serie externa en vez del volumen**

En el mismo archivo, reemplazar las líneas 558-575, que hoy dicen:

```tsx
    let cancelled = false;
    fetch(`/api/produccion-data?${params}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled || !d?.ok) return;
        const ventas: Record<string, number> = {};
        for (const item of d.ventasPorMes ?? []) ventas[item.key] = item.ventas ?? 0;
        setProduccionPorMes(ventas);

        const gastosHastaHoy: Record<string, number> = {};
        for (const item of d.gastosPorMes ?? []) gastosHastaHoy[item.key] = item.monto ?? 0;
        setProduccionGastosPorMesHistorico(gastosHastaHoy);

        const gastosFinDeMes: Record<string, number> = {};
        for (const item of d.finDeMes?.gastosPorMes ?? []) gastosFinDeMes[item.key] = item.monto ?? 0;
        setProduccionGastosPorMesHistoricoFinDeMes(gastosFinDeMes);
      })
      .catch(() => {});
```

por:

```tsx
    let cancelled = false;
    fetch(`/api/produccion-data?${params}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled || !d?.ok) return;
        // ventasExternasPorMes, NO ventasPorMes: esta última es el volumen
        // producido (incluye la venta intercompañía) y solo sirve adentro de
        // la página de Producción.
        const ventas: Record<string, number> = {};
        for (const item of d.ventasExternasPorMes ?? []) ventas[item.key] = item.ventas ?? 0;
        setProduccionPorMes(ventas);
      })
      .catch(() => {});
```

- [ ] **Step 7: Marcar Producción como referencial en la tabla**

En el mismo archivo, reemplazar las líneas 905-910, que hoy dicen:

```tsx
            <ResumenSucursales
              distribucion={activeData?.distribucion ?? []}
              gastosPorSucursal={activeData?.gastosPorSucursal ?? {}}
              totalVentas={activeData?.totalVentas ?? 0}
              loading={loading}
            />
```

por:

```tsx
            <ResumenSucursales
              distribucion={activeData?.distribucion ?? []}
              gastosPorSucursal={activeData?.gastosPorSucursal ?? {}}
              totalVentas={activeData?.totalVentas ?? 0}
              loading={loading}
              gastosReferenciales={['Producción']}
            />
```

- [ ] **Step 8: Verificar que compila y que la suite sigue verde**

Run: `npx next lint --file src/app/page.tsx`
Expected: sin errores. En particular, ninguna variable sin usar — `produccionGastosPorMesHistorico` y `produccionGastosPorMesHistoricoFinDeMes` desaparecieron por completo (verificar con `grep -n "produccionGastosPorMesHistorico" src/app/page.tsx`, que debe no devolver nada).

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 9: Commit**

```bash
git add src/app/page.tsx
git commit -m "fix: el dashboard cuenta solo la venta externa de Producción y su gasto deja de sumar"
```

---

### Task 4: Página de Producción con ratios sobre volumen producido

**Files:**
- Modify: `src/app/produccion/page.tsx:42-49` (tipo del `kpi`)
- Modify: `src/app/produccion/page.tsx:417-441` (tarjetas KPI)
- Modify: `src/app/produccion/page.tsx:450` (subtítulo de rentabilidad)
- Modify: `src/app/produccion/page.tsx:461` (título del gráfico)
- Modify: `src/app/produccion/page.tsx:476` (nombre de la serie)
- Modify: `src/app/produccion/page.tsx:840` (prop de `ProductosTab`)

**Interfaces:**
- Consumes: `kpi.totalVentas` (solo externo), `kpi.ventasInternas`, `kpi.volumenProducido` del API — Task 1.
- `ProductosTab` recibe su prop `totalVentas` sin cambios de firma; lo que cambia es el valor que se le pasa, que ahora es el volumen producido (lo usa para el ticket promedio y la participación por producto, que son medidas de volumen).

- [ ] **Step 1: Extender el tipo del KPI**

En `src/app/produccion/page.tsx`, reemplazar las líneas 42-44, que hoy dicen:

```tsx
  kpi: {
    totalVentas: number;
    totalCostos: number;
```

por:

```tsx
  kpi: {
    /** Venta real del grupo: solo pan a clientes externos. */
    totalVentas: number;
    /** Venta intercompañía a las sucursales, ya contada como costo de cada una. */
    ventasInternas: number;
    /** ventasInternas + totalVentas. Base de los ratios de esta página. */
    volumenProducido: number;
    totalCostos: number;
```

- [ ] **Step 2: Corregir las tarjetas KPI**

En el mismo archivo, reemplazar las líneas 417-441, que hoy dicen:

```tsx
        <KPICard
          label="Ventas totales"
          value={kpi ? fmt(kpi.totalVentas) : '—'}
          sub={kpi
            ? `ConectOca ${fmt(kpi.totalVentas - (data?.controlPan?.kpi.totalDeudaGenerada ?? 0))} + Pan externo ${fmt(data?.controlPan?.kpi.totalDeudaGenerada ?? 0)}`
            : undefined}
          icon={TrendingUp}
          color="bg-blue-500"
          loading={loading}
        />
        <KPICard
          label="Costos / Insumos"
          value={kpi ? fmt(kpi.totalCostos) : '—'}
          sub={kpi && kpi.totalVentas > 0
            ? `${Math.round((kpi.totalCostos / kpi.totalVentas) * 100)}% de ventas`
            : undefined}
          icon={DollarSign}
          color="bg-orange-500"
          loading={loading}
        />
        <KPICard
          label="Merma"
          value={kpi ? fmt(kpi.totalMerma) : '—'}
          sub={kpi && kpi.totalVentas > 0
            ? `${((kpi.totalMerma / kpi.totalVentas) * 100).toFixed(1)}% de ventas`
```

por:

```tsx
        <KPICard
          label="Ventas externas"
          value={kpi ? fmt(kpi.totalVentas) : '—'}
          sub={kpi
            ? `Única venta real. ConectOca ${fmt(kpi.ventasInternas)} es venta interna: ya la cuenta cada sucursal como costo`
            : undefined}
          icon={TrendingUp}
          color="bg-blue-500"
          loading={loading}
        />
        <KPICard
          label="Costos / Insumos"
          value={kpi ? fmt(kpi.totalCostos) : '—'}
          sub={kpi && kpi.volumenProducido > 0
            ? `${Math.round((kpi.totalCostos / kpi.volumenProducido) * 100)}% del volumen producido`
            : undefined}
          icon={DollarSign}
          color="bg-orange-500"
          loading={loading}
        />
        <KPICard
          label="Merma"
          value={kpi ? fmt(kpi.totalMerma) : '—'}
          sub={kpi && kpi.volumenProducido > 0
            ? `${((kpi.totalMerma / kpi.volumenProducido) * 100).toFixed(1)}% del volumen producido`
```

- [ ] **Step 3: Corregir el subtítulo de rentabilidad**

En el mismo archivo, reemplazar la línea 450, que hoy dice:

```tsx
          sub="(Ventas - Costos - Merma) / Ventas"
```

por:

```tsx
          sub="(Volumen producido - Costos - Merma) / Volumen producido"
```

- [ ] **Step 4: Renombrar el gráfico mensual**

En el mismo archivo, reemplazar la línea 461, que hoy dice:

```tsx
          Evolución mensual — Ventas vs Costos vs Merma
```

por:

```tsx
          Evolución mensual — Volumen producido vs Costos vs Merma
```

Y la línea 476, que hoy dice:

```tsx
                  <Bar dataKey="ventas" name="Ventas"  fill="#3B82F6" radius={[6, 6, 0, 0]} />
```

por:

```tsx
                  <Bar dataKey="ventas" name="Volumen producido" fill="#3B82F6" radius={[6, 6, 0, 0]} />
```

- [ ] **Step 5: Pasar el volumen a `ProductosTab`**

En el mismo archivo, reemplazar la línea 840, que hoy dice:

```tsx
          totalVentas={kpi?.totalVentas ?? 0}
```

por:

```tsx
          totalVentas={kpi?.volumenProducido ?? 0}
```

- [ ] **Step 6: Verificar que compila**

Run: `npx next lint --file src/app/produccion/page.tsx`
Expected: sin errores.

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 7: Commit**

```bash
git add src/app/produccion/page.tsx
git commit -m "feat: la página de Producción separa venta externa de volumen producido"
```

---

### Task 5: Mismo criterio en el informe por correo y en el asistente

**Files:**
- Modify: `src/app/api/produccion-data/route.ts:962` (retorno de `fetchProduccionForReport`)
- Modify: `src/app/api/informes/generate/route.ts:513-540` (inyección de Producción)
- Modify: `src/lib/asistente/tools.ts:94` (descripción de `obtener_produccion`)

**Interfaces:**
- Consumes: `ProduccionReportDataFull` de `src/app/api/produccion-data/route.ts` — su forma no cambia (`ventasConectOca`, `panExterno`, `totalVentas`, `gastos`, `deudaPendiente`, `topProductos`, `totalPedidos` siguen todos presentes). Lo que cambia es que `totalVentas` pasa a valer `panExterno`.

**Por qué va al final:** es el consumidor del mismo criterio, no una pieza de la que dependan las anteriores. Dejarlo sin tocar daría dos números distintos para la misma métrica según se mire el dashboard o el correo — exactamente el problema que ya se corrigió una vez para las bebidas (ver el comentario en `fetchProduccionForReport`).

- [ ] **Step 1: Corregir el total del reporte**

En `src/app/api/produccion-data/route.ts`, reemplazar la línea 962, que hoy dice:

```ts
    return { topProductos, totalPedidos, ventasConectOca, panExterno, totalVentas: ventasConectOca + panExterno, gastos: totalGastos, deudaPendiente };
```

por:

```ts
    // totalVentas = solo la venta externa, mismo criterio que el dashboard: la
    // venta a las sucursales por ConectOca ya está contada como costo de cada
    // una. ventasConectOca se sigue devolviendo aparte, como volumen.
    return { topProductos, totalPedidos, ventasConectOca, panExterno, totalVentas: panExterno, gastos: totalGastos, deudaPendiente };
```

- [ ] **Step 2: Dejar de sumar el gasto de Producción en el informe**

En `src/app/api/informes/generate/route.ts`, reemplazar las líneas 513-540, que hoy dicen:

```ts
    // Inyectar "Producción" como local virtual (solo cuando no hay filtro de sucursal)
    if (!sucursal) {
      if (produccionCurr.totalVentas > 0 || produccionCurr.gastos > 0) {
        const margenProd = produccionCurr.totalVentas - produccionCurr.gastos;
        current.porSucursal['Producción'] = {
          ventas: produccionCurr.totalVentas,
          gastos: produccionCurr.gastos,
          margen: margenProd,
          transacciones: produccionCurr.totalPedidos,
        };
        current.ventas   += produccionCurr.totalVentas;
        current.gastos   += produccionCurr.gastos;
        current.margen    = current.ventas - current.gastos;
        current.margenPct = current.ventas > 0 ? (current.margen / current.ventas) * 100 : 0;
      }
      if (produccionPrev.totalVentas > 0 || produccionPrev.gastos > 0) {
        previous.porSucursal['Producción'] = {
          ventas: produccionPrev.totalVentas,
          gastos: produccionPrev.gastos,
          margen: produccionPrev.totalVentas - produccionPrev.gastos,
          transacciones: produccionPrev.totalPedidos,
        };
        previous.ventas   += produccionPrev.totalVentas;
        previous.gastos   += produccionPrev.gastos;
        previous.margen    = previous.ventas - previous.gastos;
        previous.margenPct = previous.ventas > 0 ? (previous.margen / previous.ventas) * 100 : 0;
      }
    }
```

por:

```ts
    // Inyectar "Producción" como local virtual (solo cuando no hay filtro de
    // sucursal). Su VENTA suma — es la externa, plata que entró de afuera.
    // Su GASTO no: lo que produce ya lo pagó el local al comprárselo
    // (proveedor "Panadería y Pastelería" en sus Facturas), así que sumarlo
    // contaría el mismo costo dos veces. Se muestra en porSucursal como
    // referencia, igual que en el dashboard.
    if (!sucursal) {
      if (produccionCurr.totalVentas > 0 || produccionCurr.gastos > 0) {
        const margenProd = produccionCurr.totalVentas - produccionCurr.gastos;
        current.porSucursal['Producción'] = {
          ventas: produccionCurr.totalVentas,
          gastos: produccionCurr.gastos,
          margen: margenProd,
          transacciones: produccionCurr.totalPedidos,
        };
        current.ventas   += produccionCurr.totalVentas;
        current.margen    = current.ventas - current.gastos;
        current.margenPct = current.ventas > 0 ? (current.margen / current.ventas) * 100 : 0;
      }
      if (produccionPrev.totalVentas > 0 || produccionPrev.gastos > 0) {
        previous.porSucursal['Producción'] = {
          ventas: produccionPrev.totalVentas,
          gastos: produccionPrev.gastos,
          margen: produccionPrev.totalVentas - produccionPrev.gastos,
          transacciones: produccionPrev.totalPedidos,
        };
        previous.ventas   += produccionPrev.totalVentas;
        previous.margen    = previous.ventas - previous.gastos;
        previous.margenPct = previous.ventas > 0 ? (previous.margen / previous.ventas) * 100 : 0;
      }
    }
```

- [ ] **Step 3: Enseñarle al asistente a distinguir los tres campos**

En `src/lib/asistente/tools.ts`, línea 94, la descripción de `obtener_produccion` termina hoy con:

```
ni con buscar_producto_venta (un producto puntual).',
```

Reemplazar ese final por:

```
ni con buscar_producto_venta (un producto puntual). OJO con los tres campos de venta: "totalVentas" es la venta REAL de Producción y vale lo mismo que "panExterno" (pan a clientes externos) — es el número que hay que dar si preguntan cuánto vendió Producción. "ventasConectOca" es lo que Producción le vende a las propias sucursales: NO es venta del grupo, cada sucursal ya la registra como costo propio, así que sumarla la duplicaría; mencionala solo como volumen producido o venta interna si viene al caso. Su "gastos" tampoco suma al gasto del grupo: es referencial, ya contado en las Facturas del local.',
```

- [ ] **Step 4: Verificar que compila y que la suite sigue verde**

Run: `npx next lint --file src/app/api/informes/generate/route.ts --file src/lib/asistente/tools.ts`
Expected: sin errores.

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/produccion-data/route.ts src/app/api/informes/generate/route.ts src/lib/asistente/tools.ts
git commit -m "fix: el informe y el asistente usan el mismo criterio de venta real de Producción"
```

---

### Task 6: Verificación end-to-end en el navegador

**Files:** ninguno — es verificación, no cambio de código.

**Interfaces:** ninguna.

**Importante:** esta app corre `next dev` con lock sobre `.next`. Si otra sesión tiene un servidor levantado en esta carpeta, `preview_start` falla con `Unable to acquire lock at .next/dev/lock`. Comprobar con `ps -eo pid,command | grep "next dev"` y pedirle al usuario que termine el otro proceso antes de seguir — no matarlo por cuenta propia.

- [ ] **Step 1: Levantar el servidor**

Arrancar el dev server con la configuración `dashboard` de `.claude/launch.json` (puerto 3000).

- [ ] **Step 2: Pedirle al usuario que inicie sesión**

La app exige login corporativo y las credenciales no las puede ingresar el agente. Pedirle al usuario que entre en el panel del navegador y avise cuando esté adentro.

- [ ] **Step 3: Anotar los números de control ANTES de mirar nada más**

En el dashboard, con el filtro en el mes que se venía mirando, anotar: Ventas Totales, Gastos Totales, Margen Neto %, y el Índice 60 de las cuatro sucursales.

- [ ] **Step 4: Verificar el Resumen por Sucursal**

Expected:
- La fila "Producción" muestra como Ventas solo el pan externo (del orden de $517k, no $18,3M).
- Su Gasto se sigue viendo, en gris y con la etiqueta `ref.`.
- Su Índice 60 muestra `—`.
- El Índice 60 de La Reina, PV, PT y Bilbao quedó **idéntico** al del Step 3. Si cambió alguno, parar: significa que se tocaron las Facturas de los locales, que el diseño dice explícitamente que no se tocan.
- El total de Gastos del pie **no** incluye el gasto de Producción ni el de Distribuidora.

- [ ] **Step 5: Verificar que el gráfico coincide con las tarjetas**

Pasar el mouse por la barra del mes filtrado en "Ventas vs Gastos — Por Mes".
Expected: los valores de Ventas y Gastos del tooltip coinciden con las tarjetas KPI del mismo período. Revisar también un mes viejo y el mes en curso (parcial): sin `NaN`, sin barras negativas.

- [ ] **Step 6: Verificar la página de Producción**

Ir a `/produccion`.
Expected:
- La tarjeta dice "Ventas externas" con el monto del pan externo, y el subtítulo nombra la venta ConectOca como interna.
- `% del volumen producido` en Costos y Merma da un número legible (decenas de por ciento, no miles).
- Rentabilidad sigue en un rango razonable, no -2.000%.
- La solapa "Productos" muestra participaciones que suman algo coherente y un ticket promedio sensato.

- [ ] **Step 7: Cambiar a modo rango de fechas**

Elegir un rango que cubra el mismo mes.
Expected: los mismos criterios que en modo mes — Producción con venta externa, gasto `ref.`, Índice 60 de los locales sin cambios. Esto cubre la rama `computedDateRange`, que es código separado de `computed`.

- [ ] **Step 8: Reportarle al usuario el antes y después**

Mostrar la comparación de Ventas Totales, Gastos Totales y Margen Neto % entre el Step 3 y el estado final, y confirmar explícitamente que el Índice 60 de las cuatro sucursales no se movió.

---

## Self-Review Notes

- **Cobertura del spec:**
  - "Venta real = solo pan externo" → Task 1 (Steps 5, 7).
  - Tabla de campos del API (`ventasInternas`, `volumenProducido`, `ventasExternasPorMes`, `rentabilidad` sobre volumen) → Task 1 completa.
  - "Resumen por Sucursal muestra solo la venta externa" → Task 3 (vía `produccionSummary.ventas`, documentado en la nota de la tarea).
  - "El gasto de Producción deja de sumar" → Task 3 (Steps 2 y 5) para el dashboard, Task 2 para el pie de la tabla, Task 5 (Step 2) para el informe. Son tres totales distintos y los tres había que tocar.
  - "Índice 60 de Producción pasa a —" → Task 2 (Step 4).
  - "Distintivo que califique al gasto, no a la fila" → Task 2 (Step 4, etiqueta `ref.` dentro de la celda de gasto).
  - "Ratios contra volumen producido" → Task 4 (Steps 2, 3, 5).
  - "Informe y asistente con el mismo criterio" → Task 5.
  - "Las Facturas de los locales no se tocan" → ningún task las modifica; se verifica explícitamente en Task 6 (Step 4).
  - Testing del spec → Vitest en Tasks 1 y 2, verificación en navegador en Task 6.
- **Consistencia de tipos:** `calcularVentasExternasPorMes` devuelve `{ key, mes, ventas }[]`, que es lo que la Task 3 consume (`item.key`, `item.ventas`). `kpi.ventasInternas` / `kpi.volumenProducido` se nombran igual en la Task 1 (producción), la Task 4 (consumo en el tipo `ProduccionData`) y las tarjetas. La prop `gastosReferenciales` se declara en la Task 2 y se pasa con el mismo nombre en la Task 3.
- **Variables muertas:** la Task 3 elimina `produccionGastosPorMesHistorico` y `produccionGastosPorMesHistoricoFinDeMes` por completo (declaración, fetch, uso y array de dependencias); el Step 8 lo verifica con `grep`. En `realChartData`, `gastos` pasa de `let` a `const` porque deja de reasignarse.
- **Riesgo conocido:** la Task 5 Step 2 deja de sumar `produccionCurr.gastos` a `current.gastos` pero mantiene el campo `margen` dentro de `porSucursal['Producción']` calculado como venta externa menos gasto propio. Ese margen por unidad va a quedar muy negativo. Es consistente con que Producción sea un centro de costo y no se contradice con ningún total, pero si en el informe se lee raro, la corrección es mostrar `—` ahí — fuera del alcance de este plan.
