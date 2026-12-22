# Panel de Distribuidora — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Darle a Distribuidora su propia página con tres solapas — resumen financiero, qué hay que pedir y cuánto, y el catálogo completo — todo de solo lectura.

**Architecture:** Se extiende `/api/distribuidora-data`, que hoy solo lee la planilla de gastos, para que además consulte ConectOca: el catálogo con stock y precios, y las ventas de la rama DISTRIBUIDORA. El cálculo de reposición sale a funciones puras en `src/lib/data/reposicion.ts`, sin I/O, para poder testearlo sin mockear nada. La página sigue el molde de `/produccion`: un shell con filtros y solapas, más un componente por solapa pesada.

**Tech Stack:** Next.js 16 (App Router), TypeScript, React, Recharts, Vitest + @testing-library/react, Supabase (ConectOca), Google Sheets API.

## Global Constraints

- **Todo es de solo lectura.** Ninguna tarea puede escribir en ConectOca: nada de `insert`, `update`, `upsert` ni `delete`. Hoy la app no escribe en ninguna base y este plan no cambia eso.
- No se toca el dashboard, ni la fila referencial de Distribuidora en el Resumen por Sucursal, ni el criterio de que su gasto y su venta no suman a los totales del grupo.
- La rama de categorías de Distribuidora se resuelve SIEMPRE con `esCategoriaDistribuidora` (recorre `parent_id`), nunca con una lista de nombres.
- Toda consulta a Supabase que pueda devolver más de 1000 filas tiene que paginar: PostgREST corta ahí por configuración del servidor y un `.limit()` más alto no levanta ese techo. Además hay que ordenar explícitamente por una clave total (`created_at` + `id`), porque sin `ORDER BY` las páginas de `.range()` repiten y pierden filas.
- Ventana de velocidad de venta: **30 días**. Cobertura por defecto: **10 días**.
- La solapa Reposición NO responde al filtro de período: usa stock actual y los últimos 30 días.
- Suite completa: `npm test`. Debe quedar verde al final de cada tarea.
- `npx tsc --noEmit` tira `error TS2688: Cannot find type definition file for 'estree 2'`. Es un problema preexistente del entorno (carpeta duplicada en `node_modules/@types`), ignorarlo. Lo que importa es que no haya errores en los archivos tocados.

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `src/lib/data/reposicion.ts` (nuevo) | Funciones puras: velocidad diaria y cuánto pedir. Sin I/O. |
| `src/lib/data/reposicion.test.ts` (nuevo) | Sus tests. No necesita mocks. |
| `src/app/api/produccion-data/route.ts` (modificar) | Exportar los dos helpers que Distribuidora reutiliza. |
| `src/app/api/distribuidora-data/route.ts` (modificar) | Sumar catálogo y ventas de ConectOca a lo que ya devuelve. |
| `src/app/distribuidora/page.tsx` (nuevo) | Shell: filtros, solapas, y la solapa Resumen. |
| `src/components/distribuidora/ReposicionTab.tsx` (nuevo) | Solapa Reposición. |
| `src/components/distribuidora/ProductosTab.tsx` (nuevo) | Solapa Productos. |
| `src/components/layout/Sidebar.tsx` (modificar) | Entrada de navegación. |

---

### Task 1: Funciones puras de reposición

**Files:**
- Create: `src/lib/data/reposicion.ts`
- Test: `src/lib/data/reposicion.test.ts`

**Interfaces:**
- Produces: `VENTANA_VELOCIDAD_DIAS = 30`, `DIAS_COBERTURA_DEFAULT = 10`, `calcularVelocidadDiaria(unidadesVendidas: number, dias: number): number`, y `calcularReposicion(stock: number, velocidadDiaria: number, diasCobertura: number): { diasRestantes: number | null; sugerido: number }`. Los consumen la Task 4 (API) y la Task 6 (solapa Reposición).

**Por qué va en `src/lib/data/` y no dentro de la route:** son funciones puras sin I/O. Puestas acá, sus tests no necesitan mockear `@/lib/google-sheets` ni los clientes de Supabase, que es lo que obliga a hacer `src/app/api/produccion-data/route.test.ts` para poder importar del módulo de una route.

- [ ] **Step 1: Escribir los tests que fallan**

Crear `src/lib/data/reposicion.test.ts`:

```ts
import { describe, expect, test } from 'vitest';

import {
  DIAS_COBERTURA_DEFAULT,
  VENTANA_VELOCIDAD_DIAS,
  calcularReposicion,
  calcularVelocidadDiaria,
} from './reposicion';

describe('calcularVelocidadDiaria', () => {
  test('reparte las unidades vendidas sobre los días de la ventana', () => {
    expect(calcularVelocidadDiaria(300, 30)).toBe(10);
  });

  test('un producto sin ventas tiene velocidad cero', () => {
    expect(calcularVelocidadDiaria(0, 30)).toBe(0);
  });

  test('una ventana de cero días da cero en vez de Infinity', () => {
    expect(calcularVelocidadDiaria(300, 0)).toBe(0);
  });

  test('unidades negativas por dato corrupto dan cero, no una velocidad negativa', () => {
    expect(calcularVelocidadDiaria(-50, 30)).toBe(0);
  });
});

describe('calcularReposicion', () => {
  test('dice cuántos días de stock quedan al ritmo actual', () => {
    // 100 de stock, se venden 10 por día → 10 días
    const { diasRestantes } = calcularReposicion(100, 10, DIAS_COBERTURA_DEFAULT);
    expect(diasRestantes).toBe(10);
  });

  test('sugiere lo que falta para llegar a la cobertura buscada', () => {
    // Quiere 10 días cubiertos a 10 por día = 100; tiene 30 → pedir 70
    const { sugerido } = calcularReposicion(30, 10, 10);
    expect(sugerido).toBe(70);
  });

  test('no sugiere nada si el stock ya cubre el objetivo', () => {
    const { sugerido } = calcularReposicion(500, 10, 10);
    expect(sugerido).toBe(0);
  });

  test('redondea hacia arriba: no se piden fracciones de unidad', () => {
    // 10 días × 3,5 por día = 35; tiene 2,2 → faltan 32,8 → pedir 33
    const { sugerido } = calcularReposicion(2.2, 3.5, 10);
    expect(sugerido).toBe(33);
  });

  test('un producto sin ventas no tiene días restantes ni sugerido', () => {
    // Sin velocidad no hay forma de proyectar: se informa null en vez de
    // Infinity, para que la solapa lo mande a "sin movimiento" en lugar de
    // ensuciar el orden por urgencia.
    expect(calcularReposicion(50, 0, 10)).toEqual({ diasRestantes: null, sugerido: 0 });
  });

  test('stock en cero da cero días restantes y pide la cobertura completa', () => {
    expect(calcularReposicion(0, 10, 10)).toEqual({ diasRestantes: 0, sugerido: 100 });
  });

  test('un stock negativo por dato corrupto se trata como cero', () => {
    expect(calcularReposicion(-20, 10, 10)).toEqual({ diasRestantes: 0, sugerido: 100 });
  });

  test('una cobertura de cero días no sugiere pedir nada', () => {
    expect(calcularReposicion(10, 10, 0).sugerido).toBe(0);
  });

  test('las constantes son las acordadas en el spec', () => {
    expect(VENTANA_VELOCIDAD_DIAS).toBe(30);
    expect(DIAS_COBERTURA_DEFAULT).toBe(10);
  });
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `npx vitest run src/lib/data/reposicion.test.ts`
Expected: FAIL — `Failed to resolve import "./reposicion"`, el módulo todavía no existe.

- [ ] **Step 3: Escribir la implementación**

Crear `src/lib/data/reposicion.ts`:

```ts
/**
 * reposicion.ts
 *
 * Cuántos días de stock quedan y cuánto hay que pedir, para el panel de
 * Distribuidora.
 *
 * El cálculo se apoya en la VELOCIDAD DE VENTA y no en `products.min_stock`:
 * solo 10 de los 387 productos de Distribuidora tienen mínimo cargado, contra
 * 342 de 379 que tuvieron venta en los últimos 30 días.
 *
 * Son funciones puras a propósito — nada de I/O — para poder testearlas sin
 * mockear Supabase ni Google Sheets.
 */

/** Ventana hacia atrás con la que se mide la velocidad de venta, en días. */
export const VENTANA_VELOCIDAD_DIAS = 30;

/**
 * Días de stock que se busca tener cubiertos: el ciclo de pedidos es semanal,
 * más 3 de colchón. Es el valor por defecto del panel, editable en pantalla.
 */
export const DIAS_COBERTURA_DEFAULT = 10;

