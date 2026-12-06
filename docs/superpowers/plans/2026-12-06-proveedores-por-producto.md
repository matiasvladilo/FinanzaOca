# Proveedores por producto y filtros en Reposición — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la solapa Reposición se pueda filtrar por categoría y por proveedor, con los proveedores cargados a mano en una pestaña de la planilla de Distribuidora.

**Architecture:** La categoría ya existe en ConectOca y solo hay que llevarla hasta la pantalla. Los proveedores no existen: se leen de una pestaña nueva, `Proveedores`, en la planilla que `getDistribuidoraConfig()` ya devuelve, con una fila por par producto+proveedor y su precio. El cruce con el catálogo va por SKU. Todo el parseo, el cruce, el filtrado y la elección de qué precio mostrar salen a funciones puras en `src/lib/data/`, así que se testean sin mocks y la UI queda fina.

**Tech Stack:** Next.js 16 (App Router), TypeScript, React, Vitest, Supabase (ConectOca), Google Sheets API.

## Global Constraints

- **La app sigue siendo de solo lectura.** Ninguna escritura a ConectOca ni a la planilla: nada de `insert`, `update`, `upsert`, `delete`, ni llamadas de escritura de la API de Sheets.
- **No se lee `precios_compra`.** Esa tabla la llena un scraper de precios online y la pisa en cada corrida; el panel dejó de usarla a propósito en el commit `74a87fa`. Si te encontrás agregándola de nuevo, parate.
- **El cruce producto ↔ planilla es por SKU, nunca por nombre.** El nombre en la planilla es solo para que el humano se ubique y el sistema lo ignora.
- **Si la pestaña `Proveedores` no existe, el panel no se rompe**: la lectura devuelve vacío y todo sigue funcionando como hoy. Esto tiene que valer en cada tarea, porque hoy la pestaña efectivamente no existe.
- Un dato que falta se muestra como "no se sabe", nunca como cero: un producto sin precio para el proveedor elegido queda fuera del costo estimado y se cuenta aparte.
- No se toca el dashboard, ni la solapa Resumen, ni la solapa Productos, ni el criterio de que la venta y el gasto de Distribuidora no suman a los totales del grupo.
- Suite completa: `npm test`. Debe quedar verde al final de cada tarea.
- `npx tsc --noEmit` no debe arrojar **ningún** error cuya ruta empiece con `src/`. Van a aparecer muchos de `codex-security/...`: ese directorio es local, no está trackeado y `tsconfig.json` lo levanta con `**/*.ts`. **No lo toques.**

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `src/lib/data/proveedores.ts` (nuevo) | Parsear la pestaña y cruzarla con el catálogo. Puro. |
| `src/lib/data/proveedores.test.ts` (nuevo) | Sus tests. Sin mocks. |
| `src/lib/data/reposicion.ts` (modificar) | Dos helpers puros nuevos: filtrar por categoría/proveedor y elegir qué costo mostrar. |
| `src/lib/data/reposicion.test.ts` (modificar) | Tests de esos dos helpers. |
| `src/app/api/distribuidora-data/route.ts` (modificar) | Sumar `categoria` al catálogo, leer la pestaña y cruzar. |
| `src/app/distribuidora/page.tsx` (modificar) | Tipos nuevos y pasar los datos a la solapa. |
| `src/components/distribuidora/ReposicionTab.tsx` (modificar) | Los dos filtros, la columna de costo y el aviso de filas sin cruce. |

---

### Task 1: Parsear la pestaña y cruzarla con el catálogo

**Files:**
- Create: `src/lib/data/proveedores.ts`
- Test: `src/lib/data/proveedores.test.ts`

**Interfaces:**
- Produces, todo exportado desde `src/lib/data/proveedores.ts`:
  - `interface ProveedorPrecio { proveedor: string; precio: number | null }`
  - `interface ParProveedor { sku: string; proveedor: string; precio: number | null }`
  - `parsearProveedoresSheet(filas: string[][]): { pares: ParProveedor[]; filasInvalidas: number }`
  - `cruzarProveedores<T extends { sku: string | null }>(catalogo: T[], pares: ParProveedor[]): { catalogo: (T & { proveedores: ProveedorPrecio[] })[]; sinMatch: number }`
- Los consumen la Task 3 (el API) y, vía los campos del JSON, las Tasks 4 y 5.

**Contexto del formato.** La pestaña tiene cuatro columnas — Producto, Código, Proveedor, Precio — y puede tener filas de título arriba, igual que las otras hojas del proyecto. Por eso el header se busca dinámicamente y las columnas por nombre con `findHeader`, como hace `fetchGastosFacturas` en `src/lib/data/gastos.ts`.

- [ ] **Step 1: Escribir los tests que fallan**

Crear `src/lib/data/proveedores.test.ts`:

