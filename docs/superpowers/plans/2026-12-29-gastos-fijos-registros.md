# Gastos Fijos en Ingreso de registros — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un módulo exclusivo para el administrador en `/registros/gastos-fijos`. Permite cargar los gastos fijos de un mes por destino, partiendo del mes anterior, y corregirlos y anularlos con auditoría. El histórico de la planilla «Gastos.Fijos» se importa una sola vez, y los informes pueden leer de Supabase sin cambiar su forma.

**Architecture:** Se copia el patrón de Merma. La tabla está en Supabase con RLS por claims `finanza_oca`, solo para `scope = 'admin'`. Las escrituras pasan por RPC `SECURITY DEFINER` que dejan un evento de auditoría. La API Next está en `/api/gestion-locales/gastos-fijos` y usa el relay con lista blanca. La página es cliente con `CatalogoSelect`. La lectura para informes usa un token de servicio de solo lectura, con un propósito propio que no abre ninguna otra tabla.

**Tech Stack:** Next 16 (App Router, route handlers `runtime = 'nodejs'`), TypeScript, Supabase/PostgREST, PL/pgSQL, PGlite para pruebas de base de datos, Vitest + Testing Library, `node:test` para scripts, `googleapis` para leer la planilla.

**Spec:** [docs/superpowers/specs/2026-12-29-gastos-fijos-registros-design.md](../specs/2026-12-29-gastos-fijos-registros-design.md)

## Global Constraints

- Se trabaja en el worktree `.claude/worktrees/merge-gestion-locales`, rama `merge/gestion-locales-master`. No se toca `master`.
- `git` necesita `export DEVELOPER_DIR=/Library/Developer/CommandLineTools`, por la licencia de Xcode.
- Todos los comandos de prueba corren dentro del entorno aislado: `node scripts/run-gestion-locales-isolated.mjs -- <comando>`.
- Solo admin. Página, API, RLS y RPC rechazan cualquier `scope` distinto de `admin`, aunque `NEXT_PUBLIC_GESTION_LOCALES_ABIERTO=1`.
- Destinos: `pv`, `pt`, `la-reina`, `bilbao`, `produccion`, `indirecto`. `indirecto` no se agrega a `RECORDS_BRANCHES`.
- Montos en CLP enteros, entre 1 y 9007199254740991. Año entre 2020 y 2100, mes entre 1 y 12. Categoría de 1 a 120 caracteres. Nota y motivo, hasta 500.
- Máximo 60 líneas por guardado. El cuerpo HTTP sigue limitado a 24 KB por `readRecordsFields`.
- Catálogo `categoria_gasto_fijo`, con límite de 120 caracteres y desactivación permitida. Es consultivo: la tabla guarda texto, sin llave foránea.
- `GASTO_FIJO_FUENTE` vale `sheets` (por defecto) o `supabase`. En producción queda en `sheets` hasta que Gestión de Locales se conecte a producción.
- Los textos de la interfaz van en español de Chile, con el estilo La Oca (`.claude/skills/la-oca-style/SKILL.md`).
- Los datos importados (sueldos, retiros) **no se commitean**. El SQL de importación se escribe fuera del repositorio.

## Desvíos del spec, decididos al planificar

1. **No hay un formulario aparte para el gasto suelto.** El borrador de «Cargar mes» parte con una línea vacía, y guardar una sola línea es el gasto suelto. Usa el mismo RPC, como dice la decisión 4 del spec, sin un segundo formulario.
2. **La unicidad del reintento es `(destino, request_id, linea)`, no `(destino, request_id)`.** Un mismo envío graba varias líneas.
3. **Las rutas del relay son `/gastos-fijos/guardar`, `/gastos-fijos/accion`, `/gastos-fijos/historial` y `/gastos-fijos/resumen`.** El relay solo acepta subrutas `[a-z]+`, así que `guardar-mes` no pasa.
4. **El total del filtro sale de un RPC de solo lectura (`gestion_locales_gastos_fijos_resumen`).** Sumar la página visible daría un total equivocado.

## File Structure

| Archivo | Responsabilidad |
| --- | --- |
| `src/lib/gestion-locales/gasto-fijo-contract.ts` | Constantes, tipos, destinos, columnas y helpers de período |
| `src/lib/gestion-locales/gasto-fijo-input.ts` | Validación pura de carga, corrección y filtros |
| `supabase/migrations/20261229120000_gestion_locales_gastos_fijos.sql` | Tablas, RLS, RPC, resumen y lectura de servicio |
| `supabase/migrations/20261229121000_gestion_locales_gastos_fijos_catalogo_historial.sql` | Catálogo nuevo, semilla de CONFG, vista de historial e importación |
| `src/lib/gestion-locales/gastos-fijos-database.test.ts` | RLS y RPC sobre PGlite |
| `src/lib/gestion-locales/access-token.ts` | Propósito `gasto-fijo-lectura` sin sesión |
| `src/lib/gestion-locales/records-staging.ts` | Recurso `/gastos-fijos` y límites del propósito de lectura |
| `scripts/run-gestion-locales-preview.mjs` | Lista blanca de rutas del relay |
| `src/lib/gestion-locales/gasto-fijo-store.ts` | Acceso a PostgREST del módulo y lectura de servicio |
| `src/app/api/gestion-locales/gastos-fijos/route.ts` | API del módulo |
| `src/middleware.ts` | Agregar `GASTO_FIJO_API_PATH` a `RECORD_APIS` |
| `src/lib/gestion-locales/catalogo-contract.ts`, `src/app/api/gestion-locales/catalogos/route.ts` | Catálogo nuevo, solo admin |
| `src/lib/gestion-locales/history-contract.ts`, `src/app/api/gestion-locales/historial/route.ts`, `src/app/registros/historial/HistoryWorkspace.tsx` | Módulo en el Historial, solo admin |
| `src/app/registros/gastos-fijos/*` | Página, carga del mes, historial y acciones |
| `src/app/registros/page.tsx` | Enlace al módulo para admin |
| `src/lib/gasto-fijo-agrupar.ts` | Agrupación pura que comparten las dos fuentes |
| `src/lib/gasto-fijo.ts` | Selección de fuente con `GASTO_FIJO_FUENTE` |
| `scripts/importar-gastos-fijos.mjs` | Lectura de la planilla, cuadre y SQL de importación |

---

### Task 1: Contrato y validación de entrada

**Files:**
- Create: `src/lib/gestion-locales/gasto-fijo-contract.ts`
- Create: `src/lib/gestion-locales/gasto-fijo-input.ts`
- Test: `src/lib/gestion-locales/gasto-fijo-input.test.ts`

**Interfaces:**
- Produces: `GASTO_FIJO_API_PATH`, `GASTO_FIJO_DESTINOS`, `GastoFijoDestino`, `GastoFijoRecord`, `GastoFijoLinea`, `GastoFijoAction`, `GASTO_FIJO_COLUMNS`, `destinoLabel(d)`, `periodoKey({anio, mes})`, `parsePeriodo(s)`, `mesAnterior(p)`, `validarCargaMes(body)`, `validarCorreccion(input)`, `validarFiltrosGastoFijo(params)`, `normalizarCategoria(s)`.

- [ ] **Step 1: Escribir la prueba que falla**

```ts
// src/lib/gestion-locales/gasto-fijo-input.test.ts
import { expect, test } from 'vitest';
import { mesAnterior, parsePeriodo, periodoKey } from './gasto-fijo-contract';
import { validarCargaMes, validarCorreccion, validarFiltrosGastoFijo } from './gasto-fijo-input';

const requestId = '56166200-942b-4fd5-9f73-3312a7950111';

test('período: parsea, formatea y retrocede un mes cruzando el año', () => {
  expect(parsePeriodo('2026-04')).toEqual({ anio: 2026, mes: 4 });
  expect(parsePeriodo('2026-13')).toBeNull();
  expect(parsePeriodo('2019-12')).toBeNull();
  expect(parsePeriodo('2026-4')).toBeNull();
  expect(periodoKey({ anio: 2026, mes: 4 })).toBe('2026-04');
  expect(mesAnterior({ anio: 2026, mes: 1 })).toEqual({ anio: 2025, mes: 12 });
});

test('acepta una carga válida y normaliza categoría y nota', () => {
  const result = validarCargaMes({
    destino: 'la-reina', periodo: '2026-04', requestId,
    lineas: [
      { categoria: '  leyes   sociales ', monto: 1281591, nota: '  ' },
      { categoria: 'ARRIENDO', monto: 1209000, nota: 'Abril' },
    ],
  });
  expect(result).toEqual({ ok: true, carga: {
    destino: 'la-reina', anio: 2026, mes: 4, requestId,
    lineas: [
      { categoria: 'leyes sociales', monto: 1281591, nota: null },
      { categoria: 'ARRIENDO', monto: 1209000, nota: 'Abril' },
    ],
  } });
});

test('acepta el destino indirecto y rechaza destinos desconocidos', () => {
  const base = { periodo: '2026-04', requestId, lineas: [{ categoria: 'PARCELA', monto: 1 }] };
  expect(validarCargaMes({ ...base, destino: 'indirecto' }).ok).toBe(true);
  expect(validarCargaMes({ ...base, destino: 'Gasto Indirecto' })).toMatchObject({ ok: false, errors: { destino: expect.any(String) } });
});

test('rechaza montos no enteros, ceros, categorías vacías o largas, y señala la línea', () => {
  const result = validarCargaMes({
    destino: 'pv', periodo: '2026-04', requestId,
    lineas: [
      { categoria: 'ENEL', monto: 0 },
      { categoria: ' ', monto: 10 },
      { categoria: 'x'.repeat(121), monto: 10 },
      { categoria: 'AGUA', monto: 10.5 },
    ],
  });
  expect(result).toEqual({ ok: false, errors: {
    lineas: { 0: { monto: expect.any(String) }, 1: { categoria: expect.any(String) },
      2: { categoria: expect.any(String) }, 3: { monto: expect.any(String) } },
  } });
});

test('exige entre 1 y 60 líneas y un requestId uuid', () => {
  const linea = { categoria: 'ENEL', monto: 10 };
  expect(validarCargaMes({ destino: 'pv', periodo: '2026-04', requestId, lineas: [] }))
    .toMatchObject({ ok: false, errors: { formulario: expect.any(String) } });
  expect(validarCargaMes({ destino: 'pv', periodo: '2026-04', requestId, lineas: Array(61).fill(linea) }))
    .toMatchObject({ ok: false, errors: { formulario: expect.any(String) } });
  expect(validarCargaMes({ destino: 'pv', periodo: '2026-04', requestId: 'x', lineas: [linea] }))
    .toMatchObject({ ok: false, errors: { formulario: expect.any(String) } });
});

test('valida la corrección con los mismos límites', () => {
  expect(validarCorreccion({ categoria: ' ENEL ', monto: 5, periodo: '2026-03', nota: null }))
    .toEqual({ ok: true, cambios: { categoria: 'ENEL', monto: 5, anio: 2026, mes: 3, nota: null } });
  expect(validarCorreccion({ categoria: 'ENEL', monto: -1, periodo: '2026-03' }).ok).toBe(false);
});

test('filtros: acepta vacíos, valida destino, rango y categoría', () => {
  expect(validarFiltrosGastoFijo(new URLSearchParams())).toEqual({ destino: null, desde: null, hasta: null, categoria: null, pagina: 1 });
  expect(validarFiltrosGastoFijo(new URLSearchParams('destino=bilbao&desde=2026-03&hasta=2026-04&categoria=ENEL&pagina=2')))
    .toEqual({ destino: 'bilbao', desde: { anio: 2026, mes: 3 }, hasta: { anio: 2026, mes: 4 }, categoria: 'ENEL', pagina: 2 });
  expect(validarFiltrosGastoFijo(new URLSearchParams('desde=2026-05&hasta=2026-04'))).toBeNull();
  expect(validarFiltrosGastoFijo(new URLSearchParams('destino=marte'))).toBeNull();
  expect(validarFiltrosGastoFijo(new URLSearchParams('pagina=0'))).toBeNull();
});
```

- [ ] **Step 2: Correr la prueba y ver que falla**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/gasto-fijo-input.test.ts`
Expected: FAIL, «Failed to resolve import "./gasto-fijo-contract"».

- [ ] **Step 3: Escribir el contrato**

```ts
// src/lib/gestion-locales/gasto-fijo-contract.ts
import { RECORDS_BRANCHES } from './invoice-contract';

export const GASTO_FIJO_API_PATH = '/api/gestion-locales/gastos-fijos';
export const GASTO_FIJO_DESTINOS = [...RECORDS_BRANCHES, { id: 'indirecto', label: 'Gasto indirecto' }] as const;
export type GastoFijoDestino = (typeof GASTO_FIJO_DESTINOS)[number]['id'];

export const GASTO_FIJO_CATEGORIA_MAX = 120;
export const GASTO_FIJO_NOTA_MAX = 500;
export const GASTO_FIJO_MOTIVO_MAX = 500;
export const GASTO_FIJO_MAX_LINEAS = 60;
export const GASTO_FIJO_PAGE_SIZE = 50;
export const GASTO_FIJO_ANIO_MIN = 2020;
export const GASTO_FIJO_ANIO_MAX = 2100;

export const GASTO_FIJO_ACTIONS = ['corregir', 'anular', 'restaurar'] as const;
export type GastoFijoAction = (typeof GASTO_FIJO_ACTIONS)[number];
export type GastoFijoEstado = 'registrado' | 'anulado';

export type GastoFijoPeriodo = { anio: number; mes: number };
export type GastoFijoLinea = { categoria: string; monto: number; nota: string | null };
export type GastoFijoCarga = GastoFijoPeriodo & { destino: GastoFijoDestino; requestId: string; lineas: GastoFijoLinea[] };
export type GastoFijoCambios = GastoFijoLinea & GastoFijoPeriodo;

export type GastoFijoRecord = GastoFijoCambios & {
  id: string;
  destino: GastoFijoDestino;
  estado: GastoFijoEstado;
  revision: number;
  origen: 'modulo' | 'importacion';
  creadoPor: string;
  creadoEn: string;
  actualizadoEn: string;
};

export type GastoFijoEvento = {
  id: string;
  tipo: 'created' | GastoFijoAction | 'importado';
  motivo: string | null;
  actor: string;
  creadoEn: string;
};

export type GastoFijoResumen = { cantidad: number; total: number };

export const GASTO_FIJO_COLUMNS = [
  'id', 'destino', 'categoria', 'monto', 'anio', 'mes', 'nota', 'estado', 'revision', 'origen',
  'creadoPor:created_by', 'creadoEn:created_at', 'actualizadoEn:updated_at',
].join(',');

export function esDestinoGastoFijo(value: unknown): value is GastoFijoDestino {
  return typeof value === 'string' && GASTO_FIJO_DESTINOS.some(({ id }) => id === value);
}

export function destinoLabel(destino: GastoFijoDestino) {
  return GASTO_FIJO_DESTINOS.find(({ id }) => id === destino)?.label ?? destino;
}

export function periodoKey({ anio, mes }: GastoFijoPeriodo) {
  return `${anio}-${String(mes).padStart(2, '0')}`;
}

export function parsePeriodo(value: unknown): GastoFijoPeriodo | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) return null;
  const anio = Number(value.slice(0, 4));
  const mes = Number(value.slice(5, 7));
  if (anio < GASTO_FIJO_ANIO_MIN || anio > GASTO_FIJO_ANIO_MAX || mes < 1 || mes > 12) return null;
  return { anio, mes };
}

export function mesAnterior({ anio, mes }: GastoFijoPeriodo): GastoFijoPeriodo {
  return mes === 1 ? { anio: anio - 1, mes: 12 } : { anio, mes: mes - 1 };
}

/** Primer día del mes, en el formato de la columna generada `periodo`. */
export function periodoFecha(periodo: GastoFijoPeriodo) {
  return periodoKey(periodo) + '-01';
}
```

- [ ] **Step 4: Escribir la validación**

```ts
// src/lib/gestion-locales/gasto-fijo-input.ts
import { recordsUuid } from './records-api';
import {
  esDestinoGastoFijo, GASTO_FIJO_CATEGORIA_MAX, GASTO_FIJO_MAX_LINEAS, GASTO_FIJO_NOTA_MAX, parsePeriodo,
  type GastoFijoCambios, type GastoFijoCarga, type GastoFijoDestino, type GastoFijoLinea, type GastoFijoPeriodo,
} from './gasto-fijo-contract';

type LineaErrors = Partial<Record<'categoria' | 'monto' | 'nota', string>>;
export type CargaErrors = {
  formulario?: string;
  destino?: string;
  periodo?: string;
  lineas?: Record<number, LineaErrors>;
};

/** Igual que el índice del catálogo: colapsa espacios y recorta. */
export function normalizarCategoria(value: string) {
  return value.replace(/\s+/gu, ' ').trim();
}

function validarLinea(input: unknown): { linea: GastoFijoLinea } | { errors: LineaErrors } {
  const fields = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const errors: LineaErrors = {};
  const categoria = typeof fields.categoria === 'string' ? normalizarCategoria(fields.categoria) : '';
  if (!categoria) errors.categoria = 'Elige o escribe una categoría.';
  else if ([...categoria].length > GASTO_FIJO_CATEGORIA_MAX || /\p{Cc}/u.test(categoria)) {
    errors.categoria = `Usa hasta ${GASTO_FIJO_CATEGORIA_MAX} caracteres.`;
  }
  const monto = fields.monto;
  if (typeof monto !== 'number' || !Number.isSafeInteger(monto) || monto < 1) {
    errors.monto = 'Ingresa el monto en pesos, sin decimales.';
  }
  let nota: string | null = null;
  if (fields.nota !== undefined && fields.nota !== null) {
    if (typeof fields.nota !== 'string') errors.nota = 'Ingresa la nota como texto.';
    else {
      nota = fields.nota.trim() || null;
      if (nota && [...nota].length > GASTO_FIJO_NOTA_MAX) errors.nota = `Usa hasta ${GASTO_FIJO_NOTA_MAX} caracteres.`;
    }
  }
  return Object.keys(errors).length ? { errors } : { linea: { categoria, monto: monto as number, nota } };
}