/**
 * Unidades que se venden por día, promediadas sobre la ventana.
 *
 * Devuelve 0 ante cualquier entrada con la que no se pueda proyectar (sin
 * ventas, ventana vacía, datos negativos) en vez de Infinity o NaN, que más
 * adelante romperían el orden por urgencia de la tabla.
 */
export function calcularVelocidadDiaria(unidadesVendidas: number, dias: number): number {
  if (!Number.isFinite(unidadesVendidas) || unidadesVendidas <= 0) return 0;
  if (!Number.isFinite(dias) || dias <= 0) return 0;
  return unidadesVendidas / dias;
}

export interface Reposicion {
  /**
   * Días de stock que quedan al ritmo actual. `null` cuando no hay velocidad
   * con qué proyectar — el producto va a la sección "sin movimiento".
   */
  diasRestantes: number | null;
  /** Unidades a pedir para llegar a la cobertura buscada. Nunca negativo. */
  sugerido: number;
}

export function calcularReposicion(
  stock: number,
  velocidadDiaria: number,
  diasCobertura: number,
): Reposicion {
  // Un stock negativo es dato corrupto, no una deuda de unidades: se trata
  // como cero para no inflar el sugerido con una cantidad inventada.
  const stockSano = Number.isFinite(stock) ? Math.max(0, stock) : 0;

  if (!Number.isFinite(velocidadDiaria) || velocidadDiaria <= 0) {
    return { diasRestantes: null, sugerido: 0 };
  }

  const cobertura = Number.isFinite(diasCobertura) && diasCobertura > 0 ? diasCobertura : 0;
  const objetivo = velocidadDiaria * cobertura;

  return {
    diasRestantes: stockSano / velocidadDiaria,
    sugerido: Math.max(0, Math.ceil(objetivo - stockSano)),
  };
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `npx vitest run src/lib/data/reposicion.test.ts`
Expected: PASS (14 tests).

- [ ] **Step 5: Correr la suite completa**

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/data/reposicion.ts src/lib/data/reposicion.test.ts
git commit -m "feat: funciones puras de reposición para Distribuidora"
```

---

### Task 2: Exportar los helpers de ConectOca que Distribuidora reutiliza

**Files:**
- Modify: `src/app/api/produccion-data/route.ts` (tres declaraciones: `OCA_BUSINESS_ID`, `esCategoriaDistribuidora`, `localDePedidoConectOca`)

**Interfaces:**
- Produces: `export const OCA_BUSINESS_ID`, `export function esCategoriaDistribuidora(id: string, porId: Map<string, CategoriaRaw>): boolean`, `export interface CategoriaRaw`, `export function localDePedidoConectOca(nombreCuenta: unknown): string | null`. Los consume la Task 3 y la Task 4 desde `src/app/api/distribuidora-data/route.ts`.

**Por qué exportar en vez de duplicar:** copiar `esCategoriaDistribuidora` a la otra route dejaría dos versiones de la regla que define qué es Distribuidora, y la próxima vez que ConectOca agregue una subcategoría solo se arreglaría una. Importar de una route a otra ya es el patrón del repo: `src/lib/asistente/handlers.ts:13` importa `fetchProduccionForReport` y `buscarProductoPorNombre` desde esta misma route.

- [ ] **Step 1: Exportar `CategoriaRaw` y `esCategoriaDistribuidora`**

En `src/app/api/produccion-data/route.ts`, buscar estas dos líneas (están juntas, después del comentario largo sobre las categorías de Distribuidora):

```ts
interface CategoriaRaw { id: string; name: string; parent_id: string | null }

function esCategoriaDistribuidora(id: string, porId: Map<string, CategoriaRaw>): boolean {
```

Reemplazar por:

```ts
export interface CategoriaRaw { id: string; name: string; parent_id: string | null }

export function esCategoriaDistribuidora(id: string, porId: Map<string, CategoriaRaw>): boolean {
```

- [ ] **Step 2: Exportar `OCA_BUSINESS_ID`**

En el mismo archivo, buscar:

```ts
const OCA_BUSINESS_ID = 'd1fa7f40-c5e1-4bc2-9ffc-c8483950b758';
```

Reemplazar por:

```ts
export const OCA_BUSINESS_ID = 'd1fa7f40-c5e1-4bc2-9ffc-c8483950b758';
```

- [ ] **Step 3: Exportar `localDePedidoConectOca`**

En el mismo archivo, buscar:

```ts
function localDePedidoConectOca(nombreCuenta: unknown): string | null {
```

Reemplazar por:

```ts
export function localDePedidoConectOca(nombreCuenta: unknown): string | null {
```

- [ ] **Step 4: Verificar que no se rompió nada**

Run: `npx tsc --noEmit`
Expected: sin errores en `src/app/api/produccion-data/route.ts` (ignorar el `TS2688 'estree 2'` preexistente).

Run: `npm test`
Expected: todos PASS. Agregar `export` no cambia ningún comportamiento.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/produccion-data/route.ts
git commit -m "refactor: exportar los helpers de ConectOca que reutiliza Distribuidora"
```

---

### Task 3: Catálogo de Distribuidora desde ConectOca

**Files:**
- Modify: `src/app/api/distribuidora-data/route.ts`

**Interfaces:**
- Consumes: `OCA_BUSINESS_ID`, `CategoriaRaw`, `esCategoriaDistribuidora` de `@/app/api/produccion-data/route` — Task 2.
- Produces: `interface ProductoDistribuidora { id: string; nombre: string; sku: string | null; stock: number; precioVenta: number; trackStock: boolean; costoUnitario: number | null; proveedor: string | null; precioCompra: number | null }` y la función interna `fetchCatalogoDistribuidora(): Promise<ProductoDistribuidora[]>`. El array sale en el campo `catalogo` de la respuesta JSON, que consumen las Tasks 6 y 7.

**Ojo con la paginación:** `product_lots` tiene 1.847 filas y `products` 528. La de lotes **tiene que paginar**; la de productos entra en una página pero se pagina igual por las dudas, con el mismo patrón.

- [ ] **Step 1: Agregar los imports**

En `src/app/api/distribuidora-data/route.ts`, las líneas de import actuales son:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { getDistribuidoraConfig } from '@/lib/google-sheets';
import { fetchGastosFacturas, topProveedores } from '@/lib/data/gastos';
import { getMesLabel } from '@/lib/data/parsers';
import { withCacheSWR } from '@/lib/data/cache';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
```

Reemplazar por:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { getDistribuidoraConfig } from '@/lib/google-sheets';
import { fetchGastosFacturas, topProveedores } from '@/lib/data/gastos';
import { getMesLabel } from '@/lib/data/parsers';
import { withCacheSWR } from '@/lib/data/cache';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
import { getSupabaseClient } from '@/lib/supabase';
import {
  OCA_BUSINESS_ID,
  esCategoriaDistribuidora,
  type CategoriaRaw,
} from '@/app/api/produccion-data/route';
```

- [ ] **Step 2: Corregir el comentario de cabecera, que quedó desactualizado**

En el mismo archivo, el bloque de comentario que arranca en la línea 1 dice hoy, entre otras cosas:

```
 * IMPORTANTE — esta ruta NO devuelve ventas, y es deliberado: los pedidos de la
 * Distribuidora se cargan en ConectOca bajo el mismo business_id que Producción,
 * pero /api/produccion-data EXCLUYE esos ítems (ver esCategoriaDistribuidora)
 * porque son mercadería de Distribuidora, no producción propia. Como
 * Distribuidora vende a costo (sin margen), no hay ninguna "venta" propia que
 * valga la pena trackear — lo único relevante es su gasto, y ese ya queda
 * anotado en la planilla del local que compra (proveedor "Distribuidora Oca",
 * ver normalizeProveedorName en src/lib/data/parsers.ts). Traer las ventas acá
 * no sumaría nada nuevo.
```

Reemplazar ese párrafo por:

```
 * Desde el panel de Distribuidora esta ruta SÍ devuelve ventas, catálogo y
 * stock, leídos de ConectOca: los pedidos de Distribuidora se cargan bajo el
 * mismo business_id que Producción, y /api/produccion-data los excluye de sus
 * números (ver esCategoriaDistribuidora) justamente porque son mercadería de
 * Distribuidora. Acá se hace la operación inversa: se queda solo con esos.
 *
 * Que la venta aparezca acá NO la convierte en venta del grupo: es
 * intercompañía, el local la registra de nuevo al revender. El dashboard la
 * sigue mostrando como referencial y sin sumar.
```

- [ ] **Step 3: Agregar el tipo y la función de catálogo**

En el mismo archivo, después de la función `getDateRange` y antes de `export async function GET`, insertar:

```ts
// ── Catálogo de Distribuidora (ConectOca) ────────────────────────────────────

export interface ProductoDistribuidora {
  id: string;
  nombre: string;
  sku: string | null;
  stock: number;
  precioVenta: number;
  /** Si está en false el producto no se repone: no entra en la solapa Reposición. */
  trackStock: boolean;
  /** Costo del último lote con saldo. null si el producto no tiene lote vivo. */
  costoUnitario: number | null;
  proveedor: string | null;
  precioCompra: number | null;
}

/**
 * Trae todas las páginas de una tabla de Supabase.
 *
 * PostgREST corta en 1000 filas por configuración del servidor y un .limit()
 * más alto no levanta ese techo — hay que paginar. El orden por `id` es
 * imprescindible: sin ORDER BY, Postgres no garantiza ningún orden y entre
 * páginas se repiten y se pierden filas.
 */
async function traerTodo(
  tabla: string,
  columnas: string,
  filtrar?: (q: ReturnType<ReturnType<typeof getSupabaseClient>['from']>) => unknown,
): Promise<Record<string, unknown>[]> {
  const db = getSupabaseClient();
  const filas: Record<string, unknown>[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    let q = db.from(tabla).select(columnas).eq('business_id', OCA_BUSINESS_ID);
    if (filtrar) q = filtrar(q) as typeof q;
    const { data, error } = await q.order('id', { ascending: true }).range(from, from + PAGE - 1);
    if (error) {
      console.error(`[distribuidora-data] ${tabla} error:`, error.message);
      break;
    }
    if (!data?.length) break;
    filas.push(...(data as Record<string, unknown>[]));
    if (data.length < PAGE) break;
  }
  return filas;
}

/**
 * Productos activos de la rama DISTRIBUIDORA, con su stock, su precio de venta,
 * el costo de su último lote vivo y su precio de compra.
 *
 * Cobertura real de los datos al escribir esto: 387 productos, 387 con stock,
 * 298 con lote vivo y 145 con precio de compra. Los campos que faltan van en
 * null y el front los muestra como tales, en vez de asumir cero — un total que
 * aparenta ser completo cuando cubre un tercio del catálogo engaña más de lo
 * que informa.
 */
async function fetchCatalogoDistribuidora(): Promise<ProductoDistribuidora[]> {
  if (!process.env.SUPABASE_URL || !(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)) {
    return [];
  }
  const db = getSupabaseClient();

  const { data: catData, error: catError } = await db
    .from('categories')
    .select('id, name, parent_id')
    .eq('business_id', OCA_BUSINESS_ID);
  if (catError) {
    console.error('[distribuidora-data] categories error:', catError.message);
    return [];
  }

  const categorias: CategoriaRaw[] = (catData ?? []).map(c => {
    const r = c as Record<string, unknown>;
    return {
      id: String(r.id ?? ''),
      name: String(r.name ?? ''),
      parent_id: r.parent_id ? String(r.parent_id) : null,
    };
  });
  const porId = new Map(categorias.map(c => [c.id, c]));
  const idsDistribuidora = new Set(
    categorias.filter(c => c.id && esCategoriaDistribuidora(c.id, porId)).map(c => c.id),
  );
  if (idsDistribuidora.size === 0) return [];

  const [productos, lotes, precios] = await Promise.all([
    traerTodo('products', 'id, name, sku, stock, price, track_stock, unlimited_stock, category_id, archived_at',
      q => (q as { is: (c: string, v: null) => unknown }).is('archived_at', null)),
    traerTodo('product_lots', 'id, product_id, costo_unitario, cantidad_restante, created_at',
      q => (q as { gt: (c: string, v: number) => unknown }).gt('cantidad_restante', 0)),
    traerTodo('precios_compra', 'product_id, proveedor_nombre, proveedor, precio_unidad, observado_en'),
  ]);

  // product_id → costo del lote vivo más reciente
  const costoPorProducto = new Map<string, { costo: number; fecha: string }>();
  for (const l of lotes) {
    const pid = String(l.product_id ?? '');
    const costo = Number(l.costo_unitario ?? 0);
    const fecha = String(l.created_at ?? '');
    if (!pid || !Number.isFinite(costo)) continue;
    const previo = costoPorProducto.get(pid);
    if (!previo || fecha > previo.fecha) costoPorProducto.set(pid, { costo, fecha });
  }

  // product_id → precio de compra observado más recientemente
  const precioPorProducto = new Map<string, { proveedor: string | null; precio: number; fecha: string }>();
  for (const p of precios) {
    const pid = String(p.product_id ?? '');
    const precio = Number(p.precio_unidad ?? 0);
    const fecha = String(p.observado_en ?? '');
    if (!pid || !Number.isFinite(precio) || precio <= 0) continue;
    const previo = precioPorProducto.get(pid);
    if (!previo || fecha > previo.fecha) {
      const nombre = String(p.proveedor_nombre ?? p.proveedor ?? '').trim();
      precioPorProducto.set(pid, { proveedor: nombre || null, precio, fecha });
    }
  }

  return productos
    .filter(p => idsDistribuidora.has(String(p.category_id ?? '')))
    .map(p => {
      const id = String(p.id ?? '');
      const costo  = costoPorProducto.get(id);
      const compra = precioPorProducto.get(id);
      return {
        id,
        nombre: String(p.name ?? '(sin nombre)'),
        sku: p.sku ? String(p.sku) : null,
        stock: Number(p.stock ?? 0),
        precioVenta: Number(p.price ?? 0),
        trackStock: Boolean(p.track_stock) && !p.unlimited_stock,
        costoUnitario: costo ? costo.costo : null,
        proveedor: compra ? compra.proveedor : null,
        precioCompra: compra ? compra.precio : null,
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}
```

- [ ] **Step 4: Devolver el catálogo en la respuesta**

En el mismo archivo, buscar el bloque que arma la respuesta:

```ts
    return NextResponse.json({
      ok: true,
      kpi: hastaHoy.kpi,
      gastosPorMes: hastaHoy.gastosPorMes,
      topProveedores: hastaHoy.topProveedores,
      detalle: hastaHoy.detalle,
      mesDesde,
      mesHasta,
      finDeMes,
    });
```

Reemplazar por:

```ts
    // El catálogo es foto de AHORA, no del período: `products.stock` es el
    // stock actual. Por eso la clave de caché no lleva el rango — se comparte
    // entre períodos — y la solapa Reposición ignora el filtro.
    const catalogo = await withCacheSWR(
      `${CACHE_PREFIX}:catalogo`,
      () => fetchCatalogoDistribuidora(),
    );
    const valorStock = catalogo.reduce(
      (s, p) => s + (p.costoUnitario !== null ? p.stock * p.costoUnitario : 0),
      0,
    );

    return NextResponse.json({
      ok: true,
      kpi: { ...hastaHoy.kpi, valorStock },
      gastosPorMes: hastaHoy.gastosPorMes,
      topProveedores: hastaHoy.topProveedores,
      detalle: hastaHoy.detalle,
      catalogo,
      mesDesde,
      mesHasta,
      finDeMes,
    });
```

- [ ] **Step 5: Verificar contra la base**

Run: `npx tsc --noEmit`
Expected: sin errores en el archivo tocado.

Run: `npm test`
Expected: todos PASS.

Levantar el server (`preview_start` con la config `dashboard` de `.claude/launch.json`), iniciar sesión, y desde la consola del navegador:

```js
fetch('/api/distribuidora-data?mesDesde=2026-11&mesHasta=2026-11')
  .then(r => r.json())
  .then(d => ({
    productos: d.catalogo?.length,
    conCosto: d.catalogo?.filter(p => p.costoUnitario !== null).length,
    conPrecioCompra: d.catalogo?.filter(p => p.precioCompra !== null).length,
    valorStock: d.kpi?.valorStock,
  }));
```

Expected: `productos` alrededor de 380, `conCosto` alrededor de 298, `conPrecioCompra` alrededor de 145, y `valorStock` cerca de **$7.115.895** (el valor verificado contra la base al escribir el spec; puede moverse algo si cambió el stock).

- [ ] **Step 6: Commit**

```bash
git add src/app/api/distribuidora-data/route.ts
git commit -m "feat: el API de Distribuidora devuelve su catálogo con stock y precios"
```

---

### Task 4: Ventas de Distribuidora y velocidad de venta

**Files:**
- Modify: `src/app/api/distribuidora-data/route.ts`

**Interfaces:**
- Consumes: `fetchVentasSupabase(desdeStr: string, hastaStr: string)` y `localDePedidoConectOca(nombreCuenta: unknown): string | null` de `@/app/api/produccion-data/route` (el primero ya estaba exportado, el segundo lo exportó la Task 2). También `VENTANA_VELOCIDAD_DIAS` de `@/lib/data/reposicion` — Task 1.
- Produces: en la respuesta JSON, `ventas: { total: number; porLocal: Record<string, number>; porProducto: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }> }` y `velocidad: Record<string, number>` (product_id → unidades por día sobre los últimos 30 días). Los consumen las Tasks 5, 6 y 7.

**La clave del asunto:** `fetchVentasSupabase` ya devuelve `items`, `productCategoryMap` y `categoriasExcluidas`, donde "excluidas" son justamente las categorías de Distribuidora. Producción se queda con los ítems que NO están en ese set; acá hay que quedarse con los que **sí** están.

**Dos ventanas distintas:** la venta del período responde al filtro; la velocidad siempre mira los últimos 30 días desde hoy. Son dos llamadas con rangos distintos, cada una con su propia clave de caché.

- [ ] **Step 1: Agregar los imports**

En `src/app/api/distribuidora-data/route.ts`, el bloque de import de la route de producción quedó así en la Task 3:

```ts
import {
  OCA_BUSINESS_ID,
  esCategoriaDistribuidora,
  type CategoriaRaw,
} from '@/app/api/produccion-data/route';
```

Reemplazar por:

```ts
import {
  OCA_BUSINESS_ID,
  esCategoriaDistribuidora,
  fetchVentasSupabase,
  localDePedidoConectOca,
  type CategoriaRaw,
} from '@/app/api/produccion-data/route';
import { VENTANA_VELOCIDAD_DIAS, calcularVelocidadDiaria } from '@/lib/data/reposicion';
import { limitesUtcDelRango } from '@/lib/date-utils';
```

- [ ] **Step 2: Agregar la agregación de ventas**

En el mismo archivo, justo después de `fetchCatalogoDistribuidora` y antes de `export async function GET`, insertar:

```ts
// ── Ventas de Distribuidora (ConectOca) ──────────────────────────────────────

export interface VentasDistribuidora {
  total: number;
  /** Cuánto le compró cada sucursal. La clave es el nombre del local. */
  porLocal: Record<string, number>;
  porProducto: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
}

/**
 * Lo que Distribuidora le vendió a los locales por ConectOca en un rango.
 *
 * fetchVentasSupabase devuelve `categoriasExcluidas` = las categorías que
 * cuelgan de DISTRIBUIDORA. Producción se queda con los ítems que NO están
 * ahí; acá se hace exactamente lo contrario.
 */
async function fetchVentasDistribuidora(desdeISO: string, hastaISO: string): Promise<VentasDistribuidora> {
  const { items, productCategoryMap, categoriasExcluidas, accountNameMap } =
    await fetchVentasSupabase(desdeISO, hastaISO);

  const porLocal: Record<string, number> = {};
  const prodMap = new Map<string, { nombre: string; unidades: number; ingresos: number }>();
  let total = 0;

  for (const item of items) {
    const productId = String(item.product_id ?? '');
    const categoria = productCategoryMap[productId] ?? 'Sin área';
    if (!categoriasExcluidas.has(categoria)) continue; // no es de Distribuidora

    const cantidad = Number(item.quantity ?? 0);
    const precio   = Number(item.price    ?? 0);
    const importe  = cantidad * precio;
    total += importe;

    const local = localDePedidoConectOca(accountNameMap[String(item.user_id ?? '')]);
    // Los pedidos que no son de una de las 4 sucursales (Despacho, cuentas
    // personales) se agrupan aparte en vez de descartarse: si no, el desglose
    // por local no cuadraría con el total.
    const clave = local ?? 'Otros';
    porLocal[clave] = (porLocal[clave] ?? 0) + importe;

    const acc = prodMap.get(productId);
    if (acc) {
      acc.unidades += cantidad;
      acc.ingresos += importe;
    } else {
      prodMap.set(productId, {
        nombre: String(item.product_name ?? '(sin nombre)'),
        unidades: cantidad,
        ingresos: importe,
      });
    }
  }

  const porProducto = [...prodMap.entries()]
    .map(([productId, v]) => ({ productId, ...v }))
    .sort((a, b) => b.ingresos - a.ingresos);

  return { total, porLocal, porProducto };
}

/**
 * Unidades vendidas por día de cada producto, sobre los últimos
 * VENTANA_VELOCIDAD_DIAS días.
 *
 * A propósito NO respeta el filtro de período de la página: alimenta la solapa
 * Reposición, que responde "qué pido hoy". La velocidad de un mes cerrado no
 * sirve para decidir el pedido de esta semana.
 */
async function fetchVelocidadVenta(): Promise<Record<string, number>> {
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - VENTANA_VELOCIDAD_DIAS * 24 * 60 * 60 * 1000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const { desdeISO, hastaISO } = limitesUtcDelRango(iso(desde), iso(hoy));

  const { items, productCategoryMap, categoriasExcluidas } =
    await fetchVentasSupabase(desdeISO, hastaISO);

  const unidades: Record<string, number> = {};
  for (const item of items) {
    const productId = String(item.product_id ?? '');
    const categoria = productCategoryMap[productId] ?? 'Sin área';
    if (!categoriasExcluidas.has(categoria)) continue;
    unidades[productId] = (unidades[productId] ?? 0) + Number(item.quantity ?? 0);
  }

  const velocidad: Record<string, number> = {};
  for (const [productId, u] of Object.entries(unidades)) {
    velocidad[productId] = calcularVelocidadDiaria(u, VENTANA_VELOCIDAD_DIAS);
  }
  return velocidad;
}
```

- [ ] **Step 3: Devolver ventas y velocidad**

En el mismo archivo, el bloque de respuesta quedó así en la Task 3:

```ts
    const catalogo = await withCacheSWR(
      `${CACHE_PREFIX}:catalogo`,
      () => fetchCatalogoDistribuidora(),
    );
    const valorStock = catalogo.reduce(
      (s, p) => s + (p.costoUnitario !== null ? p.stock * p.costoUnitario : 0),
      0,
    );

    return NextResponse.json({
      ok: true,
      kpi: { ...hastaHoy.kpi, valorStock },
      gastosPorMes: hastaHoy.gastosPorMes,
      topProveedores: hastaHoy.topProveedores,
      detalle: hastaHoy.detalle,
      catalogo,
      mesDesde,
      mesHasta,
      finDeMes,
    });
```

Reemplazar por:

```ts
    const { desdeISO, hastaISO } = limitesUtcDelRango(
      desde.toISOString().slice(0, 10),
      hasta.toISOString().slice(0, 10),
    );

    const [catalogo, ventas, velocidad] = await Promise.all([
      // Foto de AHORA, no del período: la clave no lleva el rango.
      withCacheSWR(`${CACHE_PREFIX}:catalogo`, () => fetchCatalogoDistribuidora()),
      withCacheSWR(`${CACHE_PREFIX}:ventas:${desdeISO}:${hastaISO}`,
        () => fetchVentasDistribuidora(desdeISO, hastaISO)),
      // Ventana fija de 30 días: la clave lleva el día de hoy para que se
      // renueve una vez por día y no en cada request.
      withCacheSWR(`${CACHE_PREFIX}:velocidad:${hoyISOChile()}`, () => fetchVelocidadVenta()),
    ]);

    const valorStock = catalogo.reduce(
      (s, p) => s + (p.costoUnitario !== null ? p.stock * p.costoUnitario : 0),
      0,
    );

    return NextResponse.json({
      ok: true,
      kpi: { ...hastaHoy.kpi, valorStock, totalVentas: ventas.total },
      gastosPorMes: hastaHoy.gastosPorMes,
      topProveedores: hastaHoy.topProveedores,
      detalle: hastaHoy.detalle,
      catalogo,
      ventas,
      velocidad,
      ventanaVelocidadDias: VENTANA_VELOCIDAD_DIAS,
      mesDesde,
      mesHasta,
      finDeMes,
    });
```

- [ ] **Step 4: Verificar contra la base**

Run: `npx tsc --noEmit` y `npm test`
Expected: sin errores nuevos, todos los tests PASS.

Con el server levantado y sesión iniciada, desde la consola del navegador:

```js
fetch('/api/distribuidora-data?mesDesde=2026-11&mesHasta=2026-11')
  .then(r => r.json())
  .then(d => ({
    ventaTotal: d.kpi?.totalVentas,
    gasto: d.kpi?.totalGastos,
    porLocal: d.ventas?.porLocal,
    topProducto: d.ventas?.porProducto?.[0],
    productosConVelocidad: Object.keys(d.velocidad ?? {}).length,
  }));
```

Expected:
- `ventaTotal` cerca de **$18.280.241** (el valor que ya muestra el dashboard para noviembre en la fila referencial de Distribuidora).
- `gasto` cerca de **$17.288.834**.
- `porLocal` con las 4 sucursales y probablemente una clave `Otros`.
- `productosConVelocidad` alrededor de 342.

Si `ventaTotal` no se parece a los $18,28M, parar: significa que el filtro por categoría quedó invertido o que la rama de Distribuidora no se resolvió bien.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/distribuidora-data/route.ts
git commit -m "feat: el API de Distribuidora devuelve sus ventas y la velocidad de venta"
```

---

### Task 5: Página con solapas y Resumen financiero

**Files:**
- Create: `src/app/distribuidora/page.tsx`
- Modify: `src/components/layout/Sidebar.tsx`

**Interfaces:**
- Consumes: la respuesta de `/api/distribuidora-data` — Tasks 3 y 4: `kpi: { totalGastos, totalFacturas, valorStock, totalVentas }`, `gastosPorMes: { key, mes, monto }[]`, `topProveedores`, `catalogo: ProductoDistribuidora[]`, `ventas: VentasDistribuidora`, `velocidad: Record<string, number>`, `ventanaVelocidadDias: number`.
- Produces: el tipo `DistribuidoraData` exportado desde `src/app/distribuidora/page.tsx`, que importan las Tasks 6 y 7 para tipar sus props.

- [ ] **Step 1: Crear la página**

Crear `src/app/distribuidora/page.tsx`:

```tsx
'use client';

import { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend,
} from 'recharts';
import { Truck, TrendingUp, ShoppingCart, Boxes, Scale } from 'lucide-react';
import { MesPicker, defaultMesRange, mesKeyToLabel } from '@/components/ui/MesPicker';
import ReposicionTab from '@/components/distribuidora/ReposicionTab';
import ProductosTab from '@/components/distribuidora/ProductosTab';

// ─── Tipos ────────────────────────────────────────────────────────────────────
export interface ProductoDistribuidora {
  id: string;
  nombre: string;
  sku: string | null;
  stock: number;
  precioVenta: number;
  trackStock: boolean;
  costoUnitario: number | null;
  proveedor: string | null;
  precioCompra: number | null;
}

export interface DistribuidoraData {
  ok: boolean;
  kpi: {
    totalGastos: number;
    totalFacturas: number;
    /** Stock valorizado al costo del último lote vivo. Parcial: no todos tienen lote. */
    valorStock: number;
    /** Venta intercompañía a los locales por ConectOca. */
    totalVentas: number;
  };
  gastosPorMes: { key: string; mes: string; monto: number }[];
  topProveedores: { nombre: string; monto: number }[];
  catalogo: ProductoDistribuidora[];
  ventas: {
    total: number;
    porLocal: Record<string, number>;
    porProducto: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
  };
  velocidad: Record<string, number>;
  ventanaVelocidadDias: number;
  error?: string;
}

// ─── Formatters ───────────────────────────────────────────────────────────────
const fmt = (v: number) =>
  Math.abs(v) >= 1_000_000 ? `$${(v / 1_000_000).toFixed(1)}M` : `$${(v / 1_000).toFixed(0)}k`;
const fmtFull = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;

function CustomTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-2xl border px-4 py-3.5 text-[12px]"
      style={{ background: 'var(--card)', borderColor: 'var(--border-2)' }}>
      <p className="text-[10px] font-bold tracking-widest uppercase mb-2.5"
        style={{ color: 'var(--text-3)' }}>{label}</p>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center justify-between gap-6 mb-1.5 last:mb-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: p.color }} />
            <span style={{ color: 'var(--text-2)' }}>{p.name}</span>
          </div>
          <span className="font-bold" style={{ color: 'var(--text)' }}>{fmtFull(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

function KPICard({ label, value, sub, icon: Icon, color, loading }: {
  label: string; value: string; sub?: string;
  icon: React.ElementType; color: string; loading: boolean;
}) {
  return (
    <div className="rounded-2xl p-5 border flex items-start gap-4"
      style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${color}`}>
        <Icon className="w-5 h-5 text-white" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-wide mb-1"
          style={{ color: 'var(--text-3)' }}>{label}</p>
        {loading
          ? <div className="h-7 w-28 rounded-lg animate-pulse" style={{ background: 'var(--border)' }} />
          : <p className="text-2xl font-bold leading-tight" style={{ color: 'var(--text)' }}>{value}</p>}
        {sub && !loading && (
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-3)' }}>{sub}</p>
        )}
      </div>
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────
/** useSearchParams necesita un <Suspense> arriba o `next build` falla al prerenderizar. */
export default function DistribuidoraPage() {
  return (
    <Suspense fallback={null}>
      <DistribuidoraContenido />
    </Suspense>
  );
}

type Tab = 'resumen' | 'reposicion' | 'productos';

function DistribuidoraContenido() {
  const [data, setData]       = useState<DistribuidoraData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);

  const { desde: defDesde, hasta: defHasta } = defaultMesRange();
  const [mesDesde, setMesDesde] = useState(defDesde);
  const [mesHasta, setMesHasta] = useState(defHasta);

  // La solapa activa vive en la URL para poder compartir el link.
  const searchParams = useSearchParams();
  const tabInicial = searchParams.get('tab');
  const [tab, setTab] = useState<Tab>(
    tabInicial === 'reposicion' || tabInicial === 'productos' ? tabInicial : 'resumen',
  );
  function cambiarTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === 'resumen') url.searchParams.delete('tab');
    else url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url.toString());
  }

  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ mesDesde, mesHasta });
    let cancelled = false;
    fetch(`/api/distribuidora-data?${params}`)
      .then(r => r.json())
      .then((d: DistribuidoraData) => {
        if (cancelled) return;
        if (!d.ok) { setError(d.error ?? 'No se pudo cargar'); setData(null); return; }
        setData(d);
      })
      .catch(e => { if (!cancelled) setError(String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mesDesde, mesHasta]);

  const kpi = data?.kpi;
  const periodoLabel = mesDesde === mesHasta
    ? mesKeyToLabel(mesDesde)
    : `${mesKeyToLabel(mesDesde)} – ${mesKeyToLabel(mesHasta)}`;

  // Venta contra compra, mes a mes. La venta solo existe para el período
  // consultado, así que el gráfico muestra el gasto histórico y la venta
  // únicamente donde hay dato.
  const chartData = useMemo(() => {
    if (!data) return [];
    return data.gastosPorMes.map(g => ({ mes: g.mes, compras: g.monto }));
  }, [data]);

  const diferencia = (kpi?.totalVentas ?? 0) - (kpi?.totalGastos ?? 0);

  return (
    <div className="flex-1 min-h-screen p-3 sm:p-5 md:p-7 space-y-6" style={{ background: 'var(--bg)' }}>

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-600 flex items-center justify-center shadow-md">
            <Truck className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold leading-tight" style={{ color: 'var(--text)' }}>
              Distribuidora
            </h1>
            <p className="text-[12px]" style={{ color: 'var(--text-3)' }}>
              Compras · Venta a locales · Stock · Reposición
            </p>
          </div>
        </div>
        {/* MesPicker maneja su propio estado de apertura: solo recibe el
            rango y el callback. */}
        <MesPicker
          desde={mesDesde} hasta={mesHasta}
          onChange={(d, h) => { setMesDesde(d); setMesHasta(h); }}
        />
      </div>

      {error && (
        <div className="rounded-2xl border p-4 text-[13px]"
          style={{ background: 'var(--card)', borderColor: 'var(--border)', color: 'var(--text-2)' }}>
          {error}
        </div>
      )}

      {/* ── Solapas ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 p-1 rounded-xl w-fit"
        style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
        {([['resumen', 'Resumen'], ['reposicion', 'Reposición'], ['productos', 'Productos']] as const)
          .map(([id, texto]) => (
            <button
              key={id}
              onClick={() => cambiarTab(id)}
              className="px-4 py-1.5 rounded-lg text-[12px] font-semibold transition-colors"
              style={{
                background: tab === id ? 'var(--active-bg)' : 'transparent',
                color:      tab === id ? 'var(--active-text)' : 'var(--text-2)',
              }}
            >
              {texto}
            </button>
          ))}
      </div>

      {tab === 'resumen' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KPICard
              label="Venta a los locales"
              value={kpi ? fmt(kpi.totalVentas) : '—'}
              sub="Intercompañía: no suma al grupo"
              icon={TrendingUp} color="bg-cyan-600" loading={loading}
            />
            <KPICard
              label="Compras a proveedores"
              value={kpi ? fmt(kpi.totalGastos) : '—'}
              sub={kpi ? `${kpi.totalFacturas} facturas` : undefined}
              icon={ShoppingCart} color="bg-orange-500" loading={loading}
            />
            <KPICard
              label="Diferencia"
              value={kpi ? fmt(diferencia) : '—'}
              sub="Vende a costo: debería ser cercana a cero"
              icon={Scale}
              color={Math.abs(diferencia) > (kpi?.totalVentas ?? 0) * 0.1 ? 'bg-red-500' : 'bg-emerald-500'}
              loading={loading}
            />
            <KPICard
              label="Valor del stock"
              value={kpi ? fmt(kpi.valorStock) : '—'}
              sub={data ? `${data.catalogo.filter(p => p.costoUnitario !== null).length} de ${data.catalogo.length} productos valorizados` : undefined}
              icon={Boxes} color="bg-blue-500" loading={loading}
            />
          </div>

          <div className="rounded-2xl border p-5"
            style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
            <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
              Compras a proveedores por mes
            </h2>
            {loading
              ? <div className="h-56 rounded-xl animate-pulse" style={{ background: 'var(--border)' }} />
              : chartData.length === 0
                ? <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>Sin datos para el período</p>
                : (
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={chartData} barCategoryGap="30%" maxBarSize={36}>
                      <CartesianGrid strokeDasharray="4 2" stroke="var(--chart-grid)" vertical={false} />
                      <XAxis dataKey="mes" tick={{ fontSize: 11, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={v => fmt(v)} tick={{ fontSize: 11, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} width={56} />
                      <Tooltip content={<CustomTooltip />} cursor={{ fill: 'var(--hover)', radius: 6 }} />
                      <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: '11px', paddingTop: '14px' }}
                        formatter={v => <span style={{ color: 'var(--chart-axis)' }}>{v}</span>} />
                      <Bar dataKey="compras" name="Compras" fill="#F97316" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border p-5"
              style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
              <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
                Venta por local · {periodoLabel}
              </h2>
              {loading ? <div className="h-44 rounded-xl animate-pulse" style={{ background: 'var(--border)' }} />
                : !data || Object.keys(data.ventas.porLocal).length === 0
                  ? <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>Sin ventas en el período</p>
                  : (
                    <div className="space-y-2">
                      {Object.entries(data.ventas.porLocal)
                        .sort(([, a], [, b]) => b - a)
                        .map(([local, monto]) => (
                          <div key={local} className="flex items-center justify-between text-[13px]">
                            <span style={{ color: 'var(--text-2)' }}>{local}</span>
                            <span className="font-semibold" style={{ color: 'var(--text)' }}>{fmtFull(monto)}</span>
                          </div>
                        ))}
                    </div>
                  )}
            </div>

            <div className="rounded-2xl border p-5"
              style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
              <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
                Top proveedores
              </h2>
              {loading ? <div className="h-44 rounded-xl animate-pulse" style={{ background: 'var(--border)' }} />
                : !data?.topProveedores.length
                  ? <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>Sin datos</p>
                  : (
                    <div className="space-y-2">
                      {data.topProveedores.slice(0, 8).map(p => (
                        <div key={p.nombre} className="flex items-center justify-between text-[13px]">
                          <span className="truncate pr-3" style={{ color: 'var(--text-2)' }}>{p.nombre}</span>
                          <span className="font-semibold flex-shrink-0" style={{ color: 'var(--text)' }}>{fmtFull(p.monto)}</span>
                        </div>
                      ))}
                    </div>
                  )}
            </div>
          </div>
        </>
      )}

      {tab === 'reposicion' && (
        <ReposicionTab
          catalogo={data?.catalogo ?? []}
          velocidad={data?.velocidad ?? {}}
          ventanaDias={data?.ventanaVelocidadDias ?? 30}
          loading={loading}
        />
      )}

      {tab === 'productos' && (
        <ProductosTab
          catalogo={data?.catalogo ?? []}
          ventas={data?.ventas.porProducto ?? []}
          periodoLabel={periodoLabel}
          loading={loading}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 2: Agregar la entrada al menú**

En `src/components/layout/Sidebar.tsx`, la línea de imports de iconos dice hoy:

```tsx
import {
  LayoutDashboard, TrendingUp,
  Trash2, LogOut, Gauge, BarChart3, Factory, FileText,
} from 'lucide-react';
```

Reemplazar por:

```tsx
import {
  LayoutDashboard, TrendingUp,
  Trash2, LogOut, Gauge, BarChart3, Factory, FileText, Truck,
} from 'lucide-react';
```

Y en el array `navItems`, la línea:

```tsx
  { label: 'Producción',    href: '/produccion',     icon: Factory },
```

Reemplazar por:

```tsx
  { label: 'Producción',    href: '/produccion',     icon: Factory },
  { label: 'Distribuidora', href: '/distribuidora',  icon: Truck },
```

Y en el mapa `shortLabel` del nav móvil:

```tsx
          const shortLabel: Record<string, string> = {
            'Factor Índice': 'Factor',
            'Dashboard': 'Inicio',
            'Producción': 'Produc.',
          };
```

Reemplazar por:

```tsx
          const shortLabel: Record<string, string> = {
            'Factor Índice': 'Factor',
            'Dashboard': 'Inicio',
            'Producción': 'Produc.',
            'Distribuidora': 'Distrib.',
          };
```

**No tocar el filtro por rol** (`visibleNavItems`): los roles `local` y `produccion` siguen viendo solo su página.

- [ ] **Step 3: Verificar**

Las Tasks 6 y 7 todavía no existen, así que `npx tsc --noEmit` va a fallar con dos "Cannot find module" sobre `@/components/distribuidora/ReposicionTab` y `ProductosTab`. Eso es esperado en esta tarea.

Para poder verificar igual, crear los dos archivos como stubs mínimos que las tareas siguientes reemplazan por completo:

```tsx
// src/components/distribuidora/ReposicionTab.tsx
'use client';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';
export default function ReposicionTab(_: {
  catalogo: ProductoDistribuidora[];
  velocidad: Record<string, number>;
  ventanaDias: number;
  loading: boolean;
}) {
  return null;
}
```

```tsx
// src/components/distribuidora/ProductosTab.tsx
'use client';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';
export default function ProductosTab(_: {
  catalogo: ProductoDistribuidora[];
  ventas: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
  periodoLabel: string;
  loading: boolean;
}) {
  return null;
}
```

Run: `npx tsc --noEmit` y `npm test`
Expected: sin errores nuevos, todos los tests PASS.

Con el server levantado y sesión iniciada, abrir `/distribuidora` con el período en Noviembre 2026.
Expected: aparece "Distribuidora" en el menú lateral; los 4 KPIs muestran venta ≈ **$18,3M**, compras ≈ **$17,3M**, diferencia ≈ **$1,0M** y valor del stock ≈ **$7,1M**; el gráfico de compras por mes tiene barras; "Venta por local" lista las 4 sucursales. Las solapas Reposición y Productos se ven vacías — es lo esperado, son stubs.

- [ ] **Step 4: Commit**

```bash
git add src/app/distribuidora/page.tsx src/components/distribuidora/ src/components/layout/Sidebar.tsx
git commit -m "feat: página de Distribuidora con el resumen financiero"
```

---

### Task 6: Solapa Reposición

**Files:**
- Modify: `src/components/distribuidora/ReposicionTab.tsx` (reemplaza el stub de la Task 5 por completo)

**Interfaces:**
- Consumes: `ProductoDistribuidora` de `@/app/distribuidora/page` — Task 5. `calcularReposicion` y `DIAS_COBERTURA_DEFAULT` de `@/lib/data/reposicion` — Task 1.
- Props: `{ catalogo: ProductoDistribuidora[]; velocidad: Record<string, number>; ventanaDias: number; loading: boolean }`.

- [ ] **Step 1: Escribir el componente**

Reemplazar todo el contenido de `src/components/distribuidora/ReposicionTab.tsx` por:

```tsx
'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, PackageCheck } from 'lucide-react';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';
import { DIAS_COBERTURA_DEFAULT, calcularReposicion } from '@/lib/data/reposicion';

const fmtFull = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;
const fmtNum = (v: number) =>
  v.toLocaleString('es-CL', { maximumFractionDigits: 1 });

interface Fila {
  id: string;
  nombre: string;
  stock: number;
  velocidad: number;
  diasRestantes: number | null;
  sugerido: number;
  proveedor: string | null;
  precioCompra: number | null;
  costoLinea: number | null;
}

export default function ReposicionTab({
  catalogo, velocidad, ventanaDias, loading,
}: {
  catalogo: ProductoDistribuidora[];
  velocidad: Record<string, number>;
  ventanaDias: number;
  loading: boolean;
}) {
  const [diasCobertura, setDiasCobertura] = useState(DIAS_COBERTURA_DEFAULT);
  const [proveedorFiltro, setProveedorFiltro] = useState('todos');

  const { aPedir, sinMovimiento, proveedores } = useMemo(() => {
    // Solo productos que se reponen: los de stock ilimitado o sin seguimiento
    // no tienen nada que pedir (ver trackStock en el API).
    const elegibles = catalogo.filter(p => p.trackStock);

    const filas: Fila[] = elegibles.map(p => {
      const v = velocidad[p.id] ?? 0;
      const { diasRestantes, sugerido } = calcularReposicion(p.stock, v, diasCobertura);
      return {
        id: p.id,
        nombre: p.nombre,
        stock: p.stock,
        velocidad: v,
        diasRestantes,
        sugerido,
        proveedor: p.proveedor,
        precioCompra: p.precioCompra,
        costoLinea: p.precioCompra !== null ? sugerido * p.precioCompra : null,
      };
    });

    const conMovimiento = filas.filter(f => f.diasRestantes !== null);
    const sin = filas.filter(f => f.diasRestantes === null);

    return {
      // Orden por urgencia: primero lo que se acaba antes.
      aPedir: conMovimiento.sort((a, b) => (a.diasRestantes ?? 0) - (b.diasRestantes ?? 0)),
      sinMovimiento: sin.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      proveedores: [...new Set(filas.map(f => f.proveedor).filter((x): x is string => !!x))].sort(),
    };
  }, [catalogo, velocidad, diasCobertura]);

  const visibles = proveedorFiltro === 'todos'
    ? aPedir
    : proveedorFiltro === 'sin-proveedor'
      ? aPedir.filter(f => !f.proveedor)
      : aPedir.filter(f => f.proveedor === proveedorFiltro);

  const conSugerido = visibles.filter(f => f.sugerido > 0);
  const costoTotal  = conSugerido.reduce((s, f) => s + (f.costoLinea ?? 0), 0);
  const sinPrecio   = conSugerido.filter(f => f.costoLinea === null).length;

  if (loading) {
    return <div className="h-96 rounded-2xl animate-pulse" style={{ background: 'var(--border)' }} />;
  }

  return (
    <div className="space-y-4">
      {/* Controles */}
      <div className="rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-end gap-4"
        style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Días de cobertura
          </label>
          <input
            type="number" min={1} max={120} value={diasCobertura}
            onChange={e => setDiasCobertura(Math.max(1, Number(e.target.value) || 1))}
            className="w-24 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          />
        </div>
        <div className="flex-1">
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Proveedor
          </label>
          <select
            value={proveedorFiltro}
            onChange={e => setProveedorFiltro(e.target.value)}
            className="w-full sm:w-64 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <option value="todos">Todos</option>
            <option value="sin-proveedor">Sin proveedor cargado</option>
            {proveedores.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <p className="text-[11px] sm:text-right" style={{ color: 'var(--text-3)' }}>
          Stock de ahora y velocidad de los últimos {ventanaDias} días.<br />
          No responde al filtro de período de arriba.
        </p>
      </div>

      {/* Resumen del pedido */}
      <div className="rounded-2xl border p-4 flex flex-wrap items-center gap-x-8 gap-y-2"
        style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
        <div>
          <p className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>A pedir</p>
          <p className="text-xl font-bold" style={{ color: 'var(--text)' }}>{conSugerido.length} productos</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Costo estimado</p>
          <p className="text-xl font-bold" style={{ color: 'var(--text)' }}>{fmtFull(costoTotal)}</p>
        </div>
        {sinPrecio > 0 && (
          <p className="text-[12px] flex items-center gap-1.5" style={{ color: 'var(--text-3)' }}>
            <AlertTriangle className="w-3.5 h-3.5" />
            {sinPrecio} {sinPrecio === 1 ? 'producto queda' : 'productos quedan'} fuera del costo: sin precio de compra cargado
          </p>
        )}
      </div>

      {/* Tabla */}
      <div className="rounded-2xl border p-5" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
        <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
          Qué pedir
        </h2>
        {visibles.length === 0 ? (
          <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>
            Sin productos para este filtro
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-[12px] min-w-[640px]">
              <thead>
                <tr className="uppercase text-[10px] tracking-wider border-b"
                  style={{ color: 'var(--text-3)', borderColor: 'var(--border)' }}>
                  <th className="text-left pb-2 font-semibold">Producto</th>
                  <th className="text-right pb-2 font-semibold">Stock</th>
                  <th className="text-right pb-2 font-semibold">Venta/día</th>
                  <th className="text-right pb-2 font-semibold">Días</th>
                  <th className="text-right pb-2 font-semibold">Pedir</th>
                  <th className="text-left pb-2 font-semibold pl-4">Proveedor</th>
                  <th className="text-right pb-2 font-semibold">Costo</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map(f => {
                  const urgente = (f.diasRestantes ?? 99) <= diasCobertura;
                  return (
                    <tr key={f.id} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2 pr-3" style={{ color: 'var(--text)' }}>{f.nombre}</td>
                      <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(f.stock)}</td>
                      <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(f.velocidad)}</td>
                      <td className="py-2 text-right font-semibold"
                        style={{ color: urgente ? '#EF4444' : 'var(--text-2)' }}>
                        {f.diasRestantes !== null ? fmtNum(f.diasRestantes) : '—'}
                      </td>
                      <td className="py-2 text-right font-bold" style={{ color: 'var(--text)' }}>
                        {f.sugerido > 0 ? fmtNum(f.sugerido) : '—'}
                      </td>
                      <td className="py-2 pl-4 truncate max-w-[180px]" style={{ color: 'var(--text-3)' }}>
                        {f.proveedor ?? '—'}
                      </td>
                      <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>
                        {f.costoLinea !== null && f.sugerido > 0 ? fmtFull(f.costoLinea) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sin movimiento */}
      {sinMovimiento.length > 0 && (
        <div className="rounded-2xl border p-5" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
          <h2 className="text-[14px] font-semibold mb-1 flex items-center gap-2" style={{ color: 'var(--text)' }}>
            <PackageCheck className="w-4 h-4" />
            Sin movimiento ({sinMovimiento.length})
          </h2>
          <p className="text-[11px] mb-3" style={{ color: 'var(--text-3)' }}>
            No se vendieron en los últimos {ventanaDias} días, así que no se les puede proyectar cobertura.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]" style={{ color: 'var(--text-2)' }}>
            {sinMovimiento.map(f => (
              <span key={f.id}>{f.nombre} <span style={{ color: 'var(--text-3)' }}>({fmtNum(f.stock)})</span></span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verificar**

Run: `npx tsc --noEmit` y `npm test`
Expected: sin errores nuevos, todos los tests PASS.

En el navegador, `/distribuidora?tab=reposicion`.
Expected:
- La tabla lista productos ordenados por días de cobertura ascendente, los más urgentes en rojo arriba.
- Cambiar "Días de cobertura" de 10 a 20 **aumenta** las cantidades sugeridas y el costo estimado.
- El filtro por proveedor reduce la tabla.
- El resumen avisa cuántos productos quedaron fuera del costo por no tener precio de compra.
- La sección "Sin movimiento" lista alrededor de 37 productos (379 elegibles − 342 con venta).

- [ ] **Step 3: Commit**

```bash
git add src/components/distribuidora/ReposicionTab.tsx
git commit -m "feat: solapa de reposición con qué pedir y cuánto"
```

---

### Task 7: Solapa Productos

**Files:**
- Modify: `src/components/distribuidora/ProductosTab.tsx` (reemplaza el stub de la Task 5 por completo)

**Interfaces:**
- Consumes: `ProductoDistribuidora` de `@/app/distribuidora/page` — Task 5.
- Props: `{ catalogo: ProductoDistribuidora[]; ventas: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>; periodoLabel: string; loading: boolean }`.

- [ ] **Step 1: Escribir el componente**

Reemplazar todo el contenido de `src/components/distribuidora/ProductosTab.tsx` por:

```tsx
'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';

const fmtFull = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;
const fmtNum = (v: number) => v.toLocaleString('es-CL', { maximumFractionDigits: 1 });

/** Minúsculas y sin tildes, para que "limon" encuentre "Limón". */
function normalizar(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export default function ProductosTab({
  catalogo, ventas, periodoLabel, loading,
}: {
  catalogo: ProductoDistribuidora[];
  ventas: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
  periodoLabel: string;
  loading: boolean;
}) {
  const [busqueda, setBusqueda] = useState('');

  const filas = useMemo(() => {
    const ventaPorId = new Map(ventas.map(v => [v.productId, v]));
    const q = normalizar(busqueda.trim());
    return catalogo
      .filter(p => !q || normalizar(p.nombre).includes(q) || normalizar(p.sku ?? '').includes(q))
      .map(p => {
        const v = ventaPorId.get(p.id);
        return {
          ...p,
          unidadesVendidas: v?.unidades ?? 0,
          ingresos: v?.ingresos ?? 0,
          // Margen contra el costo del último lote. Distribuidora traspasa a
          // costo, así que lo esperable es cerca de cero; un valor grande
          // marca o un precio desactualizado o un lote mal costeado.
          margen: p.costoUnitario !== null && p.costoUnitario > 0
            ? ((p.precioVenta - p.costoUnitario) / p.costoUnitario) * 100
            : null,
        };
      })
      .sort((a, b) => b.ingresos - a.ingresos);
  }, [catalogo, ventas, busqueda]);

  if (loading) {
    return <div className="h-96 rounded-2xl animate-pulse" style={{ background: 'var(--border)' }} />;
  }

  return (
    <div className="rounded-2xl border p-5" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          <h2 className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
            Catálogo · {catalogo.length} productos
          </h2>
          <p className="text-[11px]" style={{ color: 'var(--text-3)' }}>
            Stock de ahora · ventas de {periodoLabel}
          </p>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-3)' }} />
          <input
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            placeholder="Buscar producto o SKU"
            className="pl-8 pr-3 py-1.5 rounded-lg text-[13px] border w-full sm:w-64"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          />
        </div>
      </div>

      {filas.length === 0 ? (
        <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>
          Sin productos para esta búsqueda
        </p>
      ) : (
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-[12px] min-w-[680px]">
            <thead>
              <tr className="uppercase text-[10px] tracking-wider border-b"
                style={{ color: 'var(--text-3)', borderColor: 'var(--border)' }}>
                <th className="text-left pb-2 font-semibold">Producto</th>
                <th className="text-right pb-2 font-semibold">Stock</th>
                <th className="text-right pb-2 font-semibold">Costo</th>
                <th className="text-right pb-2 font-semibold">Precio venta</th>
                <th className="text-right pb-2 font-semibold">Margen</th>
                <th className="text-right pb-2 font-semibold">Vendido</th>
                <th className="text-right pb-2 font-semibold">Ingresos</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(p => (
                <tr key={p.id} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                  <td className="py-2 pr-3" style={{ color: 'var(--text)' }}>
                    {p.nombre}
                    {p.sku && <span className="ml-2 text-[10px]" style={{ color: 'var(--text-3)' }}>{p.sku}</span>}
                  </td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(p.stock)}</td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>
                    {p.costoUnitario !== null ? fmtFull(p.costoUnitario) : '—'}
                  </td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtFull(p.precioVenta)}</td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>
                    {p.margen !== null ? `${p.margen.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(p.unidadesVendidas)}</td>
                  <td className="py-2 text-right font-semibold" style={{ color: 'var(--text)' }}>
                    {p.ingresos > 0 ? fmtFull(p.ingresos) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verificar**

Run: `npx tsc --noEmit` y `npm test`
Expected: sin errores nuevos, todos los tests PASS.

En el navegador, `/distribuidora?tab=productos` con Noviembre 2026.
Expected: la tabla lista alrededor de 380 productos ordenados por ingresos; la suma mental de los primeros se parece al total de venta del Resumen; el buscador filtra sin distinguir tildes; los productos sin lote vivo muestran "—" en Costo y Margen.

- [ ] **Step 3: Commit**

```bash
git add src/components/distribuidora/ProductosTab.tsx
git commit -m "feat: solapa de catálogo de Distribuidora"
```

---

### Task 8: Verificación end-to-end

**Files:** ninguno — es verificación.

**Importante:** esta app corre `next dev` con lock sobre `.next`. Si otra sesión tiene un servidor levantado en esta carpeta, `preview_start` falla con `Unable to acquire lock at .next/dev/lock`. Comprobar con `ps -eo pid,command | grep "next dev"` y pedirle al usuario que termine el otro proceso — no matarlo por cuenta propia. El login es corporativo y lo hace el usuario; el agente no puede ingresar credenciales.

- [ ] **Step 1: Cuadrar el Resumen contra el dashboard**

Abrir `/` en Noviembre 2026 y anotar la fila de Distribuidora del Resumen por Sucursal. Después abrir `/distribuidora` en el mismo mes.
Expected: la venta y el gasto del panel coinciden con los de esa fila (≈ $18.280.241 y ≈ $17.288.834). Si no coinciden, el filtro de categoría o el rango de fechas quedaron mal.

- [ ] **Step 2: Comprobar que el dashboard no se movió**

En `/` con Noviembre 2026.
Expected: Ventas Totales, Gastos Totales y el Índice 60 de las 4 sucursales idénticos a antes de este plan. Ninguna tarea tocó esos cálculos; si cambiaron, hay un efecto colateral que hay que encontrar.

- [ ] **Step 3: Probar la Reposición como la usaría el encargado**

Elegir un proveedor del filtro, subir los días de cobertura de 10 a 20 y revisar que las cantidades suban de forma coherente. Bajar a 5 y ver que bajen.
Expected: ningún `NaN`, ningún `Infinity`, ninguna cantidad negativa, y el costo estimado acompaña el cambio.

- [ ] **Step 4: Probar los roles**

Si hay un usuario de rol `local` o `produccion` a mano, confirmar que **no** ve "Distribuidora" en el menú.
Expected: `visibleNavItems` sigue filtrando igual que antes; el panel es para admin.

- [ ] **Step 5: Reportarle al usuario**

Mostrar los cuatro KPIs del Resumen, cuántos productos salieron a pedir con la cobertura por defecto, y cuántos quedaron sin costo estimado por falta de precio de compra.

---

## Self-Review Notes

- **Cobertura del spec:**
  - "Tres solapas: Resumen, Reposición, Productos" → Tasks 5, 6, 7.
  - "Reposición por velocidad, no por `min_stock`" → Task 1 (funciones) y Task 4 (`fetchVelocidadVenta`). En ningún lado se lee `min_stock`.
  - "Cobertura 10 días editable" → Task 1 (`DIAS_COBERTURA_DEFAULT`) y Task 6 (el input).
  - "Se extiende `/api/distribuidora-data`" → Tasks 3 y 4.
  - "Ruta en Next, no en el backend Express" → se respeta: no se toca `backend/`.
  - Tabla de datos disponibles → Task 3 los lee todos; los faltantes van en `null`.
  - "`business_replenishment_settings` no se usa" → ninguna tarea la consulta.
  - "Reposición ignora el filtro de período" → Task 4 (`fetchVelocidadVenta` con ventana propia, caché por día) y Task 6 (el cartel que lo aclara).
  - "Productos activos con track_stock y sin unlimited_stock" → Task 3 filtra `archived_at is null` y arma `trackStock`; Task 6 filtra por `trackStock`.
  - KPIs del Resumen, diferencia, evolución mensual, top proveedores, venta por local, top productos → Task 5.
  - Solapa Productos con stock, precios y venta por producto → Task 7.
  - Funciones puras testeadas con bordes → Task 1, 14 tests.
  - Verificación contra los números de noviembre → Tasks 3, 4, 5 y 8.
  - "Solo lectura" → constraint global; ninguna tarea escribe.
- **Desvío consciente del spec:** el spec decía que los tests de las funciones puras seguirían la convención de `produccion-data/route.test.ts` con mocks de módulo. Al ponerlas en `src/lib/data/reposicion.ts` en vez de dentro de la route, los mocks dejan de ser necesarios — `server-only` nunca entra en juego. Es estrictamente mejor y está justificado en la Task 1.
- **Consistencia de tipos:** `ProductoDistribuidora` se declara dos veces a propósito — en el API (Task 3) y en la página (Task 5) —, con los mismos campos y tipos, siguiendo el patrón del repo, donde cada página declara la forma de la respuesta que consume (ver `ProduccionData` en `src/app/produccion/page.tsx`). Las Tasks 6 y 7 importan la versión de la página. `velocidad` es `Record<string, number>` en las tres tareas que la tocan. `calcularReposicion` devuelve `{ diasRestantes, sugerido }` con esos nombres exactos en la Task 1 y se consume igual en la Task 6.
- **Dependencias entre tareas:** 2 antes de 3 y 4 (exporta los helpers). 1 antes de 4 y 6. 3 y 4 antes de 5. 5 antes de 6 y 7 (crea los stubs y el tipo). 8 al final.
- **Riesgo conocido:** la Task 4 llama a `fetchVentasSupabase` dos veces con rangos distintos (el período y los últimos 30 días), y cada llamada pagina todos los pedidos del rango. Se mitiga con `withCacheSWR` y claves separadas — la de velocidad se renueva una vez por día. Si aun así la ruta queda lenta, el paso siguiente sería una consulta dedicada que traiga solo `order_items` agregados en vez de los pedidos completos, pero eso es optimización prematura hasta medirlo.