```ts
import { describe, expect, test } from 'vitest';

import { cruzarProveedores, parsearProveedoresSheet } from './proveedores';

const HEADER = ['Producto', 'Código', 'Proveedor', 'Precio'];

describe('parsearProveedoresSheet', () => {
  test('lee una fila simple', () => {
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['Coca cola Zero 1.5lt', '7801610305560', 'Alvi', '9000'],
    ]);
    expect(pares).toEqual([{ sku: '7801610305560', proveedor: 'Alvi', precio: 9000 }]);
    expect(filasInvalidas).toBe(0);
  });

  test('un producto puede tener varios proveedores', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['Coca cola Zero', '7801610305560', 'Alvi', '9000'],
      ['Coca cola Zero', '7801610305560', 'Don Joaquín', '8700'],
    ]);
    expect(pares).toHaveLength(2);
    expect(pares.map(p => p.proveedor)).toEqual(['Alvi', 'Don Joaquín']);
  });

  test('encuentra el header aunque haya filas de título arriba', () => {
    const { pares } = parsearProveedoresSheet([
      ['PROVEEDORES POR PRODUCTO'],
      [],
      HEADER,
      ['Galleta', '7613032443191', 'Alvi', '650'],
    ]);
    expect(pares).toHaveLength(1);
  });

  test('no importa el orden de las columnas', () => {
    const { pares } = parsearProveedoresSheet([
      ['Precio', 'Proveedor', 'Código', 'Producto'],
      ['650', 'Alvi', '7613032443191', 'Galleta'],
    ]);
    expect(pares).toEqual([{ sku: '7613032443191', proveedor: 'Alvi', precio: 650 }]);
  });

  test('el precio acepta separador de miles y signo peso', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', '$12.500'],
    ]);
    expect(pares[0].precio).toBe(12500);
  });

  test('un precio vacío deja el par con precio null, no con cero', () => {
    // Saber que Alvi lo tiene ya sirve para filtrar, aunque no se haya cargado
    // el precio. Un 0 mentiría: diría que sale gratis.
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', ''],
    ]);
    expect(pares).toEqual([{ sku: '111', proveedor: 'Alvi', precio: null }]);
    expect(filasInvalidas).toBe(0);
  });

  test('una fila sin código o sin proveedor se descarta y se cuenta', () => {
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['Sin código', '', 'Alvi', '100'],
      ['Sin proveedor', '222', '', '100'],
      ['Buena', '333', 'Alvi', '100'],
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0].sku).toBe('333');
    expect(filasInvalidas).toBe(2);
  });

  test('las filas totalmente vacías no cuentan como inválidas', () => {
    // Una planilla real tiene filas en blanco al final; avisar de ellas sería
    // ruido, no información.
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', '100'],
      [],
      ['', '', '', ''],
    ]);
    expect(pares).toHaveLength(1);
    expect(filasInvalidas).toBe(0);
  });

  test('recorta espacios del código y del proveedor', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', '  111  ', '  Alvi  ', '100'],
    ]);
    expect(pares[0]).toEqual({ sku: '111', proveedor: 'Alvi', precio: 100 });
  });

  test('el mismo código con el mismo proveedor dos veces deja la última', () => {
    // Pasa al corregir un precio sin borrar la fila vieja. Gana la de más
    // abajo, que es la que el usuario escribió después.
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', '100'],
      ['X', '111', 'Alvi', '120'],
    ]);
    expect(pares).toEqual([{ sku: '111', proveedor: 'Alvi', precio: 120 }]);
  });

  test('una pestaña vacía o sin header no rompe', () => {
    expect(parsearProveedoresSheet([])).toEqual({ pares: [], filasInvalidas: 0 });
    expect(parsearProveedoresSheet([['nada', 'que', 'ver']])).toEqual({ pares: [], filasInvalidas: 0 });
  });
});

describe('cruzarProveedores', () => {
  const catalogo = [
    { id: 'a', sku: '111' },
    { id: 'b', sku: '222' },
    { id: 'c', sku: null },
  ];

  test('cuelga los proveedores del producto que corresponde', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(salida.find(p => p.id === 'a')!.proveedores).toEqual([{ proveedor: 'Alvi', precio: 100 }]);
    expect(salida.find(p => p.id === 'b')!.proveedores).toEqual([]);
  });

  test('ordena los proveedores del más barato al más caro', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'Alvi', precio: 9000 },
      { sku: '111', proveedor: 'Don Joaquín', precio: 8700 },
    ]);
    expect(salida.find(p => p.id === 'a')!.proveedores.map(x => x.proveedor))
      .toEqual(['Don Joaquín', 'Alvi']);
  });

  test('los proveedores sin precio van al final, no primeros', () => {
    // Ordenar con null como 0 los pondría arriba y harían parecer que son la
    // opción más barata.
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'SinPrecio', precio: null },
      { sku: '111', proveedor: 'Alvi', precio: 9000 },
    ]);
    expect(salida.find(p => p.id === 'a')!.proveedores.map(x => x.proveedor))
      .toEqual(['Alvi', 'SinPrecio']);
  });

  test('cuenta los pares cuyo código no existe en el catálogo', () => {
    const { sinMatch } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'Alvi', precio: 100 },
      { sku: '999', proveedor: 'Alvi', precio: 100 },
      { sku: '888', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(sinMatch).toBe(2);
  });

  test('un producto sin sku nunca cruza y queda sin proveedores', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(salida.find(p => p.id === 'c')!.proveedores).toEqual([]);
  });

  test('sin pares, todos los productos quedan con lista vacía y nada sin cruce', () => {
    const { catalogo: salida, sinMatch } = cruzarProveedores(catalogo, []);
    expect(salida.every(p => p.proveedores.length === 0)).toBe(true);
    expect(sinMatch).toBe(0);
  });

  test('conserva los campos originales del producto', () => {
    const { catalogo: salida } = cruzarProveedores([{ id: 'a', sku: '111', nombre: 'X' }], []);
    expect(salida[0]).toMatchObject({ id: 'a', sku: '111', nombre: 'X' });
  });
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `npx vitest run src/lib/data/proveedores.test.ts`
Expected: FAIL — `Failed to resolve import "./proveedores"`.

- [ ] **Step 3: Escribir la implementación**

Crear `src/lib/data/proveedores.ts`:

```ts
/**
 * proveedores.ts
 *
 * A qué proveedores se le puede comprar cada producto de Distribuidora, y a
 * qué precio.
 *
 * El dato se carga A MANO en la pestaña `Proveedores` de la planilla de
 * Distribuidora, con una fila por combinación producto + proveedor. No sale de
 * ConectOca: la tabla `precios_compra` que existe allá la llena un scraper de
 * precios online y la pisa en cada corrida, así que cualquier cosa cargada a
 * mano ahí se perdería.
 *
 * El cruce es por SKU y nunca por nombre: una diferencia de tipeo entre
 * "Coca Cola Zero 1.5" y "Coca cola Zero 1.5lt desechable" rompería la unión en
 * silencio y el producto no aparecería bajo su proveedor sin que nadie se
 * entere.
 *
 * Funciones puras, sin I/O: la lectura de la planilla la hace quien llama.
 */

import { findHeader, parseMonto } from '@/lib/data/parsers';

export interface ProveedorPrecio {
  proveedor: string;
  /** null = el proveedor lo tiene pero no se cargó el precio. Nunca 0. */
  precio: number | null;
}

export interface ParProveedor {
  sku: string;
  proveedor: string;
  precio: number | null;
}

/** Encabezados por los que se reconoce la fila de títulos. */
const HEADERS_CONOCIDOS = ['producto', 'código', 'codigo', 'sku', 'proveedor', 'precio'];

/**
 * Convierte las filas crudas de la pestaña en pares producto+proveedor.
 *
 * `filasInvalidas` cuenta las filas que tenían algo escrito pero no se pudieron
 * usar (sin código o sin proveedor), para poder avisarlo en pantalla. Las filas
 * en blanco no cuentan: toda planilla real las tiene al final y avisarlas sería
 * ruido.
 */
export function parsearProveedoresSheet(
  filas: string[][],
): { pares: ParProveedor[]; filasInvalidas: number } {
  const vacio = { pares: [] as ParProveedor[], filasInvalidas: 0 };
  if (filas.length < 2) return vacio;

  const headerIdx = filas.findIndex(r =>
    r.some(c => HEADERS_CONOCIDOS.includes((c ?? '').toLowerCase().trim())),
  );
  if (headerIdx === -1 || headerIdx >= filas.length - 1) return vacio;

  const headers = filas[headerIdx];
  const idx = {
    sku:       findHeader(headers, 'Código', 'Codigo', 'CÓDIGO', 'CODIGO', 'código', 'codigo', 'SKU', 'sku'),
    proveedor: findHeader(headers, 'Proveedor', 'PROVEEDOR', 'proveedor'),
    precio:    findHeader(headers, 'Precio', 'PRECIO', 'precio', 'Precio compra', 'Precio de compra'),
  };
  if (idx.sku === -1 || idx.proveedor === -1) return vacio;

  // Clave sku|proveedor → par. Un Map conserva el orden de inserción y deja
  // que la última fila repetida pise a la anterior, que es lo que pasa cuando
  // alguien corrige un precio sin borrar la fila vieja.
  const porClave = new Map<string, ParProveedor>();
  let filasInvalidas = 0;

  for (const fila of filas.slice(headerIdx + 1)) {
    const sku       = String(fila[idx.sku]       ?? '').trim();
    const proveedor = String(fila[idx.proveedor] ?? '').trim();
    const precioRaw = idx.precio === -1 ? '' : String(fila[idx.precio] ?? '').trim();

    const filaVacia = fila.every(c => !String(c ?? '').trim());
    if (filaVacia) continue;

    if (!sku || !proveedor) {
      filasInvalidas++;
      continue;
    }

    // parseMonto devuelve 0 tanto para "0" como para lo que no sabe parsear.
    // Acá 0 no es un precio válido — nadie compra gratis —, así que se guarda
    // como null y la columna de costo lo muestra como desconocido.
    const parseado = parseMonto(precioRaw);
    const precio = precioRaw && parseado > 0 ? parseado : null;

    porClave.set(`${sku}|${proveedor.toLowerCase()}`, { sku, proveedor, precio });
  }

  return { pares: [...porClave.values()], filasInvalidas };
}