export function validarCargaMes(input: unknown):
  { ok: true; carga: GastoFijoCarga } | { ok: false; errors: CargaErrors } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { formulario: 'Ingresa los gastos del mes.' } };
  }
  const fields = input as Record<string, unknown>;
  const errors: CargaErrors = {};
  if (!esDestinoGastoFijo(fields.destino)) errors.destino = 'Elige un local o Gasto indirecto.';
  const periodo = parsePeriodo(fields.periodo);
  if (!periodo) errors.periodo = 'Elige un mes válido.';
  if (typeof fields.requestId !== 'string' || !recordsUuid.test(fields.requestId)) {
    errors.formulario = 'El envío no tiene un identificador válido. Vuelve a intentarlo.';
  }
  const lineasRaw = fields.lineas;
  if (!Array.isArray(lineasRaw) || lineasRaw.length < 1 || lineasRaw.length > GASTO_FIJO_MAX_LINEAS) {
    errors.formulario ??= `Ingresa entre 1 y ${GASTO_FIJO_MAX_LINEAS} gastos.`;
    return { ok: false, errors };
  }
  const lineas: GastoFijoLinea[] = [];
  const lineErrors: Record<number, LineaErrors> = {};
  lineasRaw.forEach((raw, index) => {
    const result = validarLinea(raw);
    if ('errors' in result) lineErrors[index] = result.errors;
    else lineas.push(result.linea);
  });
  if (Object.keys(lineErrors).length) errors.lineas = lineErrors;
  if (Object.keys(errors).length || !periodo) return { ok: false, errors };
  return { ok: true, carga: {
    destino: fields.destino as GastoFijoDestino, ...periodo, requestId: fields.requestId as string, lineas,
  } };
}

export function validarCorreccion(input: unknown):
  { ok: true; cambios: GastoFijoCambios } | { ok: false; errors: LineaErrors & { periodo?: string } } {
  const linea = validarLinea(input);
  const periodo = input && typeof input === 'object' ? parsePeriodo((input as Record<string, unknown>).periodo) : null;
  const errors = { ...('errors' in linea ? linea.errors : {}), ...(periodo ? {} : { periodo: 'Elige un mes válido.' }) };
  if (Object.keys(errors).length || 'errors' in linea || !periodo) return { ok: false, errors };
  return { ok: true, cambios: { ...linea.linea, ...periodo } };
}

export type GastoFijoFiltros = {
  destino: GastoFijoDestino | null;
  desde: GastoFijoPeriodo | null;
  hasta: GastoFijoPeriodo | null;
  categoria: string | null;
  pagina: number;
};

export function validarFiltrosGastoFijo(params: URLSearchParams): GastoFijoFiltros | null {
  const destinoRaw = params.get('destino');
  const desdeRaw = params.get('desde');
  const hastaRaw = params.get('hasta');
  const categoriaRaw = params.get('categoria');
  const pagina = params.get('pagina') ?? '1';
  const destino = destinoRaw === null ? null : (esDestinoGastoFijo(destinoRaw) ? destinoRaw : undefined);
  const desde = desdeRaw === null ? null : parsePeriodo(desdeRaw) ?? undefined;
  const hasta = hastaRaw === null ? null : parsePeriodo(hastaRaw) ?? undefined;
  const categoria = categoriaRaw === null ? null : normalizarCategoria(categoriaRaw);
  if (destino === undefined || desde === undefined || hasta === undefined || !/^[1-9][0-9]{0,6}$/.test(pagina)
    || (categoria !== null && (!categoria || [...categoria].length > GASTO_FIJO_CATEGORIA_MAX || /\p{Cc}/u.test(categoria)))
    || (desde && hasta && desde.anio * 12 + desde.mes > hasta.anio * 12 + hasta.mes)) return null;
  return { destino, desde, hasta, categoria, pagina: Number(pagina) };
}
```

- [ ] **Step 5: Correr la prueba y ver que pasa**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/gasto-fijo-input.test.ts`
Expected: PASS (7 pruebas).

- [ ] **Step 6: Commit**

```bash
git add src/lib/gestion-locales/gasto-fijo-contract.ts src/lib/gestion-locales/gasto-fijo-input.ts src/lib/gestion-locales/gasto-fijo-input.test.ts
git commit -m "feat: contrato y validación de gastos fijos"
```

---

### Task 2: Migración de tablas, RLS y RPC

**Files:**
- Create: `supabase/migrations/20261229120000_gestion_locales_gastos_fijos.sql`
- Test: `src/lib/gestion-locales/gastos-fijos-database.test.ts`

**Interfaces:**
- Consumes: `gestion_locales_private.factura_claims()` y `gestion_locales_private.factura_reason(text)` (migraciones del 26 de noviembre).
- Produces (SQL):
  - `public.gestion_locales_gastos_fijos`, con la columna generada `periodo date`.
  - `public.gestion_locales_gasto_fijo_events`.
  - `public.gestion_locales_gastos_fijos_guardar(p_request_id uuid, p_destino text, p_anio integer, p_mes integer, p_lineas jsonb) RETURNS integer`.
  - `public.gestion_locales_gasto_fijo_accion(p_id uuid, p_revision integer, p_accion text, p_motivo text, p_cambios jsonb) RETURNS void`.
  - `public.gestion_locales_gastos_fijos_resumen(p_destino text, p_desde date, p_hasta date, p_categoria text) RETURNS TABLE(cantidad bigint, total numeric)`.
  - `gestion_locales_private.gasto_fijo_admin() RETURNS text`.
  - `gestion_locales_private.gasto_fijo_categoria_registrar(text, text, timestamptz)`: la crea en esta tarea como no-op y la completa la Task 3.
- Códigos de error: `42501` sin permiso, `22023` entrada inválida, `23505` reintento con otro contenido, `P0002` no encontrado, `stale` y `invalid_state` (mapeados por `records-staging.ts`).

- [ ] **Step 1: Escribir la prueba de base de datos que falla**

```ts
// src/lib/gestion-locales/gastos-fijos-database.test.ts
// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const reina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const lector = { role: 'authenticated', finanza_oca: { purpose: 'gestion-locales-gasto-fijo-lectura', scope: 'servicio', actor: 'informes' } };
const guardar = 'SELECT public.gestion_locales_gastos_fijos_guardar($1, $2, $3, $4, $5::jsonb) AS n';
const accion = 'SELECT public.gestion_locales_gasto_fijo_accion($1, $2, $3, $4, $5::jsonb)';
let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create('memory://');
  await db.exec(`
    CREATE ROLE anon NOLOGIN NOBYPASSRLS;
    CREATE ROLE authenticated NOLOGIN NOBYPASSRLS;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE migration_owner NOLOGIN NOBYPASSRLS;
    GRANT CREATE ON DATABASE postgres TO migration_owner;
    GRANT USAGE, CREATE ON SCHEMA public TO migration_owner;
    SET ROLE migration_owner;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  `);
  // Todas las migraciones en orden: la de gastos fijos depende de factura_claims
  // y del catálogo, y así también se prueba que encaja con el esquema real.
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    if (file.endsWith('.sql')) await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 30000);

afterAll(async () => { await db?.close(); });

function as<T>(claims: object | null, query: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE authenticated');
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

const lineas = JSON.stringify([
  { categoria: ' ARRIENDO ', monto: 1209000, nota: null },
  { categoria: 'SUELDOS', monto: 3282000, nota: 'Abril' },
]);

test('admin guarda un mes completo y queda un evento por línea', async () => {
  const id = randomUUID();
  const { rows } = await as(admin, (tx) => tx.query<{ n: number }>(guardar, [id, 'la-reina', 2026, 4, lineas]));
  expect(rows[0].n).toBe(2);
  const saved = await as(admin, (tx) => tx.query(
    `SELECT categoria, monto, periodo::text, estado, revision, origen, created_by
     FROM public.gestion_locales_gastos_fijos WHERE request_id = $1 ORDER BY linea`, [id]));
  expect(saved.rows).toEqual([
    { categoria: 'ARRIENDO', monto: 1209000, periodo: '2026-04-01', estado: 'registrado', revision: 1, origen: 'modulo', created_by: 'admin-prueba' },
    { categoria: 'SUELDOS', monto: 3282000, periodo: '2026-04-01', estado: 'registrado', revision: 1, origen: 'modulo', created_by: 'admin-prueba' },
  ]);
  const events = await as(admin, (tx) => tx.query(
    `SELECT e.event_type FROM public.gestion_locales_gasto_fijo_events e
     JOIN public.gestion_locales_gastos_fijos g ON g.id = e.gasto_fijo_id WHERE g.request_id = $1`, [id]));
  expect(events.rows).toEqual([{ event_type: 'created' }, { event_type: 'created' }]);
});

test('un reintento idéntico no duplica; uno distinto con el mismo requestId falla', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'pv', 2026, 4, lineas]));
  const again = await as(admin, (tx) => tx.query<{ n: number }>(guardar, [id, 'pv', 2026, 4, lineas]));
  expect(again.rows[0].n).toBe(2);
  const count = await as(admin, (tx) => tx.query<{ c: number }>(
    'SELECT count(*)::int AS c FROM public.gestion_locales_gastos_fijos WHERE request_id = $1', [id]));
  expect(count.rows[0].c).toBe(2);
  await expect(as(admin, (tx) => tx.query(guardar, [id, 'pv', 2026, 5, lineas])))
    .rejects.toMatchObject({ code: '23505' });
});

test('guardar es todo o nada: una línea inválida no deja ninguna', async () => {
  const id = randomUUID();
  const malas = JSON.stringify([{ categoria: 'ENEL', monto: 10 }, { categoria: 'AGUA', monto: 0 }]);
  await expect(as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 4, malas]))).rejects.toMatchObject({ code: '22023' });
  const count = await as(admin, (tx) => tx.query<{ c: number }>(
    'SELECT count(*)::int AS c FROM public.gestion_locales_gastos_fijos WHERE request_id = $1', [id]));
  expect(count.rows[0].c).toBe(0);
});

test('un perfil local no lee, no guarda ni actúa, aunque el destino sea su sucursal', async () => {
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'la-reina', 2026, 3, lineas]));
  expect((await as(reina, (tx) => tx.query('SELECT id FROM public.gestion_locales_gastos_fijos'))).rows).toEqual([]);
  expect((await as(reina, (tx) => tx.query('SELECT id FROM public.gestion_locales_gasto_fijo_events'))).rows).toEqual([]);
  await expect(as(reina, (tx) => tx.query(guardar, [randomUUID(), 'la-reina', 2026, 3, lineas])))
    .rejects.toMatchObject({ code: '42501' });
  expect((await as(null, (tx) => tx.query('SELECT id FROM public.gestion_locales_gastos_fijos'))).rows).toEqual([]);
});

test('el lector de servicio solo lee gastos registrados y no ve eventos ni puede escribir', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'indirecto', 2026, 2, lineas]));
  const read = await as(lector, (tx) => tx.query(
    "SELECT destino FROM public.gestion_locales_gastos_fijos WHERE request_id = $1", [id]));
  expect(read.rows).toHaveLength(2);
  expect((await as(lector, (tx) => tx.query('SELECT id FROM public.gestion_locales_gasto_fijo_events'))).rows).toEqual([]);
  await expect(as(lector, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2026, 2, lineas])))
    .rejects.toMatchObject({ code: '42501' });
  // El propósito de lectura no abre otras tablas del módulo.
  expect((await as(lector, (tx) => tx.query('SELECT id FROM public.gestion_locales_facturas'))).rows).toEqual([]);
});

test('corregir, anular y restaurar suben la revisión y auditan con motivo', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'pt', 2026, 4, JSON.stringify([{ categoria: 'ENEL', monto: 100 }])]));
  const { rows: [row] } = await as(admin, (tx) => tx.query<{ id: string }>(
    'SELECT id FROM public.gestion_locales_gastos_fijos WHERE request_id = $1', [id]));
  await as(admin, (tx) => tx.query(accion, [row.id, 1, 'corregir', 'Monto real',
    JSON.stringify({ categoria: 'ENEL', monto: 150, anio: 2026, mes: 3, nota: null })]));
  await expect(as(admin, (tx) => tx.query(accion, [row.id, 1, 'anular', 'Repetido', null])))
    .rejects.toThrow(/stale/);
  await as(admin, (tx) => tx.query(accion, [row.id, 2, 'anular', 'Repetido', null]));
  await expect(as(admin, (tx) => tx.query(accion, [row.id, 3, 'anular', 'Otra vez', null])))
    .rejects.toThrow(/invalid_state/);
  await as(admin, (tx) => tx.query(accion, [row.id, 3, 'restaurar', 'Era válido', null]));
  const final = await as(admin, (tx) => tx.query(
    'SELECT monto, mes, estado, revision FROM public.gestion_locales_gastos_fijos WHERE id = $1', [row.id]));
  expect(final.rows).toEqual([{ monto: 150, mes: 3, estado: 'registrado', revision: 4 }]);
  const events = await as(admin, (tx) => tx.query(
    'SELECT event_type, reason FROM public.gestion_locales_gasto_fijo_events WHERE gasto_fijo_id = $1 ORDER BY created_at', [row.id]));
  expect(events.rows.map((e: { event_type: string }) => e.event_type)).toEqual(['created', 'corregir', 'anular', 'restaurar']);
  await expect(as(admin, (tx) => tx.query(accion, [row.id, 4, 'anular', '  ', null]))).rejects.toMatchObject({ code: '22023' });
});

test('el resumen suma solo lo registrado dentro del filtro', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'produccion', 2025, 12, JSON.stringify([
    { categoria: 'HORNO', monto: 1000 }, { categoria: 'ENEL', monto: 500 },
  ])]));
  const { rows } = await as(admin, (tx) => tx.query<{ cantidad: number; total: string }>(
    "SELECT cantidad::int, total::text FROM public.gestion_locales_gastos_fijos_resumen('produccion', '2025-12-01', '2025-12-01', NULL)"));
  expect(rows).toEqual([{ cantidad: 2, total: '1500' }]);
  const soloEnel = await as(admin, (tx) => tx.query<{ total: string }>(
    "SELECT total::text FROM public.gestion_locales_gastos_fijos_resumen('produccion', NULL, NULL, 'enel')"));
  expect(soloEnel.rows[0].total).toBe('500');
});
```

- [ ] **Step 2: Correr la prueba y ver que falla**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/gastos-fijos-database.test.ts`
Expected: FAIL, con `function public.gestion_locales_gastos_fijos_guardar(...) does not exist`.

- [ ] **Step 3: Escribir la migración**

```sql
-- supabase/migrations/20261229120000_gestion_locales_gastos_fijos.sql
-- Gastos fijos: solo administración. Las escrituras pasan por RPC que auditan.

CREATE TABLE public.gestion_locales_gastos_fijos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  linea integer NOT NULL CHECK (linea BETWEEN 1 AND 60),
  destino text NOT NULL CHECK (destino IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion', 'indirecto')),
  categoria text NOT NULL CHECK (categoria ~ '[^[:space:]]' AND char_length(categoria) <= 120),
  monto bigint NOT NULL CHECK (monto BETWEEN 1 AND 9007199254740991),
  anio integer NOT NULL CHECK (anio BETWEEN 2020 AND 2100),
  mes integer NOT NULL CHECK (mes BETWEEN 1 AND 12),
  periodo date GENERATED ALWAYS AS (make_date(anio, mes, 1)) STORED,
  nota text CHECK (nota IS NULL OR (nota ~ '[^[:space:]]' AND char_length(nota) <= 500)),
  estado text NOT NULL DEFAULT 'registrado' CHECK (estado IN ('registrado', 'anulado')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  origen text NOT NULL DEFAULT 'modulo' CHECK (origen IN ('modulo', 'importacion')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (destino, request_id, linea)
);

CREATE INDEX gestion_locales_gastos_fijos_periodo_idx
  ON public.gestion_locales_gastos_fijos (periodo DESC, destino, id);

CREATE TABLE public.gestion_locales_gasto_fijo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gasto_fijo_id uuid NOT NULL REFERENCES public.gestion_locales_gastos_fijos (id),
  destino text NOT NULL,
  event_type text NOT NULL,
  actor text NOT NULL,
  reason text,
  previous_snapshot jsonb,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (
    (event_type IN ('created', 'importado') AND reason IS NULL AND previous_snapshot IS NULL)
    OR (
      event_type IN ('corregir', 'anular', 'restaurar')
      AND reason IS NOT NULL AND reason ~ '[^[:space:]]' AND char_length(reason) <= 500
      AND previous_snapshot IS NOT NULL
    )
  )
);

CREATE INDEX gestion_locales_gasto_fijo_events_registro_idx
  ON public.gestion_locales_gasto_fijo_events (gasto_fijo_id, created_at DESC);
CREATE INDEX gestion_locales_gasto_fijo_events_history_idx
  ON public.gestion_locales_gasto_fijo_events (created_at DESC, id DESC);

-- Actor solo si el token es de un administrador del módulo.
CREATE FUNCTION gestion_locales_private.gasto_fijo_admin()
RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT claims ->> 'actor'
  FROM (SELECT gestion_locales_private.factura_claims() AS claims) AS request
  WHERE claims ->> 'scope' = 'admin'
$$;

-- Lectura: admin, o el token de servicio de informes. Ese propósito no pasa
-- factura_claims(), así que no abre ninguna otra tabla del módulo.
CREATE FUNCTION gestion_locales_private.gasto_fijo_lector()
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT gestion_locales_private.gasto_fijo_admin() IS NOT NULL
    OR COALESCE((
      SELECT claims ->> 'role' = 'authenticated'
        AND claims #>> '{finanza_oca,purpose}' = 'gestion-locales-gasto-fijo-lectura'
      FROM (SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb AS claims) AS request
    ), false)
$$;

-- Sin FORCE: los RPC SECURITY DEFINER escriben como dueños de la tabla, y no hay
-- política de INSERT/UPDATE para nadie más (igual que Merma).
ALTER TABLE public.gestion_locales_gastos_fijos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_gasto_fijo_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY gestion_locales_gastos_fijos_read ON public.gestion_locales_gastos_fijos
  FOR SELECT TO authenticated USING (gestion_locales_private.gasto_fijo_lector());
CREATE POLICY gestion_locales_gasto_fijo_events_read ON public.gestion_locales_gasto_fijo_events
  FOR SELECT TO authenticated USING (gestion_locales_private.gasto_fijo_admin() IS NOT NULL);

CREATE FUNCTION gestion_locales_private.gasto_fijo_validar(
  p_categoria text, p_monto bigint, p_anio integer, p_mes integer, p_nota text
)
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF p_categoria IS NULL OR p_categoria !~ '[^[:space:]]' OR char_length(p_categoria) > 120 OR p_categoria ~ '[[:cntrl:]]'
    OR p_monto IS NULL OR p_monto NOT BETWEEN 1 AND 9007199254740991
    OR p_anio IS NULL OR p_anio NOT BETWEEN 2020 AND 2100
    OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12
    OR (p_nota IS NOT NULL AND char_length(p_nota) > 500) THEN
    RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- La completa la migración del catálogo. Existe acá para que el RPC compile.
CREATE FUNCTION gestion_locales_private.gasto_fijo_categoria_registrar(p_valor text, p_actor text, p_cuando timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$ BEGIN END; $$;

CREATE FUNCTION public.gestion_locales_gastos_fijos_guardar(
  p_request_id uuid, p_destino text, p_anio integer, p_mes integer, p_lineas jsonb
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.gasto_fijo_admin();
  total integer;
  existentes integer;
  item jsonb;
  posicion bigint;
  categoria text;
  nota text;
  monto bigint;
  creado timestamptz;
  gasto public.gestion_locales_gastos_fijos%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_destino IS NULL
    OR p_destino NOT IN ('pv', 'pt', 'la-reina', 'bilbao', 'produccion', 'indirecto')
    OR p_anio IS NULL OR p_anio NOT BETWEEN 2020 AND 2100 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12
    OR jsonb_typeof(p_lineas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
  END IF;
  total := jsonb_array_length(p_lineas);
  IF total NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gasto_fijo:' || p_destino || p_request_id::text, 0));
  SELECT count(*) INTO existentes FROM public.gestion_locales_gastos_fijos
  WHERE destino = p_destino AND request_id = p_request_id;
  IF existentes > 0 THEN
    -- Un reintento del mismo envío devuelve lo ya guardado; otro contenido con
    -- el mismo identificador es un error del cliente.
    IF existentes <> total OR EXISTS (
      SELECT 1 FROM public.gestion_locales_gastos_fijos
      WHERE destino = p_destino AND request_id = p_request_id AND (anio <> p_anio OR mes <> p_mes OR created_by <> actor)
    ) THEN
      RAISE EXCEPTION 'duplicate_request' USING ERRCODE = '23505';
    END IF;
    RETURN existentes;
  END IF;

  creado := clock_timestamp();
  FOR item, posicion IN SELECT value, ordinality FROM jsonb_array_elements(p_lineas) WITH ORDINALITY LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR jsonb_typeof(item -> 'categoria') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item -> 'monto') IS DISTINCT FROM 'number'
      OR item ->> 'monto' !~ '^[0-9]{1,16}$'
      OR (item ? 'nota' AND jsonb_typeof(item -> 'nota') NOT IN ('string', 'null')) THEN
      RAISE EXCEPTION 'invalid_gasto_fijo' USING ERRCODE = '22023';
    END IF;
    categoria := btrim(regexp_replace(item ->> 'categoria', '[[:space:]]+', ' ', 'g'));
    nota := NULLIF(btrim(COALESCE(item ->> 'nota', '')), '');
    monto := (item ->> 'monto')::bigint;
    PERFORM gestion_locales_private.gasto_fijo_validar(categoria, monto, p_anio, p_mes, nota);

    INSERT INTO public.gestion_locales_gastos_fijos
      (request_id, linea, destino, categoria, monto, anio, mes, nota, created_by, created_at, updated_at)
    VALUES (p_request_id, posicion, p_destino, categoria, monto, p_anio, p_mes, nota, actor, creado, creado)
    RETURNING * INTO STRICT gasto;
    INSERT INTO public.gestion_locales_gasto_fijo_events (gasto_fijo_id, destino, event_type, actor, snapshot, created_at)
    VALUES (gasto.id, gasto.destino, 'created', actor, to_jsonb(gasto), creado);
    PERFORM gestion_locales_private.gasto_fijo_categoria_registrar(categoria, actor, creado);
  END LOOP;
  RETURN total;
END;
$$;

CREATE FUNCTION public.gestion_locales_gasto_fijo_accion(
  p_id uuid, p_revision integer, p_accion text, p_motivo text, p_cambios jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor text := gestion_locales_private.gasto_fijo_admin();
  reason text;
  original public.gestion_locales_gastos_fijos%ROWTYPE;
  updated public.gestion_locales_gastos_fijos%ROWTYPE;
  -- Prefijo v_: sin él, «SET categoria = categoria» es ambiguo para PL/pgSQL.
  v_categoria text;
  v_monto bigint;
  v_anio integer;
  v_mes integer;
  v_nota text;
  cambio timestamptz;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 2147483646
    OR p_accion IS NULL OR p_accion NOT IN ('corregir', 'anular', 'restaurar') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  reason := gestion_locales_private.factura_reason(p_motivo);

  SELECT * INTO original FROM public.gestion_locales_gastos_fijos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF original.revision <> p_revision THEN
    RAISE EXCEPTION 'stale';
  END IF;
  IF (p_accion IN ('corregir', 'anular') AND original.estado <> 'registrado')
    OR (p_accion = 'restaurar' AND original.estado <> 'anulado') THEN
    RAISE EXCEPTION 'invalid_state';
  END IF;

  v_categoria := original.categoria;
  v_monto := original.monto;
  v_anio := original.anio;
  v_mes := original.mes;
  v_nota := original.nota;
  IF p_accion = 'corregir' THEN
    IF jsonb_typeof(p_cambios) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_cambios -> 'categoria') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_cambios -> 'monto') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_cambios -> 'anio') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_cambios -> 'mes') IS DISTINCT FROM 'number'
      OR p_cambios ->> 'monto' !~ '^[0-9]{1,16}$'
      OR p_cambios ->> 'anio' !~ '^[0-9]{4}$' OR p_cambios ->> 'mes' !~ '^[0-9]{1,2}$'
      OR (p_cambios ? 'nota' AND jsonb_typeof(p_cambios -> 'nota') NOT IN ('string', 'null')) THEN
      RAISE EXCEPTION 'invalid_correction' USING ERRCODE = '22023';
    END IF;
    v_categoria := btrim(regexp_replace(p_cambios ->> 'categoria', '[[:space:]]+', ' ', 'g'));
    v_monto := (p_cambios ->> 'monto')::bigint;
    v_anio := (p_cambios ->> 'anio')::integer;
    v_mes := (p_cambios ->> 'mes')::integer;
    v_nota := NULLIF(btrim(COALESCE(p_cambios ->> 'nota', '')), '');
    PERFORM gestion_locales_private.gasto_fijo_validar(v_categoria, v_monto, v_anio, v_mes, v_nota);
  END IF;

  cambio := clock_timestamp();
  UPDATE public.gestion_locales_gastos_fijos
  SET categoria = v_categoria, monto = v_monto, anio = v_anio, mes = v_mes, nota = v_nota,
    estado = CASE p_accion WHEN 'anular' THEN 'anulado' WHEN 'restaurar' THEN 'registrado' ELSE original.estado END,
    revision = p_revision + 1, updated_at = cambio
  WHERE id = original.id
  RETURNING * INTO STRICT updated;

  INSERT INTO public.gestion_locales_gasto_fijo_events
    (gasto_fijo_id, destino, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  VALUES (original.id, original.destino, p_accion, actor, reason, to_jsonb(original), to_jsonb(updated), cambio);
  IF p_accion = 'corregir' THEN
    PERFORM gestion_locales_private.gasto_fijo_categoria_registrar(v_categoria, actor, cambio);
  END IF;
END;
$$;

-- Corre con los permisos del que consulta: la RLS de la tabla aplica igual.
CREATE FUNCTION public.gestion_locales_gastos_fijos_resumen(
  p_destino text, p_desde date, p_hasta date, p_categoria text
)
RETURNS TABLE (cantidad bigint, total numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  SELECT count(*), COALESCE(sum(monto), 0)
  FROM public.gestion_locales_gastos_fijos
  WHERE estado = 'registrado'
    AND (p_destino IS NULL OR destino = p_destino)
    AND (p_desde IS NULL OR periodo >= p_desde)
    AND (p_hasta IS NULL OR periodo <= p_hasta)
    AND (p_categoria IS NULL OR lower(categoria) = lower(btrim(regexp_replace(p_categoria, '[[:space:]]+', ' ', 'g'))))
$$;

REVOKE ALL ON TABLE public.gestion_locales_gastos_fijos, public.gestion_locales_gasto_fijo_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, destino, categoria, monto, anio, mes, periodo, nota, estado, revision, origen, created_by, created_at, updated_at)
  ON public.gestion_locales_gastos_fijos TO authenticated;
GRANT SELECT (id, gasto_fijo_id, destino, event_type, actor, reason, previous_snapshot, snapshot, created_at)
  ON public.gestion_locales_gasto_fijo_events TO authenticated;

REVOKE ALL ON FUNCTION gestion_locales_private.gasto_fijo_admin(), gestion_locales_private.gasto_fijo_lector(),
  gestion_locales_private.gasto_fijo_validar(text, bigint, integer, integer, text),
  gestion_locales_private.gasto_fijo_categoria_registrar(text, text, timestamptz),
  public.gestion_locales_gastos_fijos_guardar(uuid, text, integer, integer, jsonb),
  public.gestion_locales_gasto_fijo_accion(uuid, integer, text, text, jsonb),
  public.gestion_locales_gastos_fijos_resumen(text, date, date, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gestion_locales_private.gasto_fijo_admin(), gestion_locales_private.gasto_fijo_lector()
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestion_locales_gastos_fijos_guardar(uuid, text, integer, integer, jsonb),
  public.gestion_locales_gasto_fijo_accion(uuid, integer, text, text, jsonb),
  public.gestion_locales_gastos_fijos_resumen(text, date, date, text)
  TO authenticated;
```

> **Ojo con PL/pgSQL:** en `_guardar` las variables `categoria`, `nota` y `monto` solo aparecen en `VALUES` y en llamadas, donde no chocan con columnas. Si PGlite marca `column reference "…" is ambiguous` en algún punto, renombra esa variable con el prefijo `v_`, como en `_accion`. No cambies los nombres de las columnas.

- [ ] **Step 4: Correr la prueba y ver que pasa**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/gastos-fijos-database.test.ts src/lib/gestion-locales/catalogos-database.test.ts`
Expected: PASS. `catalogos-database.test.ts` corre todas las migraciones en orden y confirma que la nueva no rompe el esquema.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261229120000_gestion_locales_gastos_fijos.sql src/lib/gestion-locales/gastos-fijos-database.test.ts
git commit -m "feat: tablas, RLS y RPC de gastos fijos solo para admin"
```

---

### Task 3: Catálogo de categorías, semilla de CONFG, Historial e importación

**Files:**
- Create: `supabase/migrations/20261229121000_gestion_locales_gastos_fijos_catalogo_historial.sql`
- Modify: `src/lib/gestion-locales/gastos-fijos-database.test.ts` (agregar pruebas)

**Interfaces:**
- Consumes: la tabla `gestion_locales_catalogos` con `eliminado_en` y `pertenece_a`; las funciones `gestion_locales_catalogo_guardar` (versión de `20261214164000`) y `gestion_locales_catalogo_disponibilidad` (versión de `20261214161000`); la vista `gestion_locales_historial` (versión de `20261127190547`).
- Produces:
  - Catálogo `categoria_gasto_fijo` aceptado por la tabla, `guardar` y `disponibilidad`.
  - El cuerpo real de `gasto_fijo_categoria_registrar`.
  - Filas `modulo = 'gastos-fijos'` en `gestion_locales_historial`.
  - `gestion_locales_private.gastos_fijos_importar(p_filas jsonb, p_actor text) RETURNS integer`, que no se otorga a `authenticated`.

- [ ] **Step 1: Agregar las pruebas que fallan** al final de `gastos-fijos-database.test.ts`

```ts
const catalogo = `SELECT valor, estado FROM public.gestion_locales_catalogos
  WHERE catalogo = 'categoria_gasto_fijo' AND lower(valor) = lower($1)`;

test('la semilla de CONFG deja las categorías aprobadas', async () => {
  const { rows } = await as(admin, (tx) => tx.query(catalogo, ['LEYES SOCIALES']));
  expect(rows).toEqual([{ valor: 'LEYES SOCIALES', estado: 'aprobado' }]);
});

test('guardar un gasto con una categoría nueva la crea aprobada, y aprueba una pendiente', async () => {
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2026, 6, JSON.stringify([{ categoria: 'Mantención vitrina', monto: 9 }])]));
  expect((await as(admin, (tx) => tx.query(catalogo, ['mantención vitrina']))).rows)
    .toEqual([{ valor: 'Mantención vitrina', estado: 'aprobado' }]);
  await as(admin, (tx) => tx.query("SELECT public.gestion_locales_catalogo_crear('categoria_gasto_fijo', 'Gas licuado')"));
  expect((await as(admin, (tx) => tx.query(catalogo, ['Gas licuado']))).rows[0]).toMatchObject({ estado: 'pendiente' });
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2026, 6, JSON.stringify([{ categoria: 'gas  licuado', monto: 9 }])]));
  expect((await as(admin, (tx) => tx.query(catalogo, ['Gas licuado']))).rows[0]).toMatchObject({ estado: 'aprobado' });
});

test('el catálogo nuevo admite edición y desactivación desde Catálogos', async () => {
  const { rows: [nuevo] } = await as(admin, (tx) => tx.query<{ id: string }>(
    "SELECT public.gestion_locales_catalogo_guardar('categoria_gasto_fijo', 'Seguro incendio', 'Alta', NULL, NULL, NULL, false) AS id"));
  await as(admin, (tx) => tx.query('SELECT public.gestion_locales_catalogo_disponibilidad($1, 1, false)', [nuevo.id]));
  expect((await as(admin, (tx) => tx.query(catalogo, ['Seguro incendio']))).rows[0]).toMatchObject({ estado: 'inactivo' });
  await expect(as(admin, (tx) => tx.query(
    "SELECT public.gestion_locales_catalogo_guardar('categoria_gasto_fijo', $1, 'Alta', NULL, NULL, NULL, false)", ['x'.repeat(121)])))
    .rejects.toMatchObject({ code: '22023' });
});

test('los eventos aparecen en el historial solo para admin', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 7, JSON.stringify([{ categoria: 'ENEL', monto: 77 }])]));
  const sql = "SELECT modulo, branch, referencia FROM public.gestion_locales_historial WHERE modulo = 'gastos-fijos' AND referencia = 'ENEL · 2026-07'";
  expect((await as(admin, (tx) => tx.query(sql))).rows).toEqual([{ modulo: 'gastos-fijos', branch: 'bilbao', referencia: 'ENEL · 2026-07' }]);
  expect((await as(recordsClaims({ username: 'b', role: 'local', branch: 'bilbao' }), (tx) => tx.query(sql))).rows).toEqual([]);
});

test('la importación inserta con origen importacion, es idempotente y no la puede llamar authenticated', async () => {
  const filas = JSON.stringify([
    { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100, anio: 2026, mes: 3, clave: 'LAREINA:2' },
    { destino: 'indirecto', categoria: 'PARCELA', monto: 1137460, anio: 2026, mes: 4, clave: 'GASTOINDIRECTO:2' },
  ]);
  await db.exec('SET ROLE migration_owner');
  try {
    expect((await db.query<{ n: number }>("SELECT gestion_locales_private.gastos_fijos_importar($1::jsonb, 'importacion-planilla') AS n", [filas])).rows[0].n).toBe(2);
    expect((await db.query<{ n: number }>("SELECT gestion_locales_private.gastos_fijos_importar($1::jsonb, 'importacion-planilla') AS n", [filas])).rows[0].n).toBe(0);
  } finally {
    await db.exec('RESET ROLE');
  }
  const { rows } = await as(admin, (tx) => tx.query(
    "SELECT destino, origen FROM public.gestion_locales_gastos_fijos WHERE origen = 'importacion' ORDER BY destino"));
  expect(rows).toEqual([{ destino: 'indirecto', origen: 'importacion' }, { destino: 'la-reina', origen: 'importacion' }]);
  await expect(as(admin, (tx) => tx.query("SELECT gestion_locales_private.gastos_fijos_importar('[]'::jsonb, 'x')")))
    .rejects.toThrow(/permission denied/);
});
```

- [ ] **Step 2: Correr las pruebas y ver que fallan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/gastos-fijos-database.test.ts`
Expected: FAIL en las 5 pruebas nuevas: el catálogo rechaza `categoria_gasto_fijo` por su `CHECK` y no existe `gastos_fijos_importar`.

- [ ] **Step 3: Escribir la migración**

Pasos mecánicos que hay que respetar exactamente:

1. **`gestion_locales_catalogo_guardar`**: copia literal todo el `CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_guardar(...) ... $$;` de `supabase/migrations/20261214164000_gestion_locales_catalogo_recuperar_alias.sql`, y cambia **solo** estas dos líneas:
   - `limite integer := CASE WHEN p_catalogo = 'tipo_merma' THEN 120 ELSE 240 END;` → `limite integer := CASE WHEN p_catalogo IN ('tipo_merma', 'categoria_gasto_fijo') THEN 120 ELSE 240 END;`
   - `IF p_catalogo IS NULL OR p_catalogo NOT IN ('proveedor', 'tipo_merma', 'producto_merma', 'persona_retiro')` → `IF p_catalogo IS NULL OR p_catalogo NOT IN ('proveedor', 'tipo_merma', 'producto_merma', 'persona_retiro', 'categoria_gasto_fijo')`
2. **`gestion_locales_catalogo_disponibilidad`**: está completa abajo, con un único cambio en la lista de catálogos.