/**
 * Le cuelga a cada producto del catálogo la lista de proveedores que lo tienen.
 *
 * `sinMatch` cuenta los pares de la planilla cuyo código no corresponde a
 * ningún producto — un código mal pegado, o un producto archivado. Se informa
 * en pantalla en vez de descartarse en silencio.
 */
export function cruzarProveedores<T extends { sku: string | null }>(
  catalogo: T[],
  pares: ParProveedor[],
): { catalogo: (T & { proveedores: ProveedorPrecio[] })[]; sinMatch: number } {
  const porSku = new Map<string, ProveedorPrecio[]>();
  for (const p of pares) {
    if (!p.sku) continue;
    const lista = porSku.get(p.sku);
    if (lista) lista.push({ proveedor: p.proveedor, precio: p.precio });
    else porSku.set(p.sku, [{ proveedor: p.proveedor, precio: p.precio }]);
  }

  // Del más barato al más caro. Los que no tienen precio van al final: tratar
  // null como 0 los pondría primeros y parecerían la opción más conveniente.
  for (const lista of porSku.values()) {
    lista.sort((a, b) => {
      if (a.precio === null && b.precio === null) return 0;
      if (a.precio === null) return 1;
      if (b.precio === null) return -1;
      return a.precio - b.precio;
    });
  }

  const skusDelCatalogo = new Set(catalogo.map(p => p.sku).filter((s): s is string => !!s));
  const sinMatch = pares.filter(p => p.sku && !skusDelCatalogo.has(p.sku)).length;

  return {
    catalogo: catalogo.map(p => ({
      ...p,
      proveedores: (p.sku && porSku.get(p.sku)) || [],
    })),
    sinMatch,
  };
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `npx vitest run src/lib/data/proveedores.test.ts`
Expected: PASS (18 tests).

- [ ] **Step 5: Verificar tipos y suite completa**

Run: `npx tsc --noEmit 2>&1 | grep "^src/"`
Expected: sin salida.

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/data/proveedores.ts src/lib/data/proveedores.test.ts
git commit -m "feat: parsear la pestaña de proveedores y cruzarla por SKU"
```

---

### Task 2: Filtrar por categoría y proveedor, y elegir qué costo mostrar

**Files:**
- Modify: `src/lib/data/reposicion.ts` (agregar al final)
- Modify: `src/lib/data/reposicion.test.ts` (agregar al final)

**Interfaces:**
- Consumes: `ProveedorPrecio` de `@/lib/data/proveedores` — Task 1.
- Produces, exportado desde `src/lib/data/reposicion.ts`:
  - `TODAS_LAS_CATEGORIAS = 'todas'` y `TODOS_LOS_PROVEEDORES = 'todos'` y `SIN_PROVEEDOR = 'sin-proveedor'`
  - `filtrarPorCategoriaYProveedor<T extends { categoria: string | null; proveedores: ProveedorPrecio[] }>(filas: T[], categoria: string, proveedor: string): T[]`
  - `costoUnitarioMostrado(proveedores: ProveedorPrecio[], ultimoCosto: number | null, proveedorFiltro: string): { costo: number | null; etiqueta: string | null }`
- Los consume la Task 5 (la solapa).

**Qué codifica `costoUnitarioMostrado`.** Es la tabla del spec, que define qué precio vale según el filtro:

| Filtro de proveedor | Costo que se muestra |
|---|---|
| Un proveedor elegido | El precio de ESE proveedor |
| Sin filtro, con proveedores cargados | El más barato, con el nombre de quién lo da en `etiqueta` |
| Sin filtro, sin proveedores | `ultimoCosto` — lo que se pagó la última vez |

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `src/lib/data/reposicion.test.ts`:

```ts
import {
  SIN_PROVEEDOR,
  TODAS_LAS_CATEGORIAS,
  TODOS_LOS_PROVEEDORES,
  costoUnitarioMostrado,
  filtrarPorCategoriaYProveedor,
} from './reposicion';

const fila = (categoria: string | null, proveedores: { proveedor: string; precio: number | null }[]) =>
  ({ categoria, proveedores });

describe('filtrarPorCategoriaYProveedor', () => {
  const filas = [
    fila('Abarrotes',       [{ proveedor: 'Alvi', precio: 100 }]),
    fila('Abarrotes',       [{ proveedor: 'Jumbo', precio: 120 }]),
    fila('Bebidas y Aguas', [{ proveedor: 'Alvi', precio: 900 }]),
    fila('Lácteos',         []),
    fila(null,              [{ proveedor: 'Alvi', precio: 50 }]),
  ];

  test('sin filtros devuelve todo', () => {
    expect(filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, TODOS_LOS_PROVEEDORES))
      .toHaveLength(5);
  });

  test('filtra por categoría', () => {
    expect(filtrarPorCategoriaYProveedor(filas, 'Abarrotes', TODOS_LOS_PROVEEDORES))
      .toHaveLength(2);
  });

  test('filtra por proveedor', () => {
    const r = filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, 'Alvi');
    expect(r).toHaveLength(3);
  });

  test('los dos filtros se combinan', () => {
    const r = filtrarPorCategoriaYProveedor(filas, 'Abarrotes', 'Alvi');
    expect(r).toHaveLength(1);
    expect(r[0].proveedores[0].proveedor).toBe('Alvi');
  });

  test('"sin proveedor" deja solo los que no tienen ninguno cargado', () => {
    const r = filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, SIN_PROVEEDOR);
    expect(r).toHaveLength(1);
    expect(r[0].categoria).toBe('Lácteos');
  });

  test('un producto sin categoría no aparece al filtrar por una categoría', () => {
    expect(filtrarPorCategoriaYProveedor(filas, 'Abarrotes', TODOS_LOS_PROVEEDORES)
      .every(f => f.categoria === 'Abarrotes')).toBe(true);
  });

  test('un proveedor que nadie tiene devuelve lista vacía, no todo', () => {
    expect(filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, 'Inexistente')).toEqual([]);
  });

  test('no muta el array de entrada', () => {
    const copia = [...filas];
    filtrarPorCategoriaYProveedor(filas, 'Abarrotes', 'Alvi');
    expect(filas).toEqual(copia);
  });
});