```sql
-- supabase/migrations/20261229121000_gestion_locales_gastos_fijos_catalogo_historial.sql

-- 1. Catálogo de categorías de gasto fijo (120 caracteres, desactivable).
ALTER TABLE public.gestion_locales_catalogos
  DROP CONSTRAINT gestion_locales_catalogos_catalogo_check,
  ADD CONSTRAINT gestion_locales_catalogos_catalogo_check CHECK (catalogo IN
    ('proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma', 'categoria_gasto_fijo')),
  DROP CONSTRAINT gestion_locales_catalogos_valor_check,
  ADD CONSTRAINT gestion_locales_catalogos_valor_check CHECK (
    valor ~ '[^[:space:]]'
    AND char_length(valor) <= CASE WHEN catalogo IN ('tipo_merma', 'categoria_gasto_fijo') THEN 120 ELSE 240 END
  ),
  DROP CONSTRAINT gestion_locales_catalogos_estado_check,
  ADD CONSTRAINT gestion_locales_catalogos_estado_check
    CHECK (estado IN ('pendiente', 'aprobado', 'descartado')
      OR (estado = 'inactivo' AND catalogo IN ('proveedor', 'producto_merma', 'categoria_gasto_fijo')));

-- (pegar aquí gestion_locales_catalogo_guardar copiada de 20261214164000, con los dos cambios de arriba)

CREATE OR REPLACE FUNCTION public.gestion_locales_catalogo_disponibilidad(
  p_id uuid, p_revision integer, p_activo boolean
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  original public.gestion_locales_catalogos%ROWTYPE;
  siguiente text := CASE WHEN p_activo THEN 'aprobado' ELSE 'inactivo' END;
  cambio timestamptz := now();
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision < 1 OR p_activo IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO original FROM public.gestion_locales_catalogos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF original.revision <> p_revision THEN
    RAISE EXCEPTION 'stale' USING ERRCODE = 'P0001';
  END IF;
  IF original.catalogo NOT IN ('proveedor', 'producto_merma', 'categoria_gasto_fijo')
    OR original.estado <> (CASE WHEN p_activo THEN 'inactivo' ELSE 'aprobado' END)
  THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.gestion_locales_catalogos
  SET estado = siguiente, revision = revision + 1, updated_at = cambio
  WHERE id = p_id;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, pertenece_a, actor, reason, created_at)
  VALUES (p_id, original.estado, siguiente, original.pertenece_a, claims ->> 'actor',
    CASE WHEN p_activo THEN 'Reactivación de catálogo' ELSE 'Desactivación de catálogo' END, cambio);
END;
$$;

-- 2. Registrar la categoría usada al guardar: nueva → aprobada; pendiente → aprobada.
CREATE OR REPLACE FUNCTION gestion_locales_private.gasto_fijo_categoria_registrar(p_valor text, p_actor text, p_cuando timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  clave text := lower(btrim(regexp_replace(p_valor, '[[:space:]]+', ' ', 'g')));
  existente public.gestion_locales_catalogos%ROWTYPE;
BEGIN
  SELECT * INTO existente FROM public.gestion_locales_catalogos
  WHERE catalogo = 'categoria_gasto_fijo' AND eliminado_en IS NULL
    AND lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g'))) = clave
  FOR UPDATE;
  IF FOUND THEN
    IF existente.estado = 'pendiente' THEN
      UPDATE public.gestion_locales_catalogos
      SET estado = 'aprobado', revision = revision + 1, updated_at = p_cuando
      WHERE id = existente.id;
      INSERT INTO public.gestion_locales_catalogo_events
        (catalogo_id, previo_estado, estado, pertenece_a, actor, reason, created_at)
      VALUES (existente.id, 'pendiente', 'aprobado', NULL, p_actor, 'Aprobada al registrar un gasto fijo', p_cuando);
    END IF;
    RETURN;
  END IF;
  BEGIN
    INSERT INTO public.gestion_locales_catalogos (catalogo, valor, estado, created_by, created_at, updated_at)
    VALUES ('categoria_gasto_fijo', btrim(regexp_replace(p_valor, '[[:space:]]+', ' ', 'g')), 'aprobado', p_actor, p_cuando, p_cuando);
  EXCEPTION WHEN unique_violation THEN
    NULL; -- otra transacción la creó al mismo tiempo
  END;
END;
$$;
REVOKE ALL ON FUNCTION gestion_locales_private.gasto_fijo_categoria_registrar(text, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Semilla con las categorías de la pestaña CONFG de «Gastos.Fijos».
INSERT INTO public.gestion_locales_catalogos (catalogo, valor, estado, created_by, created_at, updated_at)
SELECT 'categoria_gasto_fijo', valor, 'aprobado', 'semilla-confg', now(), now()
FROM unnest(ARRAY[
  'SUELDOS', 'ARRIENDO', 'ENEL', 'A.ANDINA', 'INTERNET', 'LEYES SOCIALES', 'CREDITO.BC', 'SEGURO AUTO',
  'IMPUESTOS', 'BSALE', 'CONTADORA', 'Otros', 'PARCELA', 'HORNO', 'VERISURE', 'DESRRATIZACION', 'DEV',
  'GEOVICTORIA', 'LIMPIEZA PARCELA', 'ELECTRICO', 'PROTECCION BANCARIA', 'RETIROS FEÑA', 'RETIROS',
  'TARJETA LIDER', 'TARJETA CREDITO', 'PC MATI', 'FINIQUITO', 'COMPRA BEBIDAS', 'PATENTE AUTO', 'ABOGADO',
  'HERMOSILLA', 'FERMENTADORA', 'PANSERVICE', 'REBANADORA', 'LUMINARIA', 'MICHEL TECHO', 'VACACIONES FRANY',
  'BASUALTO', 'NIKO', 'MAQUINA BATIDORA', 'POZO PARCELA', 'CAFETERA MARLEY', 'MANTECION AUTO ELECTRICO',
  'CERCADO PARCELA', 'ESCOMBRO', 'NOTARIO', 'PALOMAS', 'SEGURO BANCO', 'PRESTAMO'
]) AS semilla(valor)
WHERE NOT EXISTS (
  SELECT 1 FROM public.gestion_locales_catalogos c
  WHERE c.catalogo = 'categoria_gasto_fijo' AND c.eliminado_en IS NULL
    AND lower(btrim(regexp_replace(c.valor, '[[:space:]]+', ' ', 'g'))) = lower(semilla.valor)
);

-- 4. Importación única desde la planilla. Solo el dueño de la migración la ejecuta.
CREATE FUNCTION gestion_locales_private.gastos_fijos_importar(p_filas jsonb, p_actor text)
RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  fila jsonb;
  insertadas integer := 0;
  creado timestamptz := clock_timestamp();
  gasto public.gestion_locales_gastos_fijos%ROWTYPE;
  categoria text;
BEGIN
  IF jsonb_typeof(p_filas) IS DISTINCT FROM 'array' OR p_actor IS NULL OR btrim(p_actor) = '' THEN
    RAISE EXCEPTION 'invalid_import' USING ERRCODE = '22023';
  END IF;
  FOR fila IN SELECT value FROM jsonb_array_elements(p_filas) LOOP
    categoria := btrim(regexp_replace(fila ->> 'categoria', '[[:space:]]+', ' ', 'g'));
    PERFORM gestion_locales_private.gasto_fijo_validar(
      categoria, (fila ->> 'monto')::bigint, (fila ->> 'anio')::integer, (fila ->> 'mes')::integer, NULL);
    -- request_id determinista: la misma fila de la planilla siempre cae en el mismo id.
    INSERT INTO public.gestion_locales_gastos_fijos
      (request_id, linea, destino, categoria, monto, anio, mes, origen, created_by, created_at, updated_at)
    VALUES (
      md5('gastos-fijos-importacion:' || (fila ->> 'clave'))::uuid, 1, fila ->> 'destino', categoria,
      (fila ->> 'monto')::bigint, (fila ->> 'anio')::integer, (fila ->> 'mes')::integer,
      'importacion', p_actor, creado, creado)
    ON CONFLICT (destino, request_id, linea) DO NOTHING
    RETURNING * INTO gasto;
    IF FOUND THEN
      insertadas := insertadas + 1;
      INSERT INTO public.gestion_locales_gasto_fijo_events (gasto_fijo_id, destino, event_type, actor, snapshot, created_at)
      VALUES (gasto.id, gasto.destino, 'importado', p_actor, to_jsonb(gasto), creado);
      PERFORM gestion_locales_private.gasto_fijo_categoria_registrar(categoria, p_actor, creado);
    END IF;
  END LOOP;
  RETURN insertadas;
END;
$$;
REVOKE ALL ON FUNCTION gestion_locales_private.gastos_fijos_importar(jsonb, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 5. Historial: sumar los eventos de gastos fijos. La vista es security_invoker,
--    así que la RLS de los eventos (solo admin) aplica también acá.
```

Después agrega al final la vista. Copia literal el `CREATE OR REPLACE VIEW public.gestion_locales_historial ...` de `supabase/migrations/20261127190547_gestion_locales_cierre_caja_acciones.sql`, y agrega este bloque antes de `) AS eventos;`, después del bloque de `periodos`:

```sql
  UNION ALL
  SELECT e.id, 'gastos-fijos', e.gasto_fijo_id::text, e.destino, NULL,
    CASE e.event_type WHEN 'importado' THEN 'created' ELSE e.event_type END, e.actor, e.reason,
    CASE e.snapshot ->> 'estado' WHEN 'registrado' THEN 'registrada' WHEN 'anulado' THEN 'anulada' END,
    concat_ws(' · ', e.snapshot ->> 'categoria', concat(e.snapshot ->> 'anio', '-', lpad(e.snapshot ->> 'mes', 2, '0'))),
    e.previous_snapshot - ARRAY['id', 'request_id', 'linea', 'destino', 'revision', 'created_at', 'created_by', 'updated_at', 'periodo'],
    e.snapshot - ARRAY['id', 'request_id', 'linea', 'destino', 'revision', 'created_at', 'created_by', 'updated_at', 'periodo'],
    e.created_at
  FROM public.gestion_locales_gasto_fijo_events AS e
```

El estado se traduce a `registrada`/`anulada` porque `historyStates` ya tiene esas claves. Así el Historial no necesita estados nuevos.

- [ ] **Step 4: Correr las pruebas y ver que pasan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/gastos-fijos-database.test.ts src/lib/gestion-locales/catalogos-database.test.ts src/lib/gestion-locales/history-database.test.ts`
Expected: PASS. Las tres corren todas las migraciones, y la última confirma que la vista reemplazada sigue sirviendo a los demás módulos.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261229121000_gestion_locales_gastos_fijos_catalogo_historial.sql src/lib/gestion-locales/gastos-fijos-database.test.ts
git commit -m "feat: catálogo de categorías de gasto fijo, historial e importación"
```

---

### Task 4: Token de lectura de servicio y recurso del relay

**Files:**
- Modify: `src/lib/gestion-locales/access-token.ts`
- Modify: `src/lib/gestion-locales/records-staging.ts:51-90`
- Modify: `scripts/run-gestion-locales-preview.mjs:14-42,133`
- Test: `src/lib/gestion-locales/access-token.test.ts`, `scripts/run-gestion-locales-preview.test.mjs`

**Interfaces:**
- Produces: `RecordsTokenPurpose = 'records' | 'production-analysis' | 'gasto-fijo-lectura'`. `openRecordsRelay(undefined, '/gastos-fijos', 'gasto-fijo-lectura')` devuelve `{ call, readRows }` limitado a `GET ''`. El relay expone `/gastos-fijos`, `/gastos-fijos/historial`, `/gastos-fijos/resumen`, `/gastos-fijos/guardar` y `/gastos-fijos/accion`.

- [ ] **Step 1: Escribir las pruebas que fallan**

Al final de `src/lib/gestion-locales/access-token.test.ts`:

```ts
test('el propósito gasto-fijo-lectura firma sin sesión, con claims fijos y 60 segundos', async () => {
  const token = await issue(undefined, 'gasto-fijo-lectura');
  expect(token).toBeTypeOf('string');
  const { payload } = await jwtVerify(token!, publicKey, { issuer, audience: 'authenticated' });
  expect(payload.finanza_oca).toEqual({ purpose: 'gestion-locales-gasto-fijo-lectura', scope: 'servicio', actor: 'informes' });
  expect(payload.exp! - payload.iat!).toBe(60);
});
```

En `scripts/run-gestion-locales-preview.test.mjs`, dentro del primer arreglo de la prueba `'limits history, period reads and lifecycle actions to fixed staging endpoints'`, agrega:

```js
    ['GET', '/gastos-fijos?select=monto', '/rest/v1/gestion_locales_gastos_fijos?select=monto'],
    ['GET', '/gastos-fijos/historial?limit=10', '/rest/v1/gestion_locales_gasto_fijo_events?limit=10'],
    ['GET', '/gastos-fijos/resumen?p_destino=pv', '/rest/v1/rpc/gestion_locales_gastos_fijos_resumen?p_destino=pv'],
    ['POST', '/gastos-fijos/guardar', '/rest/v1/rpc/gestion_locales_gastos_fijos_guardar'],
    ['POST', '/gastos-fijos/accion', '/rest/v1/rpc/gestion_locales_gasto_fijo_accion'],
```

y en el segundo arreglo:

```js
    ['POST', '/gastos-fijos', 405],
    ['GET', '/gastos-fijos/guardar', 405],
    ['POST', '/gastos-fijos/accion?select=*', 404],
```

- [ ] **Step 2: Correr y ver que fallan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/access-token.test.ts`
Expected: FAIL. El emisor verifica la sesión, recibe `undefined` y devuelve `null`.
Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/run-gestion-locales-preview.test.mjs`
Expected: FAIL con `404 !== 200` en `/gastos-fijos`.

- [ ] **Step 3: Implementar**

En `access-token.ts`, reemplaza el tipo y el cuerpo del emisor desde `const session = ...` hasta `if (!claims) return null;`:

```ts
export type RecordsTokenPurpose = 'records' | 'production-analysis' | 'gasto-fijo-lectura';
```

```ts
    const issuedAt = Math.floor(Date.now() / 1000);
    // Lectura de informes: no hay sesión (el cron la llama sin cookie). El
    // propósito solo abre SELECT de gastos fijos (RLS) y el relay lo limita a GET.
    if (purpose === 'gasto-fijo-lectura') {
      return new SignJWT({
        role: 'authenticated',
        finanza_oca: { purpose: 'gestion-locales-gasto-fijo-lectura', scope: 'servicio', actor: 'informes' },
      })
        .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid })
        .setIssuer(issuer).setAudience('authenticated')
        .setIssuedAt(issuedAt).setExpirationTime(issuedAt + ACCESS_TOKEN_TTL_SECONDS)
        .sign(key);
    }
    const session = await verifySessionWithExpiry(sessionCookie);
    if (!session) return null;
    const actor = getRecordsActor(session.user);
    const claims = purpose === 'production-analysis'
      ? (session.user.role === 'produccion' && session.user.username.trim() && {
        role: 'authenticated',
        finanza_oca: { purpose: 'gestion-locales-analisis-produccion', scope: 'produccion', actor: session.user.username },
      })
      : (actor && recordsClaims(actor));
    if (!claims) return null;

    const expiresAt = Math.min(issuedAt + ACCESS_TOKEN_TTL_SECONDS, Math.floor(session.expiresAt));
```

(Quita la declaración anterior de `issuedAt`, que ahora va arriba.)

En `records-staging.ts`:

```ts
type RecordsResource = '/facturas' | '/traspasos' | '/cierres' | '/mermas' | '/historial' | '/catalogos' | '/gastos-fijos';
const productionResources: readonly RecordsResource[] = ['/facturas', '/traspasos', '/mermas'];

export async function openRecordsRelay(session: string | undefined, resource: RecordsResource, purpose: RecordsTokenPurpose = 'records') {
  if (purpose === 'production-analysis' && !productionResources.includes(resource)) throw new RecordsStoreError('forbidden');
  if (purpose === 'gasto-fijo-lectura' && resource !== '/gastos-fijos') throw new RecordsStoreError('forbidden');
```

y dentro de `call`:

```ts
    if (purpose !== 'records' && (path !== '' || body)) throw new RecordsStoreError('forbidden');
```

En `scripts/run-gestion-locales-preview.mjs`, agrega a `routes`:

```js
  ['/gastos-fijos', { resource: 'gestion_locales_gastos_fijos', methods: ['GET'], allowQuery: true }],
  ['/gastos-fijos/historial', { resource: 'gestion_locales_gasto_fijo_events', methods: ['GET'], allowQuery: true }],
  ['/gastos-fijos/resumen', { resource: 'rpc/gestion_locales_gastos_fijos_resumen', methods: ['GET'], allowQuery: true }],
  ['/gastos-fijos/guardar', { resource: 'rpc/gestion_locales_gastos_fijos_guardar', methods: ['POST'], allowQuery: false }],
  ['/gastos-fijos/accion', { resource: 'rpc/gestion_locales_gasto_fijo_accion', methods: ['POST'], allowQuery: false }],
```

y en la expresión del filtro (línea 133) suma el prefijo:

```js
  const target = /^(\/(?:facturas|traspasos|cierres|mermas|historial|catalogos|gastos-fijos)(?:\/[a-z]+)?)(\?[^\u0000-\u0020\u007f#]*)?$/u.exec(url);
```

- [ ] **Step 4: Correr y ver que pasan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/access-token.test.ts`
Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/run-gestion-locales-preview.test.mjs`
Expected: PASS en ambas, sin regresiones en las pruebas existentes.

- [ ] **Step 5: Commit**

```bash
git add src/lib/gestion-locales/access-token.ts src/lib/gestion-locales/access-token.test.ts src/lib/gestion-locales/records-staging.ts scripts/run-gestion-locales-preview.mjs scripts/run-gestion-locales-preview.test.mjs
git commit -m "feat: token de lectura de gastos fijos y rutas del relay"
```

---

### Task 5: Store y API del módulo

**Files:**
- Create: `src/lib/gestion-locales/gasto-fijo-store.ts`
- Create: `src/app/api/gestion-locales/gastos-fijos/route.ts`
- Modify: `src/middleware.ts` (agregar `GASTO_FIJO_API_PATH` a `RECORD_APIS` y su import)
- Test: `src/app/api/gestion-locales/gastos-fijos/route.test.ts`

**Interfaces:**
- Consumes: `openRecordsRelay`, `RecordsStoreError` (Task 4); `validarCargaMes`, `validarCorreccion`, `validarFiltrosGastoFijo` (Task 1); `getRecordsAreaActor`; `readRecordsFields`, `recordsReply`, `recordsUuid`.
- Produces:
  - `openGastoFijoStore(session)`, con `{ list(f), mes(destino, periodo), resumen(f), guardar(carga), eventos(id), accion(input) }`.
  - `readGastosFijosRegistrados(desde, hasta): Promise<{ destino; categoria; monto }[]>`, sin sesión.
  - La API:
    - `GET ?mes=YYYY-MM&destino=x` → `{ gastos: GastoFijoRecord[] }`
    - `GET ?registro=<uuid>` → `{ eventos }`
    - `GET` con filtros → `{ gastos, hayMas?, resumen: { cantidad, total } }`
    - `POST {destino, periodo, requestId, lineas}` → `201 { guardados }`
    - `PATCH {id, revision, accion, motivo, cambios?}` → `{ ok: true }`

- [ ] **Step 1: Escribir la prueba que falla**

```ts
// src/app/api/gestion-locales/gastos-fijos/route.test.ts
// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

vi.mock('server-only', () => ({}));
const store = vi.hoisted(() => ({
  list: vi.fn(), mes: vi.fn(), resumen: vi.fn(), guardar: vi.fn(), eventos: vi.fn(), accion: vi.fn(),
}));
vi.mock('@/lib/gestion-locales/gasto-fijo-store', () => ({ openGastoFijoStore: vi.fn(() => store) }));

const admin: SessionUser = { role: 'admin', username: 'admin-prueba' };
const reina: SessionUser = { role: 'local', username: 'reina-prueba', sucursal: 'La Reina' };
const requestId = '56166200-942b-4fd5-9f73-3312a7950111';
const id = '5e41121a-a74e-42af-b125-8dd6874dff75';
const carga = { destino: 'la-reina', periodo: '2026-04', requestId, lineas: [{ categoria: 'ENEL', monto: 1051818 }] };

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gastos-fijos');
  vi.stubEnv('NEXT_PUBLIC_GESTION_LOCALES_ABIERTO', '1');
  vi.resetAllMocks();
  store.list.mockResolvedValue([]);
  store.mes.mockResolvedValue([]);
  store.resumen.mockResolvedValue({ cantidad: 0, total: 0 });
  store.guardar.mockResolvedValue(1);
  store.eventos.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

async function request(user: SessionUser | undefined, method = 'GET', body?: object, query = '') {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/gastos-fijos' + query, body
    ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('requiere sesión', async () => {
  expect((await GET(await request(undefined))).status).toBe(401);
});

test('un perfil local recibe 403 en todos los métodos, aunque el área esté abierta', async () => {
  expect((await GET(await request(reina))).status).toBe(403);
  expect((await POST(await request(reina, 'POST', carga))).status).toBe(403);
  expect((await PATCH(await request(reina, 'PATCH', { id, revision: 1, accion: 'anular', motivo: 'x' }))).status).toBe(403);
  expect(store.guardar).not.toHaveBeenCalled();
});

test('admin guarda un mes y recibe la cantidad guardada', async () => {
  const response = await POST(await request(admin, 'POST', carga));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ guardados: 1 });
  expect(store.guardar).toHaveBeenCalledWith({
    destino: 'la-reina', anio: 2026, mes: 4, requestId, lineas: [{ categoria: 'ENEL', monto: 1051818, nota: null }],
  });
});

test('devuelve errores por línea sin llamar al store', async () => {
  const response = await POST(await request(admin, 'POST', { ...carga, lineas: [{ categoria: '', monto: 0 }] }));
  expect(response.status).toBe(400);
  expect((await response.json()).errors.lineas[0]).toEqual({ categoria: expect.any(String), monto: expect.any(String) });
  expect(store.guardar).not.toHaveBeenCalled();
});

test('lee un mes puntual, el detalle de un registro y el listado con resumen', async () => {
  await GET(await request(admin, 'GET', undefined, '?mes=2026-03&destino=pv'));
  expect(store.mes).toHaveBeenCalledWith('pv', { anio: 2026, mes: 3 });
  await GET(await request(admin, 'GET', undefined, '?registro=' + id));
  expect(store.eventos).toHaveBeenCalledWith(id);
  store.list.mockResolvedValue(Array(51).fill({ id }));
  const listado = await GET(await request(admin, 'GET', undefined, '?destino=pv&desde=2026-01&hasta=2026-04'));
  const body = await listado.json();
  expect(body.gastos).toHaveLength(50);
  expect(body.hayMas).toBe(true);
  expect(body.resumen).toEqual({ cantidad: 0, total: 0 });
  expect((await GET(await request(admin, 'GET', undefined, '?mes=2026-13&destino=pv'))).status).toBe(400);
});

test('valida y aplica acciones; corregir exige cambios válidos', async () => {
  expect((await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'anular', motivo: '  ' }))).status).toBe(400);
  expect((await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'corregir', motivo: 'x', cambios: { categoria: 'ENEL', monto: 0, periodo: '2026-04' } }))).status).toBe(400);
  const ok = await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'corregir', motivo: ' Monto real ',
    cambios: { categoria: 'ENEL', monto: 5, periodo: '2026-04', nota: null } }));
  expect(ok.status).toBe(200);
  expect(store.accion).toHaveBeenCalledWith({ id, revision: 1, accion: 'corregir', motivo: 'Monto real',
    cambios: { categoria: 'ENEL', monto: 5, anio: 2026, mes: 4, nota: null } });
});

test('traduce los errores del store', async () => {
  store.accion.mockRejectedValue(new RecordsStoreError('stale'));
  expect((await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'anular', motivo: 'x' }))).status).toBe(409);
  store.guardar.mockRejectedValue(new RecordsStoreError('duplicate'));
  expect((await POST(await request(admin, 'POST', carga))).status).toBe(409);
  store.guardar.mockRejectedValue(new RecordsStoreError('unavailable'));
  expect((await POST(await request(admin, 'POST', carga))).status).toBe(503);
});
```

- [ ] **Step 2: Correr y ver que falla**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/gastos-fijos/route.test.ts`
Expected: FAIL, «Failed to resolve import "./route"».

- [ ] **Step 3: Escribir el store**

```ts
// src/lib/gestion-locales/gasto-fijo-store.ts
import 'server-only';

import {
  GASTO_FIJO_COLUMNS, GASTO_FIJO_PAGE_SIZE, periodoFecha,
  type GastoFijoAction, type GastoFijoCambios, type GastoFijoCarga, type GastoFijoDestino,
  type GastoFijoEvento, type GastoFijoPeriodo, type GastoFijoRecord, type GastoFijoResumen,
} from './gasto-fijo-contract';
import type { GastoFijoFiltros } from './gasto-fijo-input';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

const PAGINA_LECTURA = 1000; // tope de filas por respuesta de PostgREST en Supabase

function filtrar(query: URLSearchParams, f: Omit<GastoFijoFiltros, 'pagina'>) {
  if (f.destino) query.set('destino', 'eq.' + f.destino);
  if (f.desde && f.hasta) query.set('and', `(periodo.gte.${periodoFecha(f.desde)},periodo.lte.${periodoFecha(f.hasta)})`);
  else if (f.desde) query.set('periodo', 'gte.' + periodoFecha(f.desde));
  else if (f.hasta) query.set('periodo', 'lte.' + periodoFecha(f.hasta));
  if (f.categoria) query.set('categoria', 'ilike.' + f.categoria.replace(/[%_*]/g, ''));
  return query;
}

export async function openGastoFijoStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/gastos-fijos');
  return {
    list(f: GastoFijoFiltros) {
      return readRows<GastoFijoRecord>('', filtrar(new URLSearchParams({
        select: GASTO_FIJO_COLUMNS, order: 'periodo.desc,destino.asc,categoria.asc,id.asc',
        limit: String(GASTO_FIJO_PAGE_SIZE + 1), offset: String((f.pagina - 1) * GASTO_FIJO_PAGE_SIZE),
      }), f));
    },
    mes(destino: GastoFijoDestino, periodo: GastoFijoPeriodo) {
      return readRows<GastoFijoRecord>('', new URLSearchParams({
        select: GASTO_FIJO_COLUMNS, destino: 'eq.' + destino, periodo: 'eq.' + periodoFecha(periodo),
        estado: 'eq.registrado', order: 'categoria.asc,id.asc', limit: '200',
      }));
    },
    async resumen(f: GastoFijoFiltros): Promise<GastoFijoResumen> {
      const query = new URLSearchParams({
        p_destino: f.destino ?? '', p_desde: f.desde ? periodoFecha(f.desde) : '',
        p_hasta: f.hasta ? periodoFecha(f.hasta) : '', p_categoria: f.categoria ?? '',
      });
      // PostgREST no manda NULL por query: se omiten los parámetros vacíos.
      for (const [k, v] of [...query]) if (!v) query.delete(k);
      const [row] = await readRows<{ cantidad: number; total: number | string }>('/resumen', query);
      return { cantidad: Number(row?.cantidad ?? 0), total: Number(row?.total ?? 0) };
    },
    async guardar(carga: GastoFijoCarga) {
      const n = await call('/guardar', null, {
        p_request_id: carga.requestId, p_destino: carga.destino, p_anio: carga.anio, p_mes: carga.mes,
        p_lineas: carga.lineas,
      });
      if (typeof n !== 'number') throw new RecordsStoreError('upstream');
      return n;
    },
    eventos(id: string) {
      return readRows<GastoFijoEvento>('/historial', new URLSearchParams({
        select: 'id,tipo:event_type,motivo:reason,actor,creadoEn:created_at',
        gasto_fijo_id: 'eq.' + id, order: 'created_at.desc,id.desc', limit: '100',
      }));
    },
    async accion(input: { id: string; revision: number; accion: GastoFijoAction; motivo: string; cambios: GastoFijoCambios | null }) {
      await call('/accion', null, {
        p_id: input.id, p_revision: input.revision, p_accion: input.accion, p_motivo: input.motivo, p_cambios: input.cambios,
      });
    },
  };
}