describe('costoUnitarioMostrado', () => {
  const dos = [
    { proveedor: 'Don Joaquín', precio: 8700 },
    { proveedor: 'Alvi', precio: 9000 },
  ];

  test('con un proveedor elegido usa el precio de ese proveedor', () => {
    expect(costoUnitarioMostrado(dos, 5000, 'Alvi')).toEqual({ costo: 9000, etiqueta: null });
  });

  test('sin filtro usa el más barato y dice de quién es', () => {
    expect(costoUnitarioMostrado(dos, 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 8700, etiqueta: 'Don Joaquín' });
  });

  test('sin filtro y sin proveedores cae al último costo pagado', () => {
    expect(costoUnitarioMostrado([], 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 5000, etiqueta: null });
  });

  test('sin proveedores y sin último costo devuelve null, no cero', () => {
    expect(costoUnitarioMostrado([], null, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: null, etiqueta: null });
  });

  test('el proveedor elegido sin precio cargado da null, no el de otro', () => {
    // Si Alvi lo tiene pero no cargaste cuánto sale, el pedido a Alvi no se
    // puede costear. Mostrar el precio de Don Joaquín sería mentir.
    const r = costoUnitarioMostrado([{ proveedor: 'Alvi', precio: null }, ...dos], 5000, 'Alvi');
    expect(r).toEqual({ costo: null, etiqueta: null });
  });

  test('un proveedor elegido que este producto no tiene da null', () => {
    expect(costoUnitarioMostrado(dos, 5000, 'Jumbo')).toEqual({ costo: null, etiqueta: null });
  });

  test('sin filtro, si ningún proveedor tiene precio, cae al último costo', () => {
    const sinPrecios = [{ proveedor: 'Alvi', precio: null }];
    expect(costoUnitarioMostrado(sinPrecios, 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 5000, etiqueta: null });
  });

  test('con el filtro "sin proveedor" cae al último costo', () => {
    expect(costoUnitarioMostrado([], 5000, SIN_PROVEEDOR)).toEqual({ costo: 5000, etiqueta: null });
  });
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `npx vitest run src/lib/data/reposicion.test.ts`
Expected: FAIL — los símbolos nuevos no existen todavía en `./reposicion`.

- [ ] **Step 3: Escribir la implementación**

Agregar al final de `src/lib/data/reposicion.ts`:

```ts
import type { ProveedorPrecio } from '@/lib/data/proveedores';

/** Valores especiales de los filtros de la solapa Reposición. */
export const TODAS_LAS_CATEGORIAS = 'todas';
export const TODOS_LOS_PROVEEDORES = 'todos';
export const SIN_PROVEEDOR = 'sin-proveedor';

/**
 * Aplica los dos filtros de la solapa. Genérico para que lo usen por igual las
 * secciones "Qué pedir" y "Sin movimiento" sin perder el tipo de cada una.
 */
export function filtrarPorCategoriaYProveedor<
  T extends { categoria: string | null; proveedores: ProveedorPrecio[] },
>(filas: T[], categoria: string, proveedor: string): T[] {
  return filas.filter(f => {
    if (categoria !== TODAS_LAS_CATEGORIAS && f.categoria !== categoria) return false;
    if (proveedor === TODOS_LOS_PROVEEDORES) return true;
    if (proveedor === SIN_PROVEEDOR) return f.proveedores.length === 0;
    return f.proveedores.some(p => p.proveedor === proveedor);
  });
}

/**
 * Qué precio unitario corresponde mostrar — y con qué total costear el pedido —
 * según el filtro de proveedor que esté puesto.
 *
 *   proveedor elegido          → el precio de ESE proveedor
 *   sin filtro, con precios    → el más barato, y `etiqueta` dice de quién es
 *   sin filtro, sin precios    → `ultimoCosto`, lo que se pagó la última vez
 *
 * Devuelve `costo: null` cuando no hay un precio honesto que mostrar, en vez de
 * caer a otro número: si elegiste pedirle a Alvi y no cargaste cuánto te sale
 * en Alvi, el precio de otro proveedor no responde esa pregunta.
 */
export function costoUnitarioMostrado(
  proveedores: ProveedorPrecio[],
  ultimoCosto: number | null,
  proveedorFiltro: string,
): { costo: number | null; etiqueta: string | null } {
  if (proveedorFiltro !== TODOS_LOS_PROVEEDORES && proveedorFiltro !== SIN_PROVEEDOR) {
    const elegido = proveedores.find(p => p.proveedor === proveedorFiltro);
    return { costo: elegido?.precio ?? null, etiqueta: null };
  }

  const conPrecio = proveedores.filter(p => p.precio !== null);
  if (conPrecio.length > 0) {
    // `cruzarProveedores` ya los dejó ordenados de más barato a más caro.
    const barato = conPrecio[0];
    return { costo: barato.precio, etiqueta: barato.proveedor };
  }

  return { costo: ultimoCosto, etiqueta: null };
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `npx vitest run src/lib/data/reposicion.test.ts`
Expected: PASS (los de antes más 16 nuevos).

- [ ] **Step 5: Verificar tipos y suite completa**

Run: `npx tsc --noEmit 2>&1 | grep "^src/"`
Expected: sin salida.

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/data/reposicion.ts src/lib/data/reposicion.test.ts
git commit -m "feat: filtros de categoría y proveedor, y elección del costo a mostrar"
```

---

### Task 3: El API suma categoría y proveedores al catálogo

**Files:**
- Modify: `src/app/api/distribuidora-data/route.ts`

**Interfaces:**
- Consumes: `parsearProveedoresSheet`, `cruzarProveedores`, `ProveedorPrecio` de `@/lib/data/proveedores` — Task 1.
- Produces: `ProductoDistribuidora` gana `categoria: string | null` y `proveedores: ProveedorPrecio[]`; la respuesta JSON gana `proveedoresSinMatch: number` y `proveedoresFilasInvalidas: number`. Los consumen las Tasks 4 y 5.

**Dónde está cada cosa en el archivo hoy:** el tipo `ProductoDistribuidora` está cerca del principio; `fetchCatalogoDistribuidora` arma `categorias` (un `CategoriaRaw[]`) y `idsDistribuidora` antes de traer productos, y termina con un `return productos.filter(...).map(...)`. El `GET` tiene un helper `sinRomper` que envuelve cada bloque de ConectOca y junta los que fallan en `fallos`.

- [ ] **Step 1: Importar lo que hace falta**

En `src/app/api/distribuidora-data/route.ts`, buscar la línea:

```ts
import { VENTANA_VELOCIDAD_DIAS, calcularVelocidadDiaria } from '@/lib/data/reposicion';
```

Reemplazar por:

```ts
import { VENTANA_VELOCIDAD_DIAS, calcularVelocidadDiaria } from '@/lib/data/reposicion';
import {
  cruzarProveedores,
  parsearProveedoresSheet,
  type ProveedorPrecio,
} from '@/lib/data/proveedores';
import { readSheet } from '@/lib/google-sheets';
```

**Ojo:** `getDistribuidoraConfig` ya está importado de `@/lib/google-sheets` más arriba; agregá `readSheet` a ese import existente en vez de duplicar la línea si tu editor no lo resuelve solo.

- [ ] **Step 2: Extender el tipo del producto**

En el mismo archivo, buscar:

```ts
  /** Costo del último lote, tenga saldo o no: lo que salió la última compra. */
  ultimoCosto: number | null;
}
```

Reemplazar por:

```ts
  /** Costo del último lote, tenga saldo o no: lo que salió la última compra. */
  ultimoCosto: number | null;
  /** Nombre de la subcategoría de Distribuidora (Abarrotes, Lácteos, …). */
  categoria: string | null;
  /**
   * A qué proveedores se le puede comprar, del más barato al más caro. Sale de
   * la pestaña `Proveedores` de la planilla, cargada a mano. Lista vacía = no
   * se cargó ninguno todavía.
   */
  proveedores: ProveedorPrecio[];
}
```

- [ ] **Step 3: Devolver la categoría de cada producto**

En `fetchCatalogoDistribuidora`, buscar el bloque final:

```ts
  return productos
    .filter(p => idsDistribuidora.has(String(p.category_id ?? '')))
    .map(p => {
      const id = String(p.id ?? '');
      const costo  = costoPorProducto.get(id);
      const ultimo = ultimoPorProducto.get(id);
      return {
        id,
        nombre: String(p.name ?? '(sin nombre)'),
        sku: p.sku ? String(p.sku) : null,
        stock: Number(p.stock ?? 0),
        precioVenta: Number(p.price ?? 0),
        trackStock: Boolean(p.track_stock) && !p.unlimited_stock,
        costoUnitario: costo ? costo.costo : null,
        ultimoCosto: ultimo ? ultimo.costo : null,
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
```

Reemplazar por:

```ts
  // category_id → nombre de la subcategoría, para poder filtrar por rubro en
  // la solapa Reposición. `categorias` ya se trajo arriba para resolver la
  // rama de Distribuidora, así que no cuesta una consulta extra.
  const nombrePorCategoria = new Map(categorias.map(c => [c.id, c.name.trim()]));

  return productos
    .filter(p => idsDistribuidora.has(String(p.category_id ?? '')))
    .map(p => {
      const id = String(p.id ?? '');
      const costo  = costoPorProducto.get(id);
      const ultimo = ultimoPorProducto.get(id);
      return {
        id,
        nombre: String(p.name ?? '(sin nombre)'),
        sku: p.sku ? String(p.sku) : null,
        stock: Number(p.stock ?? 0),
        precioVenta: Number(p.price ?? 0),
        trackStock: Boolean(p.track_stock) && !p.unlimited_stock,
        costoUnitario: costo ? costo.costo : null,
        ultimoCosto: ultimo ? ultimo.costo : null,
        categoria: nombrePorCategoria.get(String(p.category_id ?? '')) ?? null,
        // Lo llena el cruce con la planilla, fuera de esta función: acá no hay
        // nada que leer de ConectOca para esto.
        proveedores: [] as ProveedorPrecio[],
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
```

- [ ] **Step 4: Leer la pestaña de proveedores**

En el mismo archivo, justo después de que termina `fetchCatalogoDistribuidora` (antes del comentario `// ── Ventas de Distribuidora (ConectOca) ──`), insertar:

```ts
/**
 * Pares producto+proveedor cargados a mano en la pestaña `Proveedores` de la
 * planilla de Distribuidora.
 *
 * Si la pestaña todavía no existe, Google devuelve un error de rango y acá se
 * trata como "no hay datos cargados", no como un fallo: el panel tiene que
 * funcionar igual mientras la planilla se arma. Eso es distinto de un error de
 * ConectOca, que sí se reporta — ver `sinRomper` en el GET.
 */
async function fetchProveedoresSheet(): Promise<{
  pares: ReturnType<typeof parsearProveedoresSheet>['pares'];
  filasInvalidas: number;
}> {
  const config = getDistribuidoraConfig();
  if (!config) return { pares: [], filasInvalidas: 0 };

  let filas: string[][];
  try {
    filas = await readSheet(config.id, 'Proveedores!A1:Z2000');
  } catch (err) {
    // El caso esperado mientras la planilla no tenga la pestaña. Se loguea para
    // poder distinguirlo de una pestaña vacía si alguna vez hay que depurarlo.
    console.warn('[distribuidora-data] no se pudo leer la pestaña Proveedores:',
      err instanceof Error ? err.message : err);
    return { pares: [], filasInvalidas: 0 };
  }

  return parsearProveedoresSheet(filas);
}
```

- [ ] **Step 5: Cruzar y exponer en la respuesta**

En el `GET`, buscar la línea donde se calcula el catálogo dentro del `Promise.all` de los bloques de ConectOca — es la que llama a `sinRomper` con `'catalogo'` y `fetchCatalogoDistribuidora`. Dejala como está.

Después del `Promise.all`, antes de armar `valorStock`, insertar:

```ts
    // La planilla es una fuente aparte de ConectOca: que no esté cargada no es
    // un fallo del panel, así que esto va fuera de `sinRomper`.
    const { pares, filasInvalidas: proveedoresFilasInvalidas } = await fetchProveedoresSheet();
    const { catalogo: catalogoConProveedores, sinMatch: proveedoresSinMatch } =
      cruzarProveedores(catalogo, pares);
```

Y en el objeto que devuelve `NextResponse.json`, reemplazar la línea `catalogo,` por:

```ts
      catalogo: catalogoConProveedores,
      proveedoresSinMatch,
      proveedoresFilasInvalidas,
```

**Cuidado:** `valorStock` se calcula sobre `catalogo`. Dejalo sobre `catalogo` (el original) o cambialo a `catalogoConProveedores` — da lo mismo porque el cruce no toca `stock` ni `costoUnitario` —, pero no lo dupliques.

- [ ] **Step 6: Verificar**

Run: `npx tsc --noEmit 2>&1 | grep "^src/"`
Expected: sin salida.

Run: `npm test`
Expected: todos PASS.

Con el server levantado y sesión iniciada, desde la consola del navegador:

```js
fetch('/api/distribuidora-data?mesDesde=2026-11&mesHasta=2026-11&incluirConectOca=1')
  .then(r => r.json())
  .then(d => ({
    productos: d.catalogo?.length,
    conCategoria: d.catalogo?.filter(p => p.categoria).length,
    categorias: [...new Set(d.catalogo?.map(p => p.categoria))].sort(),
    conProveedores: d.catalogo?.filter(p => p.proveedores?.length > 0).length,
    sinMatch: d.proveedoresSinMatch,
    filasInvalidas: d.proveedoresFilasInvalidas,
  }));
```

Expected: `productos` 380, `conCategoria` 380, `categorias` con Abarrotes, Bebidas y Aguas, Congelados, Dulces y Chocolates, Galletas y cereales, Hogar, Limpieza, Lácteos y Snacks. Mientras la pestaña no exista: `conProveedores` 0, `sinMatch` 0, `filasInvalidas` 0 — y **el panel tiene que seguir funcionando igual que antes**, que es la prueba de que la ausencia de la pestaña no rompe nada.

- [ ] **Step 7: Commit**

```bash
git add src/app/api/distribuidora-data/route.ts
git commit -m "feat: el catálogo trae su categoría y sus proveedores cargados a mano"
```

---

### Task 4: Pasar los datos nuevos hasta la solapa

**Files:**
- Modify: `src/app/distribuidora/page.tsx`

**Interfaces:**
- Consumes: los campos nuevos del API — Task 3.
- Produces: `ProductoDistribuidora` de la página gana `categoria` y `proveedores`; `DistribuidoraData` gana `proveedoresSinMatch` y `proveedoresFilasInvalidas`; `ReposicionTab` recibe dos props nuevas. Lo consume la Task 5.

- [ ] **Step 1: Extender los tipos de la página**

En `src/app/distribuidora/page.tsx`, buscar el final de la interfaz `ProductoDistribuidora`, que hoy termina así:

```ts
  ultimoCosto: number | null;
}
```

Reemplazar por:

```ts
  ultimoCosto: number | null;
  /** Subcategoría de Distribuidora: Abarrotes, Lácteos, Limpieza… */
  categoria: string | null;
  /**
   * A qué proveedores se le compra, del más barato al más caro. Se carga a mano
   * en la pestaña `Proveedores` de la planilla de Distribuidora; lista vacía
   * significa que todavía no se cargó ninguno.
   */
  proveedores: { proveedor: string; precio: number | null }[];
}
```

- [ ] **Step 2: Extender el tipo de la respuesta**

En el mismo archivo, dentro de `interface DistribuidoraData`, buscar:

```ts
  velocidad: Record<string, number>;
  ventanaVelocidadDias: number;
```

Reemplazar por:

```ts
  velocidad: Record<string, number>;
  ventanaVelocidadDias: number;
  /** Filas de la planilla cuyo código no corresponde a ningún producto. */
  proveedoresSinMatch: number;
  /** Filas de la planilla con algo escrito pero sin código o sin proveedor. */
  proveedoresFilasInvalidas: number;
```

- [ ] **Step 3: Pasarle las props nuevas a la solapa**

En el mismo archivo, buscar el render de la solapa Reposición:

```tsx
      {tab === 'reposicion' && (
        <ReposicionTab
          catalogo={data?.catalogo ?? []}
          velocidad={data?.velocidad ?? {}}
          ventanaDias={data?.ventanaVelocidadDias ?? 30}
          loading={loading}
        />
      )}
```

Reemplazar por:

```tsx
      {tab === 'reposicion' && (
        <ReposicionTab
          catalogo={data?.catalogo ?? []}
          velocidad={data?.velocidad ?? {}}
          ventanaDias={data?.ventanaVelocidadDias ?? 30}
          sinMatch={data?.proveedoresSinMatch ?? 0}
          filasInvalidas={data?.proveedoresFilasInvalidas ?? 0}
          loading={loading}
        />
      )}
```

- [ ] **Step 4: Verificar**

`ReposicionTab` todavía no acepta esas dos props, así que `tsc` va a fallar con dos errores en `src/app/distribuidora/page.tsx` sobre props que no existen. **Eso es lo esperado en esta tarea** y lo resuelve la Task 5.

Run: `npm test`
Expected: todos PASS — ningún test toca estos archivos.

- [ ] **Step 5: Commit**

```bash
git add src/app/distribuidora/page.tsx
git commit -m "feat: la página pasa categoría y proveedores a la solapa de reposición"
```

---

### Task 5: Los dos filtros en la solapa Reposición

**Files:**
- Modify: `src/components/distribuidora/ReposicionTab.tsx`

**Interfaces:**
- Consumes: `ProductoDistribuidora` (con `categoria` y `proveedores`) de `@/app/distribuidora/page` — Task 4; `filtrarPorCategoriaYProveedor`, `costoUnitarioMostrado`, `TODAS_LAS_CATEGORIAS`, `TODOS_LOS_PROVEEDORES`, `SIN_PROVEEDOR` de `@/lib/data/reposicion` — Task 2.
- Props nuevas: `sinMatch: number`, `filasInvalidas: number`.

- [ ] **Step 1: Ampliar los imports y el tipo de fila**

En `src/components/distribuidora/ReposicionTab.tsx`, buscar:

```tsx
import { DIAS_COBERTURA_DEFAULT, calcularReposicion } from '@/lib/data/reposicion';
```

Reemplazar por:

```tsx
import {
  DIAS_COBERTURA_DEFAULT,
  SIN_PROVEEDOR,
  TODAS_LAS_CATEGORIAS,
  TODOS_LOS_PROVEEDORES,
  calcularReposicion,
  costoUnitarioMostrado,
  filtrarPorCategoriaYProveedor,
} from '@/lib/data/reposicion';
import type { ProveedorPrecio } from '@/lib/data/proveedores';
```

Y en la interfaz `Fila`, buscar:

```tsx
  /** Lo que salió la última compra de este producto. null si nunca se compró. */
  ultimoCosto: number | null;
  /** Lo que costaría pedir `sugerido` a ese último costo. */
  costoLinea: number | null;
}
```

Reemplazar por:

```tsx
  /** Lo que salió la última compra de este producto. null si nunca se compró. */
  ultimoCosto: number | null;
  categoria: string | null;
  proveedores: ProveedorPrecio[];
}
```

**`costoLinea` se va de la interfaz a propósito**: ahora depende del filtro de proveedor, que cambia sin que cambie el catálogo, así que se calcula al renderizar en vez de quedar congelado en el `useMemo`.

- [ ] **Step 2: Reemplazar el cuerpo del componente hasta los totales**

Buscar desde `export default function ReposicionTab({` hasta la línea que define `sinCosto`, que hoy es:

```tsx
export default function ReposicionTab({
  catalogo, velocidad, ventanaDias, loading,
}: {
  catalogo: ProductoDistribuidora[];
  velocidad: Record<string, number>;
  ventanaDias: number;
  loading: boolean;
}) {
  const [diasCobertura, setDiasCobertura] = useState(DIAS_COBERTURA_DEFAULT);

  const { aPedir, sinMovimiento } = useMemo(() => {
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
        // `ultimoCosto`, no `costoUnitario`: acá interesa cuánto salió la
        // última compra, no cuánto vale el stock en bodega. Los productos más
        // urgentes están en cero y por definición no tienen lote con saldo —
        // con `costoUnitario` las filas de arriba de la tabla salían todas
        // sin precio, que es justo donde hace falta.
        ultimoCosto: p.ultimoCosto,
        costoLinea: p.ultimoCosto !== null ? sugerido * p.ultimoCosto : null,
      };
    });

    const conMovimiento = filas.filter(tieneMovimiento);
    const sin = filas.filter(f => !tieneMovimiento(f));

    return {
      // Orden por urgencia: primero lo que se acaba antes.
      aPedir: conMovimiento.sort((a, b) => a.diasRestantes - b.diasRestantes),
      sinMovimiento: sin.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    };
  }, [catalogo, velocidad, diasCobertura]);

  const visibles       = aPedir;
  const sinMovVisibles = sinMovimiento;

  const conSugerido = visibles.filter(f => f.sugerido > 0);
  const costoTotal  = conSugerido.reduce((s, f) => s + (f.costoLinea ?? 0), 0);
  const sinCosto    = conSugerido.filter(f => f.costoLinea === null).length;
```

Reemplazar todo ese bloque por:

```tsx
export default function ReposicionTab({
  catalogo, velocidad, ventanaDias, sinMatch, filasInvalidas, loading,
}: {
  catalogo: ProductoDistribuidora[];
  velocidad: Record<string, number>;
  ventanaDias: number;
  /** Filas de la planilla cuyo código no corresponde a ningún producto. */
  sinMatch: number;
  /** Filas de la planilla con algo escrito pero sin código o sin proveedor. */
  filasInvalidas: number;
  loading: boolean;
}) {
  const [diasCobertura, setDiasCobertura]   = useState(DIAS_COBERTURA_DEFAULT);
  const [categoriaFiltro, setCategoriaFiltro] = useState(TODAS_LAS_CATEGORIAS);
  const [proveedorFiltro, setProveedorFiltro] = useState(TODOS_LOS_PROVEEDORES);

  const { aPedir, sinMovimiento, categorias, proveedores } = useMemo(() => {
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
        // `ultimoCosto`, no `costoUnitario`: acá interesa cuánto salió la
        // última compra, no cuánto vale el stock en bodega. Los productos más
        // urgentes están en cero y por definición no tienen lote con saldo —
        // con `costoUnitario` las filas de arriba de la tabla salían todas
        // sin precio, que es justo donde hace falta.
        ultimoCosto: p.ultimoCosto,
        categoria: p.categoria,
        proveedores: p.proveedores,
      };
    });

    const conMovimiento = filas.filter(tieneMovimiento);
    const sin = filas.filter(f => !tieneMovimiento(f));

    return {
      // Orden por urgencia: primero lo que se acaba antes.
      aPedir: conMovimiento.sort((a, b) => a.diasRestantes - b.diasRestantes),
      sinMovimiento: sin.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      // Las opciones de los filtros salen de TODAS las filas elegibles, no de
      // las visibles: si salieran de las visibles, elegir un filtro vaciaría
      // el otro y no se podría volver atrás.
      categorias: [...new Set(filas.map(f => f.categoria).filter((c): c is string => !!c))]
        .sort((a, b) => a.localeCompare(b, 'es')),
      proveedores: [...new Set(filas.flatMap(f => f.proveedores.map(p => p.proveedor)))]
        .sort((a, b) => a.localeCompare(b, 'es')),
    };
  }, [catalogo, velocidad, diasCobertura]);

  // Los filtros aplican a las DOS secciones: elegir un proveedor y seguir
  // viendo abajo los productos sin movimiento de todos sería desconcertante.
  const visibles       = filtrarPorCategoriaYProveedor(aPedir, categoriaFiltro, proveedorFiltro);
  const sinMovVisibles = filtrarPorCategoriaYProveedor(sinMovimiento, categoriaFiltro, proveedorFiltro);

  // El costo depende del filtro de proveedor, así que se resuelve acá y no en
  // el useMemo de arriba: cambiar de proveedor cambia el precio de cada línea
  // sin que cambie el catálogo.
  const conSugerido = visibles
    .filter(f => f.sugerido > 0)
    .map(f => {
      const { costo, etiqueta } = costoUnitarioMostrado(f.proveedores, f.ultimoCosto, proveedorFiltro);
      return { ...f, costoUnit: costo, etiquetaCosto: etiqueta, costoLinea: costo !== null ? f.sugerido * costo : null };
    });
  const costoTotal = conSugerido.reduce((s, f) => s + (f.costoLinea ?? 0), 0);
  const sinCosto   = conSugerido.filter(f => f.costoLinea === null).length;
```

- [ ] **Step 3: Agregar los dos selectores a la barra de controles**

Buscar el bloque de controles, que hoy es:

```tsx
        <p className="text-[11px] flex-1 sm:text-right" style={{ color: 'var(--text-3)' }}>
          Stock de ahora y velocidad de los últimos {ventanaDias} días.<br />
          No responde al filtro de período de arriba.
        </p>
      </div>
```

Reemplazar por:

```tsx
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Categoría
          </label>
          <select
            value={categoriaFiltro}
            onChange={e => setCategoriaFiltro(e.target.value)}
            className="w-full sm:w-44 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <option value={TODAS_LAS_CATEGORIAS}>Todas</option>
            {categorias.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Proveedor
          </label>
          <select
            value={proveedorFiltro}
            onChange={e => setProveedorFiltro(e.target.value)}
            className="w-full sm:w-48 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <option value={TODOS_LOS_PROVEEDORES}>Todos</option>
            <option value={SIN_PROVEEDOR}>Sin proveedor asignado</option>
            {proveedores.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>

        <p className="text-[11px] flex-1 sm:text-right" style={{ color: 'var(--text-3)' }}>
          Stock de ahora y velocidad de los últimos {ventanaDias} días.<br />
          No responde al filtro de período de arriba.
        </p>
      </div>

      {(sinMatch > 0 || filasInvalidas > 0) && (
        <p className="text-[12px] flex items-center gap-1.5 px-1" style={{ color: 'var(--text-3)' }}>
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
          {sinMatch > 0 && (
            <span>
              {sinMatch} {sinMatch === 1 ? 'fila' : 'filas'} de la planilla de proveedores
              {sinMatch === 1 ? ' no coincide' : ' no coinciden'} con ningún producto.
            </span>
          )}
          {filasInvalidas > 0 && (
            <span>
              {filasInvalidas} {filasInvalidas === 1 ? 'fila' : 'filas'} sin código o sin proveedor.
            </span>
          )}
        </p>
      )}
```

- [ ] **Step 4: Usar el costo del filtro en la tabla**

Buscar el encabezado de la columna y su celda. El encabezado hoy es:

```tsx
                  <th className="text-right pb-2 font-semibold">Costo unit.</th>
```

Dejalo igual. La tabla hoy itera `visibles`; tiene que iterar las filas ya costeadas. Buscar:

```tsx
                {visibles.map(f => {
```

Reemplazar por:

```tsx
                {/* `conCosto` y no `visibles`: el costo de cada línea depende
                    del proveedor elegido, así que se resuelve antes de pintar.
                    Incluye también las filas con sugerido 0, para que la tabla
                    siga mostrando todo lo visible y no solo lo que se pide. */}
                {visibles.map(fv => {
                  const { costo, etiqueta } = costoUnitarioMostrado(fv.proveedores, fv.ultimoCosto, proveedorFiltro);
                  const f = { ...fv, costoUnit: costo, etiquetaCosto: etiqueta,
                              costoLinea: costo !== null ? fv.sugerido * costo : null };
```

Y la celda del costo unitario, que hoy es:

```tsx
                      <td className="py-2 text-right" style={{ color: 'var(--text-3)' }}>
                        {f.ultimoCosto !== null ? fmtFull(f.ultimoCosto) : '—'}
                      </td>
```

Reemplazar por:

```tsx
                      <td className="py-2 text-right" style={{ color: 'var(--text-3)' }}>
                        {f.costoUnit !== null ? fmtFull(f.costoUnit) : '—'}
                        {f.etiquetaCosto && (
                          <span className="ml-1 text-[10px]" title="El más barato de los proveedores cargados">
                            {f.etiquetaCosto}
                          </span>
                        )}
                      </td>
```

- [ ] **Step 5: Mostrar las secciones filtradas y ajustar los textos**

Buscar el texto de tabla vacía:

```tsx
            Sin productos con movimiento en el período
```

Reemplazar por:

```tsx
            Sin productos para estos filtros
```

Y confirmá que la sección "Sin movimiento" del final use `sinMovVisibles` (ya lo hace) y que su contador muestre `sinMovVisibles.length`, no el total sin filtrar.

- [ ] **Step 6: Verificar**

Run: `npx tsc --noEmit 2>&1 | grep "^src/"`
Expected: sin salida — acá se resuelven también los dos errores que la Task 4 dejó abiertos.

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/distribuidora/ReposicionTab.tsx
git commit -m "feat: filtros de categoría y proveedor en la solapa de reposición"
```

---

### Task 6: Verificación end-to-end y planilla inicial

**Files:** ninguno de código.

**Importante:** la app corre `next dev` con lock sobre `.next`. Si otra sesión tiene un servidor levantado en esta carpeta, `preview_start` falla con `Unable to acquire lock at .next/dev/lock`; comprobá con `ps -eo pid,command | grep "next dev"` y pedíselo al usuario en vez de matar el proceso. El login es corporativo y lo hace el usuario.

También: en recarga completa, `/distribuidora` y `/produccion` renderizan el `<main>` vacío por un problema preexistente con `useSearchParams` dentro de `<Suspense fallback={null}>`. **Navegá desde el menú lateral**, que funciona bien, y no lo confundas con un bug de este trabajo.

- [ ] **Step 1: Verificar que sin planilla no cambió nada**

Con la pestaña `Proveedores` todavía inexistente, abrir `/distribuidora?tab=reposicion` por el menú.
Expected: la tabla muestra las mismas 342 filas de antes, "Sin movimiento (37)", el costo estimado sigue saliendo del último costo pagado, el filtro de Categoría lista las 9 categorías y el de Proveedor muestra solo "Todos" y "Sin proveedor asignado". Ningún aviso de filas sin cruce.

- [ ] **Step 2: Probar el filtro de categoría**

Elegir **Abarrotes**.
Expected: quedan solo productos de abarrotes; el conteo "A pedir" y el costo estimado bajan en consecuencia; la sección "Sin movimiento" también se achica. Volver a "Todas" restaura los números del Step 1.

- [ ] **Step 3: Generar la planilla inicial**

Correr contra ConectOca (proyecto `xxmiujtywnnlqmekakzq`) una consulta que devuelva, para los productos elegibles de la rama DISTRIBUIDORA, el nombre y el SKU ordenados por categoría y nombre:

```sql
with rama as (
  select id from categories where upper(trim(name)) = 'DISTRIBUIDORA'
  union
  select c.id from categories c join categories r on c.parent_id = r.id
   where upper(trim(r.name)) = 'DISTRIBUIDORA'
)
select c.name as categoria, p.name as producto, p.sku as codigo
from products p join categories c on c.id = p.category_id
where p.category_id in (select id from rama)
  and p.archived_at is null and p.track_stock and not coalesce(p.unlimited_stock, false)
order by c.name, p.name;
```

Entregarle al usuario ese resultado como contenido para pegar en la pestaña `Proveedores`, con los encabezados `Producto | Código | Proveedor | Precio` y las dos últimas columnas vacías. Avisarle que los productos sin SKU — si los hay — no se van a poder cruzar y conviene cargarles el código en ConectOca primero.

- [ ] **Step 4: Probar con datos reales**

Pedirle al usuario que cargue unas pocas filas de prueba en la pestaña (dos o tres productos, uno de ellos con dos proveedores distintos a precios distintos) y recargar el panel.
Expected:
- El filtro de Proveedor ahora lista esos proveedores.
- Elegir uno deja solo sus productos, y el costo unitario pasa a ser el precio de ESE proveedor.
- Sin filtro, el producto con dos proveedores muestra el más barato con el nombre al lado.
- El costo estimado del pedido cambia al cambiar de proveedor.

- [ ] **Step 5: Probar los avisos**

Pedirle que agregue a propósito una fila con un código inventado y otra sin proveedor.
Expected: aparece el aviso con los dos conteos, y esas filas no ensucian la tabla.

- [ ] **Step 6: Confirmar que el dashboard no se movió**

Abrir `/` en Noviembre 2026.
Expected: Ventas $169.555.807, Gastos $104.613.021, Índice 60 de los locales 55.1 / 74.7 / 53.8 / 64.9. Ninguna tarea tocó esos cálculos.

---

## Self-Review Notes

- **Cobertura del spec:**
  - Pestaña `Proveedores` con Producto/Código/Proveedor/Precio, encabezados tolerantes → Task 1.
  - Varios proveedores por producto, precio por par, proveedores no son lista fija → Task 1 (el parseo no valida contra ninguna lista).
  - Cruce por SKU y no por nombre → Task 1 (`cruzarProveedores`), y Task 6 Step 3 entrega la planilla pre-cargada para que nadie tipee códigos.
  - Filas sin cruce y filas inválidas visibles en pantalla → Task 1 las cuenta, Task 3 las expone, Task 5 las muestra junto a los filtros.
  - Producto sin proveedores visible como "sin proveedor asignado" → Task 5 (opción del selector).
  - Filtro de categoría desde `products.category_id` → Task 3 Step 3 y Task 5.
  - Los dos filtros aplican a las dos secciones → Task 5 Step 2 (`filtrarPorCategoriaYProveedor` sobre `aPedir` y `sinMovimiento`).
  - Costo según el filtro, con la tabla de tres casos → Task 2 (`costoUnitarioMostrado`) y Task 5 Step 4.
  - Marcar dónde conviene comprar → Task 5 Step 4 (la etiqueta con el nombre del más barato).
  - Si la pestaña no existe, nada se rompe → Task 3 Step 4 (el `try/catch`) y Task 6 Step 1 lo verifica explícitamente.
  - Funciones puras testeadas sin mocks → Tasks 1 y 2, 34 tests entre las dos.
  - Solo lectura → constraint global; ninguna tarea escribe.
- **Consistencia de tipos:** `ProveedorPrecio` se declara una vez en `src/lib/data/proveedores.ts` y lo importan la Task 2 (el helper), la Task 3 (el API) y la Task 5 (la solapa); la página lo declara estructuralmente idéntico (`{ proveedor: string; precio: number | null }[]`) siguiendo el patrón del repo, donde cada página declara la forma de la respuesta que consume. `TODAS_LAS_CATEGORIAS`/`TODOS_LOS_PROVEEDORES`/`SIN_PROVEEDOR` se definen en la Task 2 y se usan con esos mismos nombres en la Task 5. `sinMatch` y `filasInvalidas` se llaman igual en la Task 3 (JSON: `proveedoresSinMatch`, `proveedoresFilasInvalidas`), la Task 4 (props) y la Task 5 (parámetros).
- **Dependencias entre tareas:** 1 antes de 2 y 3. 2 antes de 5. 3 antes de 4. 4 antes de 5 (y la 4 deja el árbol con dos errores de tipo que la 5 cierra — está declarado en su Step 4). 6 al final.
- **Deuda consciente:** la Task 5 calcula `costoUnitarioMostrado` dos veces para las filas con sugerido — una en `conSugerido` para los totales y otra al pintar cada fila. Con 342 filas es irrelevante y evita acarrear una estructura intermedia; si alguna vez molesta, se unifica pasando `conSugerido` a la tabla.