/** Para informes: sin sesión, solo lectura, solo lo registrado del rango. */
export async function readGastosFijosRegistrados(desde: GastoFijoPeriodo, hasta: GastoFijoPeriodo) {
  const { readRows } = await openRecordsRelay(undefined, '/gastos-fijos', 'gasto-fijo-lectura');
  const filas: { destino: GastoFijoDestino; categoria: string; monto: number }[] = [];
  for (let offset = 0; ; offset += PAGINA_LECTURA) {
    const pagina = await readRows<{ destino: GastoFijoDestino; categoria: string; monto: number }>('', new URLSearchParams({
      select: 'destino,categoria,monto', estado: 'eq.registrado',
      and: `(periodo.gte.${periodoFecha(desde)},periodo.lte.${periodoFecha(hasta)})`,
      order: 'id.asc', limit: String(PAGINA_LECTURA), offset: String(offset),
    }));
    filas.push(...pagina);
    if (pagina.length < PAGINA_LECTURA) return filas;
  }
}
```

- [ ] **Step 4: Escribir la ruta**

```ts
// src/app/api/gestion-locales/gastos-fijos/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor } from '@/lib/gestion-locales/authorization';
import {
  esDestinoGastoFijo, GASTO_FIJO_ACTIONS, GASTO_FIJO_MOTIVO_MAX, GASTO_FIJO_PAGE_SIZE, parsePeriodo,
  type GastoFijoCambios,
} from '@/lib/gestion-locales/gasto-fijo-contract';
import { validarCargaMes, validarCorreccion, validarFiltrosGastoFijo } from '@/lib/gestion-locales/gasto-fijo-input';
import { openGastoFijoStore } from '@/lib/gestion-locales/gasto-fijo-store';
import { readRecordsFields, recordsReply as reply, recordsUuid as uuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const forbidden = () => reply({ message: 'Solo un administrador puede gestionar los gastos fijos.' }, 403);
const invalid = (message = 'Revisa los filtros de la consulta.') => reply({ message }, 400);

function failure(error: unknown) {
  if (error instanceof RecordsStoreError) {
    if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
    if (error.code === 'forbidden') return forbidden();
    if (error.code === 'not_found') return reply({ message: 'No se encontró el gasto.' }, 404);
    if (error.code === 'invalid_input') return reply({ message: 'Revisa los datos enviados.' }, 400);
    if (error.code === 'stale' || error.code === 'invalid_state') {
      return reply({ message: 'El gasto cambió. Actualiza la vista e intenta de nuevo.', code: error.code }, 409);
    }
    if (error.code === 'duplicate') {
      return reply({ message: 'Este envío ya se registró con otros datos. Revisa el listado.', code: 'duplicate' }, 409);
    }
    if (error.code === 'unavailable') {
      return reply({ message: 'Gastos fijos está disponible en la vista local conectada a staging.' }, 503);
    }
  }
  return reply({ message: 'No pudimos conectar con Gastos fijos. Intenta de nuevo.' }, 502);
}

async function admin(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  return getRecordsAreaActor(auth.user)?.role === 'admin' ? null : forbidden();
}

export async function GET(req: NextRequest) {
  const denied = await admin(req);
  if (denied) return denied;
  const params = req.nextUrl.searchParams;
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  try {
    if (params.has('mes')) {
      const periodo = parsePeriodo(params.get('mes'));
      const destino = params.get('destino');
      if (!periodo || !esDestinoGastoFijo(destino) || [...params.keys()].length !== 2) return invalid();
      return reply({ gastos: await (await openGastoFijoStore(session)).mes(destino, periodo) });
    }
    if (params.has('registro')) {
      const registro = params.get('registro');
      if (!registro || !uuid.test(registro) || [...params.keys()].length !== 1) return invalid();
      return reply({ eventos: await (await openGastoFijoStore(session)).eventos(registro.toLowerCase()) });
    }
    const filtros = validarFiltrosGastoFijo(params);
    if (!filtros) return invalid();
    const store = await openGastoFijoStore(session);
    const [gastos, resumen] = await Promise.all([store.list(filtros), store.resumen(filtros)]);
    return reply({
      gastos: gastos.slice(0, GASTO_FIJO_PAGE_SIZE), resumen,
      ...(gastos.length > GASTO_FIJO_PAGE_SIZE ? { hayMas: true } : {}),
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  const denied = await admin(req);
  if (denied) return denied;
  const body = await readRecordsFields(req, 'Revisa los gastos del mes.');
  if (body instanceof NextResponse) return body;
  const validated = validarCargaMes(body);
  if (!validated.ok) return reply({ message: 'Revisa los gastos del mes.', errors: validated.errors }, 400);
  try {
    const guardados = await (await openGastoFijoStore(req.cookies.get(SESSION_COOKIE)?.value)).guardar(validated.carga);
    return reply({ guardados }, 201);
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(req: NextRequest) {
  const denied = await admin(req);
  if (denied) return denied;
  const body = await readRecordsFields(req, 'Revisa los datos de la acción.');
  if (body instanceof NextResponse) return body;
  const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (!motivo || [...motivo].length > GASTO_FIJO_MOTIVO_MAX) {
    return invalid(`Ingresa un motivo de hasta ${GASTO_FIJO_MOTIVO_MAX} caracteres.`);
  }
  const accion = GASTO_FIJO_ACTIONS.find((a) => a === body.accion);
  const { id, revision } = body;
  if (!accion || typeof id !== 'string' || !uuid.test(id)
    || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2_147_483_647) {
    return invalid('Revisa los datos de la acción.');
  }
  let cambios: GastoFijoCambios | null = null;
  if (accion === 'corregir') {
    const v = validarCorreccion(body.cambios);
    if (!v.ok) return reply({ message: 'Revisa los datos de la corrección.', errors: v.errors }, 400);
    cambios = v.cambios;
  }
  try {
    await (await openGastoFijoStore(req.cookies.get(SESSION_COOKIE)?.value)).accion({ id, revision, accion, motivo, cambios });
    return reply({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
```

En `src/middleware.ts`, agrega el import `import { GASTO_FIJO_API_PATH } from '@/lib/gestion-locales/gasto-fijo-contract';` y suma `GASTO_FIJO_API_PATH` al `Set` de `RECORD_APIS`.

- [ ] **Step 5: Correr y ver que pasa**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/gastos-fijos/route.test.ts src/middleware.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/gestion-locales/gasto-fijo-store.ts src/app/api/gestion-locales/gastos-fijos src/middleware.ts
git commit -m "feat: API de gastos fijos solo para admin"
```

---

### Task 6: Catálogo e Historial en la aplicación

**Files:**
- Modify: `src/lib/gestion-locales/catalogo-contract.ts`
- Modify: `src/app/api/gestion-locales/catalogos/route.ts` (GET y POST)
- Modify: `src/lib/gestion-locales/history-contract.ts`
- Modify: `src/app/api/gestion-locales/historial/route.ts:36`
- Modify: `src/app/registros/historial/HistoryWorkspace.tsx:149`
- Test: `src/app/api/gestion-locales/catalogos/route.test.ts`, `src/app/api/gestion-locales/historial/route.test.ts`

**Interfaces:**
- Produces: `CATALOGOS` incluye `'categoria_gasto_fijo'`; `catalogoSoloAdmin(c)`; `historyModules['gastos-fijos'] = 'Gastos fijos'`.

- [ ] **Step 1: Escribir las pruebas que fallan**

En `src/app/api/gestion-locales/catalogos/route.test.ts`, usa sus helpers existentes (`request`, los usuarios `admin` y local, y el mock del store). Lee el comienzo del archivo para tomar sus nombres exactos, y agrega:

```ts
test('las categorías de gasto fijo solo las lista y crea un administrador', async () => {
  expect((await GET(await request(local, 'GET', undefined, '?catalogo=categoria_gasto_fijo'))).status).toBe(403);
  expect((await POST(await request(local, 'POST', { catalogo: 'categoria_gasto_fijo', valor: 'Gas' }))).status).toBe(403);
  expect((await GET(await request(admin, 'GET', undefined, '?catalogo=categoria_gasto_fijo'))).status).toBe(200);
});

test('un administrador que crea una categoría de gasto fijo la deja aprobada', async () => {
  const response = await POST(await request(admin, 'POST', { catalogo: 'categoria_gasto_fijo', valor: ' Gas  licuado ' }));
  expect(response.status).toBe(201);
  expect(operations.save).toHaveBeenCalledWith({
    catalogo: 'categoria_gasto_fijo', valor: 'Gas licuado', motivo: 'Creada desde Gastos fijos',
    id: null, revision: null, tipo: null, cambiarTipo: false,
  });
  expect(operations.create).not.toHaveBeenCalled();
});
```

En `src/app/api/gestion-locales/historial/route.test.ts`, con sus helpers:

```ts
test('el módulo gastos-fijos solo lo filtra un administrador', async () => {
  expect((await GET(await request(local, '?modulo=gastos-fijos'))).status).toBe(403);
  expect((await GET(await request(admin, '?modulo=gastos-fijos'))).status).toBe(200);
});
```

(Si los helpers de esos archivos se llaman distinto, como `operations` o `bilbao`, usa los nombres que ya existen allí.)

- [ ] **Step 2: Correr y ver que fallan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/catalogos/route.test.ts src/app/api/gestion-locales/historial/route.test.ts`
Expected: FAIL. El catálogo devuelve 400 porque no conoce el nombre, y el historial devuelve 400 por un módulo inválido.

- [ ] **Step 3: Implementar**

`catalogo-contract.ts`:

```ts
export const CATALOGOS = ['proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma', 'categoria_gasto_fijo'] as const;

export function catalogoLimite(catalogo: CatalogoNombre) {
  return catalogo === 'tipo_merma' || catalogo === 'categoria_gasto_fijo' ? 120 : 240;
}

export const CATALOGO_ETIQUETAS: Record<CatalogoNombre, string> = {
  proveedor: 'Proveedores',
  tipo_merma: 'Tipos de merma',
  persona_retiro: 'Personas de retiro corporativo',
  producto_merma: 'Productos de merma',
  categoria_gasto_fijo: 'Categorías de gasto fijo',
};

export function catalogoAdmiteDesactivacion(catalogo: CatalogoNombre) {
  return catalogo === 'proveedor' || catalogo === 'producto_merma' || catalogo === 'categoria_gasto_fijo';
}

/** Catálogos con información solo para administración: los locales no los ven. */
export function catalogoSoloAdmin(catalogo: CatalogoNombre) {
  return catalogo === 'categoria_gasto_fijo';
}
```

En `catalogos/route.ts`, `GET`, después de validar `catalogo`:

```ts
  if (catalogoSoloAdmin(catalogo) && getRecordsAreaActor(auth.user)?.role !== 'admin') {
    return reply({ message: 'No tienes acceso al catálogo.' }, 403);
  }
```

En `POST`, después de `const valor = validarValorCatalogo(catalogo, body.valor); if (!valor) return invalid();`:

```ts
  if (catalogoSoloAdmin(catalogo)) {
    if (actor.role !== 'admin') return reply({ message: 'No tienes acceso al catálogo.' }, 403);
    // El único que carga gastos fijos es el admin: lo que crea queda aprobado.
    return guardar(req, { operacion: 'guardar', catalogo, valor, motivo: 'Creada desde Gastos fijos' }, false);
  }
```

Importa `catalogoSoloAdmin` desde `@/lib/gestion-locales/catalogo-contract`. Después corre `node scripts/run-gestion-locales-isolated.mjs -- node node_modules/typescript/bin/tsc --noEmit --incremental false`: cualquier `Record<CatalogoNombre, …>` incompleto en `CatalogosPanel.tsx` u otro archivo aparece como error, y se completa con la etiqueta `'Categorías de gasto fijo'`.

`history-contract.ts`: agrega `'gastos-fijos': 'Gastos fijos',` a `historyModules`, y cambia `sucursal` en `HistoryEvent` a `RecordsBranch | 'indirecto' | null`.

`historial/route.ts`, línea 36:

```ts
  if ((modulo === 'periodos' || modulo === 'gastos-fijos') && user.role !== 'admin') return forbidden();
```

`HistoryWorkspace.tsx`, línea 149:

```tsx
    { name: 'modulo', label: 'Módulo', options: Object.entries(historyModules).filter(([id]) => scope.role === 'admin' || (id !== 'periodos' && id !== 'gastos-fijos')) },
```

Donde `HistoryWorkspace.tsx` muestre la sucursal con `branchLabel(event.sucursal)`, usa `event.sucursal === 'indirecto' ? 'Gasto indirecto' : branchLabel(event.sucursal)`.

- [ ] **Step 4: Correr y ver que pasan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/catalogos src/app/api/gestion-locales/historial src/app/registros/historial src/app/registros/catalogos src/lib/gestion-locales/catalogo-input.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/gestion-locales/catalogo-contract.ts src/lib/gestion-locales/history-contract.ts src/app/api/gestion-locales/catalogos src/app/api/gestion-locales/historial src/app/registros/historial src/app/registros/catalogos
git commit -m "feat: categorías de gasto fijo e historial solo para admin"
```

---

### Task 7: Pantalla `/registros/gastos-fijos`

**Files:**
- Create: `src/app/registros/gastos-fijos/gasto-fijo-ui.ts`
- Create: `src/app/registros/gastos-fijos/CargaMes.tsx`
- Create: `src/app/registros/gastos-fijos/GastosFijosHistorial.tsx`
- Create: `src/app/registros/gastos-fijos/GastoFijoAccion.tsx`
- Create: `src/app/registros/gastos-fijos/GastosFijosWorkspace.tsx`
- Create: `src/app/registros/gastos-fijos/page.tsx`
- Modify: `src/app/registros/page.tsx` (enlace para admin)
- Test: `src/app/registros/gastos-fijos/gasto-fijo-ui.test.ts`, `src/app/registros/gastos-fijos/GastosFijosWorkspace.test.tsx`

**Interfaces:**
- Consumes: la API de la Task 5; `CatalogoSelect` con `catalogo="categoria_gasto_fijo"` y `value` controlado; `panelClass`, `controlClass`, `primaryButton`, `secondaryButton`, `errorClass`, `focusClass` de `../facturas/invoice-ui`; `formatCLP` de `@/lib/mock-data`; `hoyISOChile` de `@/lib/date-utils`.
- Produces: `GastosFijosWorkspace({ mesActual }: { mesActual: string })`.

- [ ] **Step 1: Escribir las pruebas que fallan**

```ts
// src/app/registros/gastos-fijos/gasto-fijo-ui.test.ts
import { expect, test } from 'vitest';
import { borradorDesdeMes, categoriasRepetidas, lineaVacia, totalBorrador } from './gasto-fijo-ui';

test('trae el mes anterior como borrador, sin notas', () => {
  const borrador = borradorDesdeMes([
    { categoria: 'ARRIENDO', monto: 1209000, nota: 'abril' },
    { categoria: 'ENEL', monto: 1051818, nota: null },
  ]);
  expect(borrador.map(({ categoria, monto, nota }) => ({ categoria, monto, nota }))).toEqual([
    { categoria: 'ARRIENDO', monto: '1209000', nota: '' },
    { categoria: 'ENEL', monto: '1051818', nota: '' },
  ]);
  expect(new Set(borrador.map((l) => l.clave)).size).toBe(2);
});

test('suma el borrador ignorando montos vacíos o inválidos', () => {
  expect(totalBorrador([{ ...lineaVacia(), monto: '1.000' }, { ...lineaVacia(), monto: '250' }, lineaVacia()])).toBe(1250);
});

test('marca las categorías que ya existen en el mes, sin importar mayúsculas ni espacios', () => {
  expect(categoriasRepetidas([{ ...lineaVacia(), categoria: ' enel ' }, { ...lineaVacia(), categoria: 'AGUA' }], [{ categoria: 'ENEL' }]))
    .toEqual(new Set(['enel']));
});
```

```tsx
// src/app/registros/gastos-fijos/GastosFijosWorkspace.test.tsx
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import GastosFijosWorkspace from './GastosFijosWorkspace';

const endpoint = '/api/gestion-locales/gastos-fijos';
afterEach(() => vi.unstubAllGlobals());

function mockApi(porMes: Record<string, { categoria: string; monto: number; nota: string | null }[]> = {}) {
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (String(url).includes('/catalogos')) return Response.json({ entradas: [] });
    if (options?.method === 'POST') return Response.json({ guardados: 2 }, { status: 201 });
    const params = new URL(String(url), 'http://x').searchParams;
    if (params.has('mes')) return Response.json({ gastos: porMes[`${params.get('destino')}:${params.get('mes')}`] ?? [] });
    return Response.json({ gastos: [], resumen: { cantidad: 0, total: 0 } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

test('trae el mes anterior, permite ajustar y guarda todo junto', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi({ 'la-reina:2026-03': [
    { categoria: 'ARRIENDO', monto: 1208100, nota: null },
    { categoria: 'SUELDOS', monto: 3282000, nota: null },
  ] });
  render(<GastosFijosWorkspace mesActual="2026-04" />);

  await user.selectOptions(screen.getByLabelText('Destino'), 'la-reina');
  await user.click(screen.getByRole('button', { name: 'Traer mes anterior' }));
  const montos = await screen.findAllByLabelText(/^Monto/);
  expect(montos).toHaveLength(2);
  await user.clear(montos[0]);
  await user.type(montos[0], '1209000');
  expect(screen.getByText('Total del mes').nextSibling).toHaveTextContent('$4.491.000');

  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'POST' })));
  const post = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST')!;
  expect(JSON.parse(String(post[1]!.body))).toMatchObject({
    destino: 'la-reina', periodo: '2026-04',
    lineas: [{ categoria: 'ARRIENDO', monto: 1209000, nota: null }, { categoria: 'SUELDOS', monto: 3282000, nota: null }],
  });
  expect(await screen.findByRole('status')).toHaveTextContent('Se guardaron 2 gastos');
});

test('avisa si el mes ya tiene gastos y pide confirmar antes de guardar', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi({ 'pv:2026-04': [{ categoria: 'ENEL', monto: 100, nota: null }] });
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  expect(await screen.findByText(/Este mes ya tiene 1 gasto/)).toBeInTheDocument();

  const fila = screen.getAllByRole('group', { name: /Gasto \d/ })[0];
  await user.type(within(fila).getByLabelText(/^Categoría/), 'ENEL');
  await user.type(within(fila).getByLabelText(/^Monto/), '100');
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  await user.click(screen.getByLabelText(/Confirmo que no es una carga repetida/));
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(true));
});

test('si el mes anterior está vacío lo dice y no cambia el borrador', async () => {
  const user = userEvent.setup();
  mockApi();
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'bilbao');
  await user.click(screen.getByRole('button', { name: 'Traer mes anterior' }));
  expect(await screen.findByText('El mes anterior no tiene gastos registrados para este destino.')).toBeInTheDocument();
  expect(screen.getAllByRole('group', { name: /Gasto \d/ })).toHaveLength(1);
});
```

- [ ] **Step 2: Correr y ver que fallan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/gastos-fijos`
Expected: FAIL, «Failed to resolve import "./gasto-fijo-ui"».

- [ ] **Step 3: Escribir los helpers**

```ts
// src/app/registros/gastos-fijos/gasto-fijo-ui.ts
export type LineaBorrador = { clave: string; categoria: string; monto: string; nota: string };

let siguiente = 0;
const nuevaClave = () => `linea-${++siguiente}`;

export function lineaVacia(): LineaBorrador {
  return { clave: nuevaClave(), categoria: '', monto: '', nota: '' };
}

export function borradorDesdeMes(gastos: readonly { categoria: string; monto: number; nota: string | null }[]): LineaBorrador[] {
  return gastos.map((g) => ({ clave: nuevaClave(), categoria: g.categoria, monto: String(g.monto), nota: '' }));
}

/** "1.209.000" → 1209000. Vacío o inválido → null. */
export function montoDesdeTexto(texto: string): number | null {
  const limpio = texto.replace(/[.\s$]/g, '');
  if (!/^\d{1,16}$/.test(limpio)) return null;
  const n = Number(limpio);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function totalBorrador(lineas: readonly LineaBorrador[]) {
  return lineas.reduce((s, l) => s + (montoDesdeTexto(l.monto) ?? 0), 0);
}

const claveCategoria = (c: string) => c.replace(/\s+/g, ' ').trim().toLowerCase();

export function categoriasRepetidas(lineas: readonly LineaBorrador[], existentes: readonly { categoria: string }[]) {
  const ya = new Set(existentes.map((e) => claveCategoria(e.categoria)));
  return new Set(lineas.map((l) => claveCategoria(l.categoria)).filter((c) => c && ya.has(c)));
}

export function mesAnteriorKey(key: string) {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
```

- [ ] **Step 4: Escribir `CargaMes.tsx`**

```tsx
// src/app/registros/gastos-fijos/CargaMes.tsx
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { formatCLP } from '@/lib/mock-data';
import { GASTO_FIJO_API_PATH, GASTO_FIJO_DESTINOS, GASTO_FIJO_MAX_LINEAS, type GastoFijoRecord } from '@/lib/gestion-locales/gasto-fijo-contract';
import CatalogoSelect from '../CatalogoSelect';
import { controlClass, errorClass, panelClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';
import {
  borradorDesdeMes, categoriasRepetidas, lineaVacia, mesAnteriorKey, montoDesdeTexto, totalBorrador, type LineaBorrador,
} from './gasto-fijo-ui';

type Errores = { formulario?: string; lineas?: Record<number, Partial<Record<'categoria' | 'monto' | 'nota', string>>> };

async function leerMes(destino: string, mes: string): Promise<GastoFijoRecord[]> {
  const response = await fetch(`${GASTO_FIJO_API_PATH}?${new URLSearchParams({ mes, destino })}`, { cache: 'no-store' });
  const body: { gastos?: GastoFijoRecord[]; message?: string } | null = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body?.gastos)) throw new Error(body?.message ?? 'No se pudo leer el mes.');
  return body.gastos;
}

export default function CargaMes({ mesActual, onGuardado }: { mesActual: string; onGuardado: () => void }) {
  const [destino, setDestino] = useState('');
  const [mes, setMes] = useState(mesActual);
  const [lineas, setLineas] = useState<LineaBorrador[]>(() => [lineaVacia()]);
  const [existentes, setExistentes] = useState<GastoFijoRecord[]>([]);
  const [confirmado, setConfirmado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [errores, setErrores] = useState<Errores>({});
  const [estado, setEstado] = useState<'libre' | 'trayendo' | 'guardando'>('libre');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    setConfirmado(false);
    if (!destino || !mes) { setExistentes([]); return; }
    let vigente = true;
    leerMes(destino, mes).then((g) => { if (vigente) setExistentes(g); }).catch(() => { if (vigente) setExistentes([]); });
    return () => { vigente = false; };
  }, [destino, mes]);

  const repetidas = useMemo(() => categoriasRepetidas(lineas, existentes), [lineas, existentes]);
  const total = totalBorrador(lineas);
  const totalExistente = existentes.reduce((s, g) => s + g.monto, 0);

  function cambiar(clave: string, campo: 'categoria' | 'monto' | 'nota', valor: string) {
    setLineas((actual) => actual.map((l) => (l.clave === clave ? { ...l, [campo]: valor } : l)));
    setRequestId(crypto.randomUUID()); // otro contenido, otro envío
  }

  async function traerAnterior() {
    if (!destino) { setErrores({ formulario: 'Elige el destino antes de traer el mes anterior.' }); return; }
    setEstado('trayendo'); setAviso(null); setErrores({});
    try {
      const previos = await leerMes(destino, mesAnteriorKey(mes));
      if (!previos.length) setAviso('El mes anterior no tiene gastos registrados para este destino.');
      else { setLineas(borradorDesdeMes(previos)); setRequestId(crypto.randomUUID()); }
    } catch (error) {
      setErrores({ formulario: error instanceof Error ? error.message : 'No se pudo leer el mes anterior.' });
    } finally {
      setEstado('libre');
    }
  }

  async function guardar(evento: React.FormEvent) {
    evento.preventDefault();
    setAviso(null);
    if (!destino) { setErrores({ formulario: 'Elige el destino.' }); return; }
    if (existentes.length && !confirmado) {
      setErrores({ formulario: 'Este mes ya tiene gastos. Confirma que no es una carga repetida.' });
      return;
    }
    setEstado('guardando'); setErrores({});
    try {
      const response = await fetch(GASTO_FIJO_API_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destino, periodo: mes, requestId,
          lineas: lineas.map((l) => ({ categoria: l.categoria, monto: montoDesdeTexto(l.monto) ?? 0, nota: l.nota.trim() || null })),
        }),
      });
      const body: { guardados?: number; message?: string; errors?: Errores } | null = await response.json().catch(() => null);
      if (!response.ok) { setErrores({ formulario: body?.message ?? 'No se pudo guardar.', lineas: body?.errors?.lineas }); return; }
      setAviso(`Se guardaron ${body?.guardados ?? lineas.length} gastos de ${mes}.`);
      setLineas([lineaVacia()]); setRequestId(crypto.randomUUID()); setConfirmado(false);
      setExistentes(await leerMes(destino, mes).catch(() => []));
      onGuardado();
    } catch {
      setErrores({ formulario: 'No pudimos conectar con Gastos fijos. Intenta de nuevo.' });
    } finally {
      setEstado('libre');
    }
  }

  return (
    <form onSubmit={guardar} className={`${panelClass} space-y-4 p-4 sm:p-5`} noValidate>
      <h2 className="text-base font-bold">Cargar mes</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-semibold">Destino
          <select className={controlClass} value={destino} onChange={(e) => setDestino(e.target.value)} aria-label="Destino">
            <option value="">Elige un destino</option>
            {GASTO_FIJO_DESTINOS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">Mes
          <input type="month" className={controlClass} value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes" />
        </label>
        <div className="flex items-end">
          <button type="button" className={secondaryButton} onClick={traerAnterior} disabled={estado !== 'libre'}>Traer mes anterior</button>
        </div>
      </div>

      {existentes.length > 0 && (
        <div className={errorClass}>
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div>
            <p>Este mes ya tiene {existentes.length} {existentes.length === 1 ? 'gasto' : 'gastos'} por {formatCLP(totalExistente)}.</p>
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />
              Confirmo que no es una carga repetida
            </label>
          </div>
        </div>
      )}

      <ul className="space-y-3">
        {lineas.map((linea, i) => {
          const err = errores.lineas?.[i] ?? {};
          const repetida = repetidas.has(linea.categoria.replace(/\s+/g, ' ').trim().toLowerCase());
          return (
            <li key={linea.clave} role="group" aria-label={`Gasto ${i + 1}`} className="grid gap-2 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-start">
              <CatalogoSelect catalogo="categoria_gasto_fijo" name={`categoria-${i}`} label={`Categoría ${i + 1}`}
                value={linea.categoria} onValueChange={(v) => cambiar(linea.clave, 'categoria', v)}
                errors={err.categoria ? { [`categoria-${i}`]: err.categoria } : undefined} required />
              <label className="text-sm font-semibold">Monto {i + 1}
                <input inputMode="numeric" className={controlClass} value={linea.monto} aria-invalid={Boolean(err.monto)}
                  onChange={(e) => cambiar(linea.clave, 'monto', e.target.value)} aria-label={`Monto ${i + 1}`} />
                {err.monto && <span className="text-xs text-[var(--risk-text)]">{err.monto}</span>}
              </label>
              <label className="text-sm font-semibold">Nota {i + 1}
                <input className={controlClass} value={linea.nota} maxLength={500}
                  onChange={(e) => cambiar(linea.clave, 'nota', e.target.value)} aria-label={`Nota ${i + 1}`} />
                {repetida && <span className="text-xs text-[var(--risk-text)]">Ya existe en este mes</span>}
              </label>
              <button type="button" className={`${secondaryButton} sm:mt-6`} aria-label={`Quitar gasto ${i + 1}`}
                disabled={lineas.length === 1} onClick={() => setLineas((a) => a.filter((l) => l.clave !== linea.clave))}>
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className={secondaryButton} disabled={lineas.length >= GASTO_FIJO_MAX_LINEAS}
          onClick={() => setLineas((a) => [...a, lineaVacia()])}>
          <Plus aria-hidden="true" className="mr-1 inline size-4" />Agregar línea
        </button>
        <p className="text-sm"><span>Total del mes</span> <strong>{formatCLP(total)}</strong></p>
      </div>

      {errores.formulario && <p className={errorClass} role="alert">{errores.formulario}</p>}
      {aviso && <p role="status" className="text-sm font-semibold text-[var(--brand-navy)]">{aviso}</p>}
      <button type="submit" className={primaryButton} disabled={estado !== 'libre'}>Guardar mes</button>
    </form>
  );
}
```

> El test busca `screen.getByText('Total del mes').nextSibling`, por eso «Total del mes» y el monto van en elementos hermanos. Si `formatCLP` devuelve un formato abreviado para montos grandes (revisa `src/lib/mock-data.ts:42`), usa `formatCLPFull` y ajusta el texto esperado del test al formato real.

- [ ] **Step 5: Escribir el historial, la acción, el workspace y la página**

```tsx
// src/app/registros/gastos-fijos/GastoFijoAccion.tsx
'use client';

import React, { useState } from 'react';
import { GASTO_FIJO_API_PATH, periodoKey, type GastoFijoAction, type GastoFijoRecord } from '@/lib/gestion-locales/gasto-fijo-contract';
import { controlClass, errorClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';
import { montoDesdeTexto } from './gasto-fijo-ui';

const titulos: Record<GastoFijoAction, string> = { corregir: 'Corregir gasto', anular: 'Anular gasto', restaurar: 'Restaurar gasto' };

export default function GastoFijoAccion({ gasto, accion, onCerrar, onHecho }: {
  gasto: GastoFijoRecord; accion: GastoFijoAction; onCerrar: () => void; onHecho: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const [categoria, setCategoria] = useState(gasto.categoria);
  const [monto, setMonto] = useState(String(gasto.monto));
  const [periodo, setPeriodo] = useState(periodoKey(gasto));
  const [nota, setNota] = useState(gasto.nota ?? '');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: React.FormEvent) {
    evento.preventDefault();
    setEnviando(true); setError(null);
    const response = await fetch(GASTO_FIJO_API_PATH, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: gasto.id, revision: gasto.revision, accion, motivo,
        ...(accion === 'corregir' ? { cambios: { categoria, monto: montoDesdeTexto(monto) ?? 0, periodo, nota: nota.trim() || null } } : {}),
      }),
    }).catch(() => null);
    const body: { message?: string } | null = await response?.json().catch(() => null) ?? null;
    setEnviando(false);
    if (!response?.ok) { setError(body?.message ?? 'No se pudo aplicar la acción.'); return; }
    onHecho();
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="gasto-fijo-accion" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <form onSubmit={enviar} className="w-full max-w-md space-y-3 rounded-2xl bg-[var(--card)] p-5">
        <h3 id="gasto-fijo-accion" className="text-base font-bold">{titulos[accion]}</h3>
        {accion === 'corregir' && (
          <>
            <label className="block text-sm font-semibold">Categoría<input className={controlClass} value={categoria} onChange={(e) => setCategoria(e.target.value)} /></label>
            <label className="block text-sm font-semibold">Monto<input inputMode="numeric" className={controlClass} value={monto} onChange={(e) => setMonto(e.target.value)} /></label>
            <label className="block text-sm font-semibold">Mes<input type="month" className={controlClass} value={periodo} onChange={(e) => setPeriodo(e.target.value)} /></label>
            <label className="block text-sm font-semibold">Nota<input className={controlClass} value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)} /></label>
          </>
        )}
        <label className="block text-sm font-semibold">Motivo
          <textarea className={controlClass} value={motivo} maxLength={500} required onChange={(e) => setMotivo(e.target.value)} />
        </label>
        {error && <p className={errorClass} role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onCerrar}>Cancelar</button>
          <button type="submit" className={primaryButton} disabled={enviando || !motivo.trim()}>Confirmar</button>
        </div>
      </form>
    </div>
  );
}
```

```tsx
// src/app/registros/gastos-fijos/GastosFijosHistorial.tsx
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatCLP } from '@/lib/mock-data';
import {
  destinoLabel, GASTO_FIJO_API_PATH, GASTO_FIJO_DESTINOS, periodoKey,
  type GastoFijoAction, type GastoFijoRecord, type GastoFijoResumen,
} from '@/lib/gestion-locales/gasto-fijo-contract';
import { controlClass, errorClass, panelClass, secondaryButton } from '../facturas/invoice-ui';
import GastoFijoAccion from './GastoFijoAccion';

type Filtros = { destino: string; desde: string; hasta: string; categoria: string; pagina: number };

export default function GastosFijosHistorial({ version }: { version: number }) {
  const [filtros, setFiltros] = useState<Filtros>({ destino: '', desde: '', hasta: '', categoria: '', pagina: 1 });
  const [datos, setDatos] = useState<{ gastos: GastoFijoRecord[]; resumen: GastoFijoResumen; hayMas: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accion, setAccion] = useState<{ gasto: GastoFijoRecord; tipo: GastoFijoAction } | null>(null);
  const [recarga, setRecarga] = useState(0);

  const cargar = useCallback(async () => {
    const params = new URLSearchParams({ pagina: String(filtros.pagina) });
    if (filtros.destino) params.set('destino', filtros.destino);
    if (filtros.desde) params.set('desde', filtros.desde);
    if (filtros.hasta) params.set('hasta', filtros.hasta);
    if (filtros.categoria.trim()) params.set('categoria', filtros.categoria.trim());
    const response = await fetch(`${GASTO_FIJO_API_PATH}?${params}`, { cache: 'no-store' }).catch(() => null);
    const body = await response?.json().catch(() => null);
    if (!response?.ok || !Array.isArray(body?.gastos)) { setError(body?.message ?? 'No se pudo cargar el historial.'); return; }
    setError(null);
    setDatos({ gastos: body.gastos, resumen: body.resumen, hayMas: Boolean(body.hayMas) });
  }, [filtros]);

  useEffect(() => { void cargar(); }, [cargar, version, recarga]);

  const cambiar = (campo: keyof Filtros, valor: string) => setFiltros((f) => ({ ...f, [campo]: valor, pagina: 1 }));

  return (
    <section className={`${panelClass} space-y-3 p-4 sm:p-5`} aria-labelledby="gastos-fijos-historial">
      <h2 id="gastos-fijos-historial" className="text-base font-bold">Gastos registrados</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-sm font-semibold">Filtrar destino
          <select className={controlClass} value={filtros.destino} onChange={(e) => cambiar('destino', e.target.value)}>
            <option value="">Todos</option>
            {GASTO_FIJO_DESTINOS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">Desde<input type="month" className={controlClass} value={filtros.desde} onChange={(e) => cambiar('desde', e.target.value)} /></label>
        <label className="text-sm font-semibold">Hasta<input type="month" className={controlClass} value={filtros.hasta} onChange={(e) => cambiar('hasta', e.target.value)} /></label>
        <label className="text-sm font-semibold">Categoría<input className={controlClass} value={filtros.categoria} onChange={(e) => cambiar('categoria', e.target.value)} /></label>
      </div>
      {error && <p className={errorClass} role="alert">{error}</p>}
      {datos && (
        <>
          <p className="text-sm">{datos.resumen.cantidad} gastos · <strong>{formatCLP(datos.resumen.total)}</strong></p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left"><th>Mes</th><th>Destino</th><th>Categoría</th><th className="text-right">Monto</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {datos.gastos.map((g) => (
                  <tr key={g.id} className={g.estado === 'anulado' ? 'opacity-60' : undefined}>
                    <td>{periodoKey(g)}</td><td>{destinoLabel(g.destino)}</td>
                    <td>{g.categoria}{g.nota && <span className="block text-xs text-[var(--text-2)]">{g.nota}</span>}</td>
                    <td className="text-right">{formatCLP(g.monto)}</td>
                    <td>{g.estado === 'anulado' ? 'Anulado' : 'Registrado'}</td>
                    <td className="space-x-1 whitespace-nowrap">
                      {g.estado === 'registrado' ? (
                        <>
                          <button type="button" className={secondaryButton} onClick={() => setAccion({ gasto: g, tipo: 'corregir' })}>Corregir</button>
                          <button type="button" className={secondaryButton} onClick={() => setAccion({ gasto: g, tipo: 'anular' })}>Anular</button>
                        </>
                      ) : (
                        <button type="button" className={secondaryButton} onClick={() => setAccion({ gasto: g, tipo: 'restaurar' })}>Restaurar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2">
            <button type="button" className={secondaryButton} disabled={filtros.pagina === 1} onClick={() => setFiltros((f) => ({ ...f, pagina: f.pagina - 1 }))}>Anterior</button>
            <button type="button" className={secondaryButton} disabled={!datos.hayMas} onClick={() => setFiltros((f) => ({ ...f, pagina: f.pagina + 1 }))}>Siguiente</button>
          </div>
        </>
      )}
      {accion && (
        <GastoFijoAccion gasto={accion.gasto} accion={accion.tipo} onCerrar={() => setAccion(null)}
          onHecho={() => { setAccion(null); setRecarga((n) => n + 1); }} />
      )}
    </section>
  );
}
```

```tsx
// src/app/registros/gastos-fijos/GastosFijosWorkspace.tsx
'use client';

import React, { useState } from 'react';
import CargaMes from './CargaMes';
import GastosFijosHistorial from './GastosFijosHistorial';

export default function GastosFijosWorkspace({ mesActual }: { mesActual: string }) {
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-4 sm:space-y-5">
      <CargaMes mesActual={mesActual} onGuardado={() => setVersion((v) => v + 1)} />
      <GastosFijosHistorial version={version} />
    </div>
  );
}
```

`page.tsx`: copia `src/app/registros/catalogos/page.tsx` y cambia solo esto: `metadata.title` a `'Gastos fijos | FinanzasOca'`, el `<h1>` a `Gastos fijos`, el contenido admin a `<GastosFijosWorkspace mesActual={hoyISOChile().slice(0, 7)} />` (importa `hoyISOChile` de `@/lib/date-utils`) y el mensaje para no admin a `Solo un administrador puede gestionar los gastos fijos.`.

`src/app/registros/page.tsx`: agrega `Wallet` al import de `lucide-react` y:

```tsx
const gastosFijos = { id: 'gastos-fijos', title: 'Gastos fijos', icon: Wallet, description: 'Carga los gastos fijos del mes por local y el gasto indirecto.' };
```

y `const links = user.role === 'admin' ? [administration, ...modules, gastosFijos, catalogs] : modules;`

- [ ] **Step 6: Correr y ver que pasan**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/gastos-fijos src/app/registros/page.test.tsx`
Expected: PASS. Si `src/app/registros/page.test.tsx` no existe, corre solo la carpeta.

- [ ] **Step 7: Commit**

```bash
git add src/app/registros/gastos-fijos src/app/registros/page.tsx
git commit -m "feat: pantalla de carga mensual de gastos fijos"
```

---

### Task 8: Informes leen de Supabase con `GASTO_FIJO_FUENTE`

**Files:**
- Create: `src/lib/gasto-fijo-agrupar.ts`
- Modify: `src/lib/gasto-fijo.ts`
- Modify: `.env.example` y `.env.gestion-locales.example` (documentar `GASTO_FIJO_FUENTE`)
- Test: `src/lib/gasto-fijo.test.ts`

**Interfaces:**
- Consumes: `readGastosFijosRegistrados(desde, hasta)` (Task 5).
- Produces: `agruparGastosFijos(filas: { destino: string; categoria: string; monto: number }[]): { fijo: GastoFijoData; indirecto: GastoIndirectoData }`. Las firmas de `fetchGastoFijoForReport` y `fetchGastoIndirectoForReport` no cambian.

- [ ] **Step 1: Escribir la prueba que falla**

```ts
// src/lib/gasto-fijo.test.ts
// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const sheets = vi.hoisted(() => ({ readSheet: vi.fn() }));
vi.mock('@/lib/google-sheets', () => sheets);
const store = vi.hoisted(() => ({ readGastosFijosRegistrados: vi.fn() }));
vi.mock('@/lib/gestion-locales/gasto-fijo-store', () => store);

const encabezado = ['LOCAL', 'CATEGORIA', 'MONTO', 'MES', 'AÑO'];
const hojas: Record<string, string[][]> = {
  LAREINA: [encabezado, ['LAREINA', 'ARRIENDO', '$1.208.100', '3', '2026'], ['LAREINA', 'SUELDOS', '$3.282.000', '3', '2026'], ['LAREINA', 'ARRIENDO', '$1.209.000', '5', '2026']],
  PV: [encabezado, ['PV', 'ENEL', '$100', '3', '2026']],
  PT: [encabezado], BILBAO: [encabezado], PRODUCCION: [encabezado],
  GASTOINDIRECTO: [encabezado, ['GASTO INDIRECTO', 'ELECTRICO', '$129.290', '4', '2026'], ['GASTO INDIRECTO', 'ELECTRICO', '$57.200', '4', '2026']],
};
const filasSupabase = [
  { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100 },
  { destino: 'la-reina', categoria: 'SUELDOS', monto: 3282000 },
  { destino: 'pv', categoria: 'ENEL', monto: 100 },
  { destino: 'indirecto', categoria: 'ELECTRICO', monto: 129290 },
  { destino: 'indirecto', categoria: 'ELECTRICO', monto: 57200 },
];

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.clearAllMocks(); });

async function cargar(fuente: 'sheets' | 'supabase') {
  vi.stubEnv('SHEET_GASTO_FIJO_ID', 'hoja-de-prueba');
  vi.stubEnv('GASTO_FIJO_FUENTE', fuente);
  sheets.readSheet.mockImplementation(async (_id: string, rango: string) => hojas[rango.split('!')[0]] ?? []);
  store.readGastosFijosRegistrados.mockResolvedValue(filasSupabase);
  const mod = await import('./gasto-fijo');
  return {
    fijo: await mod.fetchGastoFijoForReport('2026-03-01', '2026-04-30'),
    indirecto: await mod.fetchGastoIndirectoForReport('2026-03-01', '2026-04-30'),
  };
}

test('las dos fuentes devuelven exactamente lo mismo para los mismos datos', async () => {
  const desdeSheets = await cargar('sheets');
  const desdeSupabase = await cargar('supabase');
  expect(desdeSupabase).toEqual(desdeSheets);
  expect(desdeSheets.fijo).toEqual({
    porLocal: [
      { local: 'La Reina', total: 4490100, categorias: [{ categoria: 'SUELDOS', monto: 3282000 }, { categoria: 'ARRIENDO', monto: 1208100 }] },
      { local: 'PV', total: 100, categorias: [{ categoria: 'ENEL', monto: 100 }] },
    ],
    totalGeneral: 4490200,
  });
  expect(desdeSheets.indirecto).toEqual({ categorias: [{ categoria: 'ELECTRICO', monto: 186490 }], total: 186490 });
  expect(store.readGastosFijosRegistrados).toHaveBeenCalledWith({ anio: 2026, mes: 3 }, { anio: 2026, mes: 4 });
});

test('sin GASTO_FIJO_FUENTE se lee la planilla', async () => {
  vi.stubEnv('SHEET_GASTO_FIJO_ID', 'hoja-de-prueba');
  sheets.readSheet.mockImplementation(async (_id: string, rango: string) => hojas[rango.split('!')[0]] ?? []);
  const mod = await import('./gasto-fijo');
  await mod.fetchGastoFijoForReport('2026-03-01', '2026-03-31');
  expect(sheets.readSheet).toHaveBeenCalled();
  expect(store.readGastosFijosRegistrados).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Correr y ver que falla**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gasto-fijo.test.ts`
Expected: FAIL en la primera prueba. La fuente `supabase` no existe y vuelve a leer la planilla, así que `readGastosFijosRegistrados` nunca se llama.

- [ ] **Step 3: Escribir la agrupación compartida**

```ts
// src/lib/gasto-fijo-agrupar.ts
import type { GastoFijoCategoria, GastoFijoData, GastoFijoLocal, GastoIndirectoData } from '@/lib/gasto-fijo';

// Mismo orden que las pestañas de la planilla: el informe no cambia de orden al cambiar de fuente.
const LOCALES: readonly [string, string][] = [
  ['la-reina', 'La Reina'], ['pv', 'PV'], ['pt', 'PT'], ['bilbao', 'Bilbao'], ['produccion', 'Producción'],
];

function porCategoria(filas: readonly { categoria: string; monto: number }[]): GastoFijoCategoria[] {
  const mapa: Record<string, number> = {};
  for (const { categoria, monto } of filas) {
    const cat = categoria.trim() || 'Sin categoría';
    mapa[cat] = (mapa[cat] ?? 0) + monto;
  }
  return Object.entries(mapa).map(([categoria, monto]) => ({ categoria, monto })).sort((a, b) => b.monto - a.monto);
}

export function agruparGastosFijos(filas: readonly { destino: string; categoria: string; monto: number }[]) {
  const porLocal: GastoFijoLocal[] = LOCALES
    .map(([destino, local]) => {
      const categorias = porCategoria(filas.filter((f) => f.destino === destino));
      return { local, total: categorias.reduce((s, c) => s + c.monto, 0), categorias };
    })
    .filter((l) => l.total > 0);
  const indirectas = porCategoria(filas.filter((f) => f.destino === 'indirecto'));
  const fijo: GastoFijoData = { porLocal, totalGeneral: porLocal.reduce((s, l) => s + l.total, 0) };
  const indirecto: GastoIndirectoData = { categorias: indirectas, total: indirectas.reduce((s, c) => s + c.monto, 0) };
  return { fijo, indirecto };
}
```

- [ ] **Step 4: Reescribir `src/lib/gasto-fijo.ts`**

Mantén los `export interface` y los helpers `monthsInRange`, `normalizeHeader` y `parseMonto`. Reemplaza las dos funciones `fetch…` por:

```ts
import { readSheet } from '@/lib/google-sheets';
import { agruparGastosFijos } from '@/lib/gasto-fijo-agrupar';
import { readGastosFijosRegistrados } from '@/lib/gestion-locales/gasto-fijo-store';

const SHEET_ID = () => process.env.SHEET_GASTO_FIJO_ID ?? '';
const fuente = () => (process.env.GASTO_FIJO_FUENTE === 'supabase' ? 'supabase' : 'sheets');

// Pestaña → destino del módulo.
const TABS: readonly [string, string][] = [
  ['LAREINA', 'la-reina'], ['PV', 'pv'], ['PT', 'pt'], ['BILBAO', 'bilbao'], ['PRODUCCION', 'produccion'], ['GASTOINDIRECTO', 'indirecto'],
];

async function filasDePlanilla(fechaDesde: string, fechaHasta: string) {
  const id = SHEET_ID();
  if (!id) {
    console.warn('[GastoFijo] SHEET_GASTO_FIJO_ID no configurado');
    return [];
  }
  const meses = monthsInRange(fechaDesde, fechaHasta);
  const resultados = await Promise.allSettled(TABS.map(async ([tab, destino]) => {
    const raw = await readSheet(id, `${tab}!A1:ZZ`);
    if (!raw.length) return [];
    const headers = raw[0].map(normalizeHeader);
    const idx = {
      cat: headers.findIndex((h) => h === 'categoria'),
      monto: headers.findIndex((h) => h === 'monto'),
      mes: headers.findIndex((h) => h === 'mes'),
      anio: headers.findIndex((h) => h === 'ano' || h === 'año'),
    };
    return raw.slice(1)
      .filter((row) => {
        const mes = parseInt(row[idx.mes] ?? '', 10);
        const anio = parseInt(row[idx.anio] ?? '', 10);
        return !isNaN(mes) && !isNaN(anio) && meses.has(`${anio}-${mes}`);
      })
      .map((row) => ({ destino, categoria: row[idx.cat] ?? '', monto: parseMonto(row[idx.monto] ?? '') }));
  }));
  return resultados.flatMap((r) => {
    if (r.status === 'rejected') console.error('[GastoFijo] Error leyendo pestaña:', r.reason);
    return r.status === 'fulfilled' ? r.value : [];
  });
}

async function filas(fechaDesde: string, fechaHasta: string) {
  if (fuente() === 'supabase') {
    const [ad, md] = fechaDesde.split('-').map(Number);
    const [ah, mh] = fechaHasta.split('-').map(Number);
    return readGastosFijosRegistrados({ anio: ad, mes: md }, { anio: ah, mes: mh });
  }
  return filasDePlanilla(fechaDesde, fechaHasta);
}

export async function fetchGastoFijoForReport(fechaDesde: string, fechaHasta: string): Promise<GastoFijoData> {
  return agruparGastosFijos(await filas(fechaDesde, fechaHasta)).fijo;
}

export async function fetchGastoIndirectoForReport(fechaDesde: string, fechaHasta: string): Promise<GastoIndirectoData> {
  try {
    return agruparGastosFijos(await filas(fechaDesde, fechaHasta)).indirecto;
  } catch (err) {
    console.warn('[GastoIndirecto] Error leyendo gasto indirecto:', err);
    return { categorias: [], total: 0 };
  }
}
```

> Cambio de comportamiento que se acepta a propósito: antes `GASTOINDIRECTO` se leía con `A1:F1000` y ahora con `A1:ZZ` como las demás. Las columnas que importan son las mismas. El cambio solo evita el corte en la fila 1000.

En `.env.example`, debajo de los IDs de planillas:

```bash
# Fuente de los gastos fijos para Informes y el asistente: sheets (planilla
# "Gastos.Fijos") o supabase (módulo de Ingreso de registros). Dejar en sheets
# hasta que Gestión de Locales esté conectado a producción y la importación cuadre.
GASTO_FIJO_FUENTE=sheets
SHEET_GASTO_FIJO_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

En `.env.gestion-locales.example`, agrega `GASTO_FIJO_FUENTE=supabase`.

- [ ] **Step 5: Correr y ver que pasa, incluidos los consumidores**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gasto-fijo.test.ts src/app/api/informes src/lib/asistente`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/gasto-fijo-agrupar.ts src/lib/gasto-fijo.ts src/lib/gasto-fijo.test.ts .env.example .env.gestion-locales.example
git commit -m "feat: informes leen gastos fijos de Supabase con GASTO_FIJO_FUENTE"
```

---

### Task 9: Importador del histórico

**Files:**
- Create: `scripts/importar-gastos-fijos.mjs`
- Test: `scripts/importar-gastos-fijos.test.mjs`

**Interfaces:**
- Produces:
  - `parseMontoPlanilla(s)` (string → número entero o `null`).
  - `filasDesdePestanas(pestanas: Record<string, string[][]>)`, que devuelve `{ filas, excluidas }`.
  - `cuadre(pestanas, filas)`, que devuelve `[{ destino, periodo, planilla, importar, ok }]`.
  - `sqlImportacion(filas)`, que devuelve un string.
  - La CLI `node --env-file=.env.local scripts/importar-gastos-fijos.mjs --salida <ruta-fuera-del-repo>`.

- [ ] **Step 1: Escribir la prueba que falla**

```js
// scripts/importar-gastos-fijos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { cuadre, filasDesdePestanas, parseMontoPlanilla, rutaPermitida, sqlImportacion } from './importar-gastos-fijos.mjs';

const enc = ['LOCAL', 'CATEGORIA', 'MONTO', 'MES', 'AÑO'];
const pestanas = {
  LAREINA: [enc, ['LAREINA', ' ARRIENDO ', '$1.208.100', '3', '2026'], ['LAREINA', 'SUELDOS', '$3.282.000', '3', '2026']],
  GASTOINDIRECTO: [enc, ['GASTO INDIRECTO', 'ELECTRICO', '$129.290', '4', '2026'], ['GASTO INDIRECTO', 'ELECTRICO', '', '4', '2026']],
  PV: [enc], PT: [enc], BILBAO: [enc], PRODUCCION: [enc],
};

test('parsea montos con formato de la planilla', () => {
  assert.equal(parseMontoPlanilla('$1.208.100'), 1208100);
  assert.equal(parseMontoPlanilla('8937'), 8937);
  assert.equal(parseMontoPlanilla(''), null);
  assert.equal(parseMontoPlanilla('$0'), null);
  assert.equal(parseMontoPlanilla('12,5'), null);
});

test('el destino sale de la pestaña y cada fila tiene una clave estable', () => {
  const { filas, excluidas } = filasDesdePestanas(pestanas);
  assert.deepEqual(filas.map(({ destino, categoria, monto, anio, mes, clave }) => ({ destino, categoria, monto, anio, mes, clave })), [
    { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100, anio: 2026, mes: 3, clave: 'LAREINA:2' },
    { destino: 'la-reina', categoria: 'SUELDOS', monto: 3282000, anio: 2026, mes: 3, clave: 'LAREINA:3' },
    { destino: 'indirecto', categoria: 'ELECTRICO', monto: 129290, anio: 2026, mes: 4, clave: 'GASTOINDIRECTO:2' },
  ]);
  assert.deepEqual(excluidas, [{ pestana: 'GASTOINDIRECTO', fila: 3, motivo: 'monto inválido' }]);
});

test('el cuadre compara total por destino y mes contra la planilla cruda', () => {
  const { filas } = filasDesdePestanas(pestanas);
  assert.ok(cuadre(pestanas, filas).every((c) => c.ok));
  const conFaltante = cuadre(pestanas, filas.slice(1));
  assert.deepEqual(conFaltante.find((c) => !c.ok), { destino: 'la-reina', periodo: '2026-03', planilla: 4490100, importar: 3282000, ok: false });
});

test('genera un SQL que llama a la función privada en una transacción, con comillas escapadas', () => {
  const sql = sqlImportacion([{ destino: 'pv', categoria: "D'ANDREA", monto: 5, anio: 2026, mes: 1, clave: 'PV:2' }]);
  assert.match(sql, /^BEGIN;/);
  assert.match(sql, /gestion_locales_private\.gastos_fijos_importar\('\[.*D''ANDREA.*\]'::jsonb, 'importacion-planilla'\)/s);
  assert.match(sql, /COMMIT;\s*$/);
});

test('rechaza escribir el SQL dentro del repositorio', () => {
  assert.equal(rutaPermitida('/Users/x/proyecto/datos.sql', '/Users/x/proyecto'), false);
  assert.equal(rutaPermitida('/Users/x/.supabase/gastos.sql', '/Users/x/proyecto'), true);
});
```

- [ ] **Step 2: Correr y ver que falla**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/importar-gastos-fijos.test.mjs`
Expected: FAIL con `Cannot find module './importar-gastos-fijos.mjs'`.

- [ ] **Step 3: Escribir el script**

```js
// scripts/importar-gastos-fijos.mjs
import { writeFileSync } from 'node:fs';
import { relative, resolve, isAbsolute } from 'node:path';

const DESTINOS = { LAREINA: 'la-reina', PV: 'pv', PT: 'pt', BILBAO: 'bilbao', PRODUCCION: 'produccion', GASTOINDIRECTO: 'indirecto' };

const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();

/** "$1.208.100" → 1208100. Solo enteros positivos: CLP no lleva decimales. */
export function parseMontoPlanilla(valor) {
  const limpio = String(valor ?? '').replace(/[$.\s]/g, '');
  if (!/^\d{1,16}$/.test(limpio)) return null;
  const n = Number(limpio);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function filasDesdePestanas(pestanas) {
  const filas = [];
  const excluidas = [];
  for (const [pestana, destino] of Object.entries(DESTINOS)) {
    const raw = pestanas[pestana] ?? [];
    if (!raw.length) continue;
    const h = raw[0].map(normalizar);
    const idx = { cat: h.indexOf('categoria'), monto: h.indexOf('monto'), mes: h.indexOf('mes'), anio: h.findIndex((x) => x === 'ano') };
    raw.slice(1).forEach((row, i) => {
      const fila = i + 2; // número de fila en la planilla (1 = encabezado)
      if (row.every((c) => !String(c ?? '').trim())) return;
      const categoria = String(row[idx.cat] ?? '').replace(/\s+/g, ' ').trim();
      const monto = parseMontoPlanilla(row[idx.monto]);
      const mes = Number(row[idx.mes]);
      const anio = Number(row[idx.anio]);
      const motivo = !categoria ? 'categoría vacía' : monto === null ? 'monto inválido'
        : !(mes >= 1 && mes <= 12) || !(anio >= 2020 && anio <= 2100) ? 'mes o año inválido' : null;
      if (motivo) excluidas.push({ pestana, fila, motivo });
      else filas.push({ destino, categoria, monto, anio, mes, clave: `${pestana}:${fila}` });
    });
  }
  return { filas, excluidas };
}

/** Totales por destino y mes: la planilla cruda contra lo que se va a insertar. */
export function cuadre(pestanas, filas) {
  const planilla = new Map();
  for (const [pestana, destino] of Object.entries(DESTINOS)) {
    const raw = pestanas[pestana] ?? [];
    if (!raw.length) continue;
    const h = raw[0].map(normalizar);
    const im = h.indexOf('monto'); const ime = h.indexOf('mes'); const ia = h.findIndex((x) => x === 'ano');
    for (const row of raw.slice(1)) {
      const mes = Number(row[ime]); const anio = Number(row[ia]);
      if (!(mes >= 1 && mes <= 12) || !anio) continue;
      const k = `${destino}|${anio}-${String(mes).padStart(2, '0')}`;
      planilla.set(k, (planilla.get(k) ?? 0) + (parseMontoPlanilla(row[im]) ?? 0));
    }
  }
  const importar = new Map();
  for (const f of filas) {
    const k = `${f.destino}|${f.anio}-${String(f.mes).padStart(2, '0')}`;
    importar.set(k, (importar.get(k) ?? 0) + f.monto);
  }
  return [...new Set([...planilla.keys(), ...importar.keys()])].sort().map((k) => {
    const [destino, periodo] = k.split('|');
    const p = planilla.get(k) ?? 0; const i = importar.get(k) ?? 0;
    return { destino, periodo, planilla: p, importar: i, ok: p === i };
  });
}

export function sqlImportacion(filas) {
  const json = JSON.stringify(filas).replace(/'/g, "''");
  return `BEGIN;\nSELECT gestion_locales_private.gastos_fijos_importar('${json}'::jsonb, 'importacion-planilla');\nCOMMIT;\n`;
}

export function rutaPermitida(ruta, repo) {
  const rel = relative(resolve(repo), resolve(ruta));
  return rel.startsWith('..') || isAbsolute(rel);
}

async function main() {
  const i = process.argv.indexOf('--salida');
  const salida = i > 0 ? process.argv[i + 1] : undefined;
  const repo = resolve(new URL('..', import.meta.url).pathname);
  if (!salida || !rutaPermitida(salida, repo)) {
    console.error('Uso: node --env-file=.env.local scripts/importar-gastos-fijos.mjs --salida <ruta fuera del repositorio>');
    process.exitCode = 1;
    return;
  }
  const { google } = await import('googleapis');
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL, private_key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n') },
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  const sheets = google.sheets({ version: 'v4', auth });
  const { data } = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: process.env.SHEET_GASTO_FIJO_ID, ranges: Object.keys(DESTINOS).map((t) => `${t}!A1:ZZ`),
  });
  const pestanas = Object.fromEntries(Object.keys(DESTINOS).map((t, n) => [t, data.valueRanges?.[n]?.values ?? []]));
  const { filas, excluidas } = filasDesdePestanas(pestanas);
  const tabla = cuadre(pestanas, filas);
  console.table(tabla);
  if (excluidas.length) console.table(excluidas);
  if (tabla.some((c) => !c.ok) || (excluidas.length && !process.argv.includes('--aceptar-excluidas'))) {
    console.error('El cuadre no cierra o hay filas excluidas. No se escribió nada. Revisa la tabla; usa --aceptar-excluidas solo si el responsable lo aprobó.');
    process.exitCode = 1;
    return;
  }
  writeFileSync(salida, sqlImportacion(filas), { mode: 0o600 });
  console.log(`${filas.length} filas listas en ${salida}. Ejecútalo como dueño de la migración en el proyecto destino.`);
}

if (process.argv[1]?.endsWith('importar-gastos-fijos.mjs')) await main();
```

> Una fila excluida por «monto inválido» y monto vacío no descuadra, porque suma 0 en los dos lados. Por eso el script exige además `--aceptar-excluidas`: alguien tiene que mirar esas filas.

- [ ] **Step 4: Correr y ver que pasa**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/importar-gastos-fijos.test.mjs`
Expected: PASS (5 pruebas).

- [ ] **Step 5: Commit**

```bash
git add scripts/importar-gastos-fijos.mjs scripts/importar-gastos-fijos.test.mjs
git commit -m "feat: importador del histórico de gastos fijos con cuadre"
```

---

### Task 10: Verificación completa y documentación

**Files:**
- Modify: `CLAUDE.md` (sección «Qué sigue»)
- Modify: `docs/superpowers/plans/2026-12-22-gestion-locales-conexion-a-produccion.md` (incluir las 2 migraciones nuevas y la importación)

- [ ] **Step 1: Suite completa**

```bash
node scripts/run-gestion-locales-isolated.mjs -- npm test
node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/*.test.mjs
node scripts/run-gestion-locales-isolated.mjs -- node node_modules/typescript/bin/tsc --noEmit --incremental false
node scripts/run-gestion-locales-isolated.mjs -- npx eslint src/lib/gestion-locales src/app/registros/gastos-fijos src/app/api/gestion-locales/gastos-fijos src/lib/gasto-fijo.ts src/lib/gasto-fijo-agrupar.ts
```

Expected: todo en verde, con cero errores de TypeScript. Si algo falla, se corrige en la tarea correspondiente antes de seguir.

- [ ] **Step 2: Prueba manual en la vista de staging**

Esto solo se hace si el usuario autoriza aplicar las dos migraciones a la rama de staging de Supabase. Si no autoriza, se salta y se avisa.

1. `node scripts/run-gestion-locales-isolated.mjs -- node scripts/run-gestion-locales-preview.mjs`, y abrir `http://127.0.0.1:3100/registros` como admin.
2. Comprobar que aparece «Gastos fijos». Cargar La Reina abril 2026 con «Traer mes anterior» (vacío en staging), agregar dos líneas y guardar.
3. Corregir una línea y anular otra. Revisar el detalle en Historial con el módulo «Gastos fijos».
4. Entrar con un perfil local: no ve el enlace, la URL muestra el aviso de solo admin y `GET /api/gestion-locales/gastos-fijos` responde 403.

- [ ] **Step 3: Documentar**

En `CLAUDE.md`, «Qué sigue», agrega:

```markdown
- [ ] Gastos fijos: aplicar `20261229120000` y `20261229121000` al destino junto con las demás migraciones; correr `scripts/importar-gastos-fijos.mjs` contra la planilla, revisar el cuadre con el responsable y ejecutar el SQL resultante como dueño de la migración; recién entonces poner `GASTO_FIJO_FUENTE=supabase` en Netlify.
```

En el plan de conexión a producción, en la sección 3, agrega una línea que diga que las migraciones del módulo pasan de 19 a 21 y que la importación de gastos fijos va después de aplicarlas.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md docs/superpowers/plans/2026-12-22-gestion-locales-conexion-a-produccion.md
git commit -m "docs: pasos pendientes de gastos fijos para producción"
```
