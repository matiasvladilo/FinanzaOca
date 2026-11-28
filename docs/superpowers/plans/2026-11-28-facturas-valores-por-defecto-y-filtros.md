# Facturas: valores por defecto, aviso de mes y filtros — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Precargar los valores que siempre son iguales al registrar una factura, avisar cuando el vencimiento cae fuera del mes en curso, y permitir filtrar el listado por fecha, número y monto desde el servidor.

**Architecture:** La validación de los filtros vive en un módulo propio y puro (`invoice-filters.ts`), separado de la ruta, para poder probarla sin el relay. El armado de la consulta se extrae de `list()` a una función pura (`invoiceListQuery`) por el mismo motivo. La interfaz solo agrega controles y pasa parámetros; no filtra nada por su cuenta.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest, Testing Library, PostgREST vía el relay de staging.

## Global Constraints

- Trabajar en el worktree `.worktrees/gestion-locales`, rama `codex/gestion-locales`.
- Todos los comandos pasan por el guard de entorno: `node scripts/run-gestion-locales-isolated.mjs -- <comando>`.
- No se toca el cierre de períodos, ni sus tablas, funciones o interfaz.
- No se toca el filtro por sucursal existente ni la derivación de sucursal por sesión.
- No se crean migraciones: ningún cambio de este plan toca el esquema.
- Las facturas `INGRESO` ya registradas se siguen leyendo y sumando igual.
- Spec de referencia: `docs/superpowers/specs/2026-11-27-facturas-valores-por-defecto-y-filtros-design.md`.

## Estructura de archivos

- Create: `src/lib/gestion-locales/invoice-filters.ts` — tipo `InvoiceFilters` y `parseInvoiceFilters`, que valida los parámetros crudos de la consulta.
- Create: `src/lib/gestion-locales/invoice-filters.test.ts` — pruebas del parser.
- Modify: `src/lib/gestion-locales/invoice-input.ts` — `tipo` pasa a `GASTO` cuando no viene.
- Modify: `src/lib/gestion-locales/invoice-store.ts` — extraer `invoiceListQuery` y aceptar filtros.
- Modify: `src/app/api/gestion-locales/facturas/route.ts` — usar el parser y pasar los filtros.
- Modify: `src/app/registros/facturas/InvoiceFields.tsx` — sacar Tipo, precargar la fecha de ingreso.
- Modify: `src/app/registros/facturas/InvoiceForm.tsx` — confirmación de mes fuera de rango.
- Modify: `src/app/registros/facturas/InvoiceHistory.tsx` — panel de filtros.
- Modify: `src/lib/gestion-locales/invoice-input.test.ts`, `src/app/api/gestion-locales/facturas/route.test.ts`, `src/app/registros/facturas/FacturasWorkspace.test.tsx` — cobertura.

---

### Task 1: El tipo siempre es GASTO

**Files:**
- Modify: `src/lib/gestion-locales/invoice-input.ts:41,51,81,87`
- Modify: `src/app/registros/facturas/InvoiceFields.tsx:63-67`
- Test: `src/lib/gestion-locales/invoice-input.test.ts`

**Interfaces:**
- Consumes: nada de tareas anteriores.
- Produces: `validateInvoiceInput` sigue devolviendo `InvoiceDraft` con `tipo: 'INGRESO' | 'GASTO'`. Cuando `input.tipo` está ausente, vacío o no es string, el resultado es `tipo: 'GASTO'`. Un `tipo` presente y válido se respeta (lo usan las correcciones).

- [ ] **Step 1: Escribir las pruebas que fallan**

Agregar a `src/lib/gestion-locales/invoice-input.test.ts`:

```ts
test('sin tipo, la factura se registra como gasto', () => {
  const result = validateInvoiceInput({
    fecha: '2026-11-28', fechaEmision: '2026-11-30',
    proveedor: 'Proveedor', totalFactura: 1000,
  });
  assert(result.ok);
  expect(result.invoice.tipo).toBe('GASTO');
});

test('un tipo explícito se respeta, para no reescribir correcciones', () => {
  const result = validateInvoiceInput({
    fecha: '2026-11-28', fechaEmision: '2026-11-30',
    proveedor: 'Proveedor', totalFactura: 1000, tipo: 'INGRESO',
  });
  assert(result.ok);
  expect(result.invoice.tipo).toBe('INGRESO');
});

test('un tipo presente pero inválido sigue siendo un error', () => {
  const result = validateInvoiceInput({
    fecha: '2026-11-28', fechaEmision: '2026-11-30',
    proveedor: 'Proveedor', totalFactura: 1000, tipo: 'OTRO',
  });
  expect(result.ok).toBe(false);
});
```

Si el archivo no importa `assert` de Vitest, usar `if (!result.ok) throw new Error('esperaba ok');` antes de leer `result.invoice`, siguiendo el estilo del resto del archivo.

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/invoice-input.test.ts`
Expected: FAIL — la primera prueba falla porque hoy `tipo` ausente produce `errors.tipo`.

- [ ] **Step 3: Tratar el tipo ausente como GASTO**

En `src/lib/gestion-locales/invoice-input.ts`, reemplazar la línea 41:

```ts
const rawTipo = fields.tipo;
// Toda factura es un gasto: el lado inverso se representa con un traspaso
// financiero. Se acepta un tipo explícito para no reescribir las facturas
// INGRESO históricas cuando se las corrige.
const tipo = rawTipo === undefined || rawTipo === null || rawTipo === ''
  ? 'GASTO'
  : (typeof rawTipo === 'string' ? rawTipo.trim().toUpperCase() : null);
```

El resto de las comprobaciones de `tipo` (líneas 51 y 81) quedan igual: siguen rechazando un valor presente que no sea `INGRESO` ni `GASTO`.

- [ ] **Step 4: Sacar el campo del formulario**

En `src/app/registros/facturas/InvoiceFields.tsx`, borrar el bloque completo:

```tsx
<Field name="tipo" label="Tipo" errors={errors} initialValue={invoice?.tipo} required>
  <option value="" disabled>Elige un tipo</option>
  <option value="GASTO">Gasto</option>
  <option value="INGRESO">Ingreso</option>
</Field>
```

No se agrega ningún campo oculto: el servidor pone `GASTO` por ausencia.

- [ ] **Step 5: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/invoice-input.test.ts src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: PASS. Si alguna prueba de `FacturasWorkspace` seleccionaba el campo Tipo, borrar esa interacción: el campo ya no existe.

- [ ] **Step 6: Commit**

```bash
git add src/lib/gestion-locales/invoice-input.ts src/lib/gestion-locales/invoice-input.test.ts src/app/registros/facturas/InvoiceFields.tsx src/app/registros/facturas/FacturasWorkspace.test.tsx
git commit -m "feat: register every invoice as an expense without asking"
```

---

### Task 2: La fecha de ingreso arranca en hoy

**Files:**
- Modify: `src/app/registros/facturas/InvoiceFields.tsx:61`
- Test: `src/app/registros/facturas/FacturasWorkspace.test.tsx`

**Interfaces:**
- Consumes: `Field` de `InvoiceFields.tsx`, con su prop `initialValue`.
- Produces: el input `fecha` del formulario de alta trae la fecha local de hoy en formato `YYYY-MM-DD`. En el formulario de corrección sigue trayendo la fecha de la factura.

- [ ] **Step 1: Escribir la prueba que falla**

Agregar a `src/app/registros/facturas/FacturasWorkspace.test.tsx`:

```tsx
test('la fecha de ingreso viene precargada con hoy', () => {
  vi.setSystemTime(new Date('2026-11-28T15:00:00'));
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  expect(screen.getByLabelText('Fecha de ingreso')).toHaveValue('2026-11-28');
});
```

Usar el mismo `render` y el mismo `scope` que ya usan las otras pruebas del archivo. Si el archivo no activa temporizadores falsos, agregar `vi.useFakeTimers()` en el `beforeEach` y `vi.useRealTimers()` en el `afterEach`.

- [ ] **Step 2: Correr la prueba y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: FAIL — el input llega vacío (`''`).

- [ ] **Step 3: Precargar la fecha local**

En `src/app/registros/facturas/InvoiceFields.tsx`, agregar arriba del componente `InvoiceFields`:

```ts
/** Fecha local en YYYY-MM-DD. No se usa toISOString: devuelve UTC y en Chile
 *  adelanta un día desde las 21:00. */
function hoyLocal() {
  const now = new Date();
  const mes = String(now.getMonth() + 1).padStart(2, '0');
  const dia = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${mes}-${dia}`;
}
```

Y cambiar el campo `fecha`:

```tsx
<Field name="fecha" label="Fecha de ingreso" type="date" errors={errors} initialValue={invoice?.fecha ?? hoyLocal()} required
  hint="Cuando llega el producto." />
```

- [ ] **Step 4: Correr la prueba y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/registros/facturas/InvoiceFields.tsx src/app/registros/facturas/FacturasWorkspace.test.tsx
git commit -m "feat: default the entry date to today"
```

---

### Task 3: Aviso cuando el vencimiento cae fuera del mes en curso

**Files:**
- Modify: `src/app/registros/facturas/InvoiceForm.tsx:16-18,28-31,33-48`
- Test: `src/app/registros/facturas/FacturasWorkspace.test.tsx`

**Interfaces:**
- Consumes: `validateInvoiceInput` (Task 1), que ya acepta la ausencia de `tipo`.
- Produces: nada que consuman tareas posteriores.

- [ ] **Step 1: Escribir las pruebas que fallan**

Agregar a `src/app/registros/facturas/FacturasWorkspace.test.tsx`:

```tsx
test('un vencimiento de otro mes pide confirmación antes de guardar', async () => {
  vi.setSystemTime(new Date('2026-11-28T15:00:00'));
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await user.type(screen.getByLabelText('Fecha de vencimiento'), '2026-10-15');
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Proveedor');
  await user.type(screen.getByLabelText('Total factura (CLP)'), '1000');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(await screen.findByText(/octubre/i)).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Confirmar y guardar' }));
  expect(fetchMock).toHaveBeenCalledOnce();
});

test('un vencimiento del mes en curso guarda al primer intento', async () => {
  vi.setSystemTime(new Date('2026-11-28T15:00:00'));
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await user.type(screen.getByLabelText('Fecha de vencimiento'), '2026-11-30');
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Proveedor');
  await user.type(screen.getByLabelText('Total factura (CLP)'), '1000');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(fetchMock).toHaveBeenCalledOnce();
});
```

Reutilizar el doble de `fetch` que ya usa el archivo; si no existe uno con ese nombre, declararlo como `const fetchMock = vi.fn()` y pasarlo con `vi.stubGlobal('fetch', fetchMock)` en el `beforeEach`, devolviendo `{ ok: true, json: async () => ({ factura: { sucursal: 'bilbao' } }) }`.

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: FAIL — hoy el primer clic ya envía, así que `fetchMock` se llama antes de tiempo y no existe el botón «Confirmar y guardar».

- [ ] **Step 3: Agregar el estado de confirmación**

En `src/app/registros/facturas/InvoiceForm.tsx`, junto a los otros `useState`:

```ts
const [outOfMonth, setOutOfMonth] = useState<string | null>(null);
```

Y arriba del componente:

```ts
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Devuelve el aviso si el vencimiento no cae en el mes calendario actual. */
function avisoFueraDeMes(fechaEmision: string) {
  const now = new Date();
  const [anio, mes] = fechaEmision.split('-').map(Number);
  if (anio === now.getFullYear() && mes === now.getMonth() + 1) return null;
  return `Esta factura vence en ${MESES[mes - 1]} de ${anio} y estamos en ${MESES[now.getMonth()]} de ${now.getFullYear()}.`;
}
```

- [ ] **Step 4: Frenar el primer envío**

En `handleSubmit`, después del bloque que corta por `fieldErrors` (línea 45-48) y antes de `submitting.current = true`:

```ts
const aviso = typeof values.fechaEmision === 'string' ? avisoFueraDeMes(values.fechaEmision) : null;
if (aviso && outOfMonth !== aviso) {
  setOutOfMonth(aviso);
  return;
}
```

En `handleChange`, para que una confirmación no quede pegada de un intento anterior:

```ts
function handleChange() {
  requestId.current = null;
  setFeedback(null);
  setOutOfMonth(null);
}
```

Tras un guardado exitoso, junto a `setPaymentMethod('')`, agregar `setOutOfMonth(null);`.

- [ ] **Step 5: Mostrar el aviso y cambiar el botón**

En el bloque de feedback, antes del párrafo de error:

```tsx
{outOfMonth && (
  <p role="alert" className={errorClass}>
    <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    {outOfMonth} Revisá la fecha o confirmá para guardarla igual.
  </p>
)}
```

Y en el texto del botón, reemplazar `{saving ? 'Guardando…' : 'Guardar factura'}` por:

```tsx
{saving ? 'Guardando…' : outOfMonth ? 'Confirmar y guardar' : 'Guardar factura'}
```

- [ ] **Step 6: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: PASS, las dos nuevas y las que ya estaban.

- [ ] **Step 7: Commit**

```bash
git add src/app/registros/facturas/InvoiceForm.tsx src/app/registros/facturas/FacturasWorkspace.test.tsx
git commit -m "feat: confirm invoices dated outside the current month"
```

---

### Task 4: Validar los filtros de la consulta

**Files:**
- Create: `src/lib/gestion-locales/invoice-filters.ts`
- Test: `src/lib/gestion-locales/invoice-filters.test.ts`

**Interfaces:**
- Consumes: `isCalendarDate` de `src/lib/gestion-locales/invoice-input.ts`.
- Produces:
  - `export type InvoiceDateField = 'vencimiento' | 'ingreso'`
  - `export type InvoiceFilters = { dateField: InvoiceDateField; desde: string | null; hasta: string | null; numero: string | null; monto: number | null }`
  - `export function parseInvoiceFilters(params: URLSearchParams): InvoiceFilters | null` — devuelve `null` ante cualquier valor inválido. Sin filtros devuelve `{ dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null }`.
  - `export const INVOICE_NUMERO_PATTERN` y `export const MAX_INVOICE_MONTO`.

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `src/lib/gestion-locales/invoice-filters.test.ts`:

```ts
import { describe, expect, test } from 'vitest';
import { parseInvoiceFilters } from './invoice-filters';

function parse(query: string) {
  return parseInvoiceFilters(new URLSearchParams(query));
}

describe('parseInvoiceFilters', () => {
  test('sin parámetros devuelve filtros vacíos sobre el vencimiento', () => {
    expect(parse('')).toEqual({
      dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null,
    });
  });

  test('acepta un rango completo sobre la fecha de ingreso', () => {
    expect(parse('campoFecha=ingreso&desde=2026-10-01&hasta=2026-10-31')).toMatchObject({
      dateField: 'ingreso', desde: '2026-10-01', hasta: '2026-10-31',
    });
  });

  test('acepta un solo extremo del rango', () => {
    expect(parse('desde=2026-10-01')).toMatchObject({ desde: '2026-10-01', hasta: null });
    expect(parse('hasta=2026-10-31')).toMatchObject({ desde: null, hasta: '2026-10-31' });
  });

  test('rechaza un rango invertido', () => {
    expect(parse('desde=2026-10-31&hasta=2026-10-01')).toBeNull();
  });

  test('rechaza fechas que no existen en el calendario', () => {
    expect(parse('desde=2026-02-30')).toBeNull();
    expect(parse('desde=ayer')).toBeNull();
  });

  test('rechaza un campo de fecha desconocido', () => {
    expect(parse('campoFecha=creacion')).toBeNull();
  });

  test('acepta un número de factura con los caracteres de un folio', () => {
    expect(parse('numero=A-123/4.5')).toMatchObject({ numero: 'A-123/4.5' });
  });

  test('rechaza comodines y comas en el número de factura', () => {
    for (const valor of ['%', '_', '*', 'A,B', 'A%B', "A'B"]) {
      expect(parse('numero=' + encodeURIComponent(valor))).toBeNull();
    }
  });

  test('rechaza un número de factura de más de 100 caracteres', () => {
    expect(parse('numero=' + 'A'.repeat(101))).toBeNull();
    expect(parse('numero=' + 'A'.repeat(100))).toMatchObject({ numero: 'A'.repeat(100) });
  });

  test('acepta un monto entero positivo', () => {
    expect(parse('monto=450000')).toMatchObject({ monto: 450000 });
  });

  test('rechaza montos fuera del rango de la columna', () => {
    for (const valor of ['0', '-1', '1.5', 'mil', '9007199254740992']) {
      expect(parse('monto=' + encodeURIComponent(valor))).toBeNull();
    }
  });

  test('ignora los filtros vacíos en vez de rechazarlos', () => {
    expect(parse('numero=&monto=&desde=')).toMatchObject({ numero: null, monto: null, desde: null });
  });
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/invoice-filters.test.ts`
Expected: FAIL con `Failed to resolve import "./invoice-filters"`.

- [ ] **Step 3: Implementar el parser**

Create `src/lib/gestion-locales/invoice-filters.ts`:

```ts
import { isCalendarDate } from './invoice-input';

export type InvoiceDateField = 'vencimiento' | 'ingreso';

export type InvoiceFilters = {
  dateField: InvoiceDateField;
  desde: string | null;
  hasta: string | null;
  numero: string | null;
  monto: number | null;
};

/** Los folios reales son alfanuméricos con separadores. Se dejan fuera los
 *  comodines (% _ *) y la coma, que PostgREST lee como sintaxis de consulta:
 *  es más simple y más seguro que escaparlos. */
export const INVOICE_NUMERO_PATTERN = /^[A-Za-z0-9./-]{1,100}$/;
/** Mismo techo que el CHECK de total_factura. */
export const MAX_INVOICE_MONTO = 9007199254740991;

function optional(params: URLSearchParams, key: string) {
  const value = params.get(key);
  return value === null || value.trim() === '' ? null : value.trim();
}

export function parseInvoiceFilters(params: URLSearchParams): InvoiceFilters | null {
  const rawField = optional(params, 'campoFecha') ?? 'vencimiento';
  if (rawField !== 'vencimiento' && rawField !== 'ingreso') return null;

  const desde = optional(params, 'desde');
  const hasta = optional(params, 'hasta');
  if (desde !== null && !isCalendarDate(desde)) return null;
  if (hasta !== null && !isCalendarDate(hasta)) return null;
  if (desde !== null && hasta !== null && desde > hasta) return null;

  const numero = optional(params, 'numero');
  if (numero !== null && !INVOICE_NUMERO_PATTERN.test(numero)) return null;

  const rawMonto = optional(params, 'monto');
  let monto: number | null = null;
  if (rawMonto !== null) {
    if (!/^[1-9][0-9]{0,15}$/.test(rawMonto)) return null;
    monto = Number(rawMonto);
    if (!Number.isSafeInteger(monto) || monto > MAX_INVOICE_MONTO) return null;
  }

  return { dateField: rawField, desde, hasta, numero, monto };
}
```

- [ ] **Step 4: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/invoice-filters.test.ts`
Expected: PASS, 12 pruebas.

- [ ] **Step 5: Commit**

```bash
git add src/lib/gestion-locales/invoice-filters.ts src/lib/gestion-locales/invoice-filters.test.ts
git commit -m "feat: validate the invoice list filters"
```

---

### Task 5: Llevar los filtros a la consulta

**Files:**
- Modify: `src/lib/gestion-locales/invoice-contract.ts` — mover acá la lista de columnas.
- Modify: `src/lib/gestion-locales/invoice-filters.ts` — agregar `invoiceListQuery`.
- Modify: `src/lib/gestion-locales/invoice-store.ts:12-18,68-80`
- Test: `src/lib/gestion-locales/invoice-filters.test.ts`

**Por qué acá y no en el store:** `invoice-store.ts` empieza con `import 'server-only'`, que lanza excepción al importarse fuera de un entorno de servidor. Ningún test lo importa de verdad: el único que lo menciona lo reemplaza con `vi.mock`. Si `invoiceListQuery` viviera ahí, la prueba no podría importarla. Por eso la función pura va en `invoice-filters.ts`, que no tiene esa dependencia, y el store la consume.

**Interfaces:**
- Consumes: `InvoiceFilters` de Task 4; `INVOICE_PAGE_SIZE` de `invoice-contract.ts`.
- Produces:
  - `export const INVOICE_COLUMNS: string` en `invoice-contract.ts`, con el mismo contenido que hoy tiene `columns` en el store.
  - `export function invoiceListQuery(branch: string | null, page: number, pending: boolean, expenseOptions: boolean, filters: InvoiceFilters | null): URLSearchParams` en `invoice-filters.ts`.
  - `list()` pasa a recibir un quinto parámetro `filters: InvoiceFilters | null = null`.

- [ ] **Step 1: Escribir las pruebas que fallan**

Agregar a `src/lib/gestion-locales/invoice-filters.test.ts`:

```ts
import { invoiceListQuery, type InvoiceFilters } from './invoice-filters';

const sinFiltros: InvoiceFilters = {
  dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null,
};

describe('invoiceListQuery', () => {
  test('sin filtros mantiene la consulta actual', () => {
    const query = invoiceListQuery('bilbao', 1, false, false, null);
    expect(query.get('branch')).toBe('eq.bilbao');
    expect(query.get('offset')).toBe('0');
    expect(query.get('fecha_emision')).toBeNull();
  });

  test('el rango sobre el vencimiento usa fecha_emision', () => {
    const query = invoiceListQuery(null, 1, false, false,
      { ...sinFiltros, desde: '2026-10-01', hasta: '2026-10-31' });
    expect(query.getAll('fecha_emision')).toEqual(['gte.2026-10-01', 'lte.2026-10-31']);
  });

  test('el rango sobre el ingreso usa fecha', () => {
    const query = invoiceListQuery(null, 1, false, false,
      { ...sinFiltros, dateField: 'ingreso', desde: '2026-10-01' });
    expect(query.getAll('fecha')).toEqual(['gte.2026-10-01']);
    expect(query.get('fecha_emision')).toBeNull();
  });

  test('el número busca por coincidencia parcial y el monto por igualdad', () => {
    const query = invoiceListQuery(null, 1, false, false,
      { ...sinFiltros, numero: 'A-12', monto: 450000 });
    expect(query.get('numero_factura')).toBe('ilike.*A-12*');
    expect(query.get('total_factura')).toBe('eq.450000');
  });

  test('los filtros conviven con la vista de pendientes', () => {
    const query = invoiceListQuery('bilbao', 2, true, false, { ...sinFiltros, monto: 1000 });
    expect(query.get('solicitud')).toBe('not.is.null');
    expect(query.get('total_factura')).toBe('eq.1000');
    expect(query.get('offset')).toBe('50');
  });
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/invoice-filters.test.ts`
Expected: FAIL — `invoiceListQuery` no está exportada.

- [ ] **Step 3: Mover la lista de columnas al contrato**

En `src/lib/gestion-locales/invoice-contract.ts`, agregar:

```ts
export const INVOICE_COLUMNS = [
  'id', 'sucursal:branch', 'fecha', 'fechaEmision:fecha_emision', 'tipo', 'proveedor',
  'totalFactura:total_factura', 'mes', 'estado', 'subtipo', 'numeroCheque:numero_cheque',
  'medioPago:medio_pago', 'informacionPago:informacion_pago', 'numeroFactura:numero_factura',
  'creadoPor:created_by', 'creadoEn:created_at', 'solicitud', 'revision',
].join(',');
```

En `src/lib/gestion-locales/invoice-store.ts`, borrar el `const columns = [...]` de las líneas 12-18, importar `INVOICE_COLUMNS` desde `./invoice-contract` y reemplazar los tres usos de `columns` por `INVOICE_COLUMNS`.

- [ ] **Step 4: Agregar la función pura a invoice-filters**

En `src/lib/gestion-locales/invoice-filters.ts`, agregar el import y la función:

```ts
import { INVOICE_COLUMNS, INVOICE_PAGE_SIZE } from './invoice-contract';

/** Vive acá y no en invoice-store porque ese módulo importa 'server-only',
 *  que lanza excepción al importarse desde una prueba. */
export function invoiceListQuery(
  branch: string | null, page: number, pending: boolean,
  expenseOptions: boolean, filters: InvoiceFilters | null,
): URLSearchParams {
  const query = new URLSearchParams({
    select: INVOICE_COLUMNS, order: 'fecha_emision.desc,created_at.desc,id.desc',
    limit: String(INVOICE_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_PAGE_SIZE),
  });
  if (branch) query.set('branch', 'eq.' + branch);
  if (pending) query.set('solicitud', 'not.is.null');
  if (expenseOptions) {
    query.set('tipo', 'eq.GASTO');
    query.set('estado', 'eq.registrada');
  }
  if (filters) {
    const columna = filters.dateField === 'ingreso' ? 'fecha' : 'fecha_emision';
    if (filters.desde) query.append(columna, 'gte.' + filters.desde);
    if (filters.hasta) query.append(columna, 'lte.' + filters.hasta);
    if (filters.numero) query.set('numero_factura', `ilike.*${filters.numero}*`);
    if (filters.monto !== null) query.set('total_factura', 'eq.' + filters.monto);
  }
  return query;
}
```

- [ ] **Step 5: Que el store use la función**

En `src/lib/gestion-locales/invoice-store.ts`, importar `invoiceListQuery` y el tipo:

```ts
import { invoiceListQuery, type InvoiceFilters } from './invoice-filters';
```

Y reemplazar el cuerpo de `list` por:

```ts
    list(branch: RecordsBranch | null, page: number, pending: boolean, expenseOptions = false,
      filters: InvoiceFilters | null = null) {
      return readRows<InvoiceRecord>('', invoiceListQuery(branch, page, pending, expenseOptions, filters));
    },
```

- [ ] **Step 6: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/invoice-filters.test.ts`
Expected: PASS, 17 pruebas en total entre las dos suites del archivo.

- [ ] **Step 7: Commit**

```bash
git add src/lib/gestion-locales/invoice-contract.ts src/lib/gestion-locales/invoice-filters.ts src/lib/gestion-locales/invoice-store.ts src/lib/gestion-locales/invoice-filters.test.ts
git commit -m "feat: apply the list filters to the invoice query"
```

---

### Task 6: La ruta acepta y valida los filtros

**Files:**
- Modify: `src/app/api/gestion-locales/facturas/route.ts:56-68,78`
- Test: `src/app/api/gestion-locales/facturas/route.test.ts`

**Interfaces:**
- Consumes: `parseInvoiceFilters` (Task 4) y la firma nueva de `store.list` (Task 5).
- Produces: `GET /api/gestion-locales/facturas` acepta `campoFecha`, `desde`, `hasta`, `numero` y `monto`. Responde `400` con `{ message: 'Revisa los filtros de la consulta.' }` ante cualquier valor inválido.

- [ ] **Step 1: Escribir las pruebas que fallan**

Agregar a `src/app/api/gestion-locales/facturas/route.test.ts`. El archivo ya tiene lo necesario: el doble del store se llama `list` (desestructurado de `vi.hoisted`) y el ayudante es `request(user, query, body, method)`, que **por defecto usa POST**, así que hay que pedir `'GET'` explícitamente. Los usuarios `admin` y `bilbao` también ya están declarados.

```ts
test('rechaza filtros malformados sin tocar el store', async () => {
  for (const query of ['?monto=0', '?numero=%25', '?desde=2026-02-30', '?campoFecha=creacion',
    '?desde=2026-10-31&hasta=2026-10-01']) {
    const response = await GET(await request(bilbao, query, undefined, 'GET'));
    expect(response.status).toBe(400);
  }
  expect(list).not.toHaveBeenCalled();
});

test('pasa los filtros válidos al store', async () => {
  list.mockResolvedValue([]);
  const response = await GET(await request(
    bilbao, '?numero=A-12&monto=450000&campoFecha=ingreso&desde=2026-10-01', undefined, 'GET'));
  expect(response.status).toBe(200);
  expect(list).toHaveBeenCalledWith('bilbao', 1, false, false, {
    dateField: 'ingreso', desde: '2026-10-01', hasta: null, numero: 'A-12', monto: 450000,
  });
});

test('un perfil local no puede leer otra sucursal aunque mande filtros', async () => {
  const response = await GET(await request(bilbao, '?sucursal=la-reina&monto=1000', undefined, 'GET'));
  expect(response.status).toBe(403);
  expect(list).not.toHaveBeenCalled();
});
```

Si el archivo limpia los dobles entre pruebas, la tercera prueba no necesita nada más; si no, agregar `list.mockClear()` al inicio de cada una.

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/facturas/route.test.ts`
Expected: FAIL — hoy los filtros se ignoran, así que la primera prueba devuelve 200 y la segunda llama a `list` con cuatro argumentos.

- [ ] **Step 3: Validar y pasar los filtros**

En `src/app/api/gestion-locales/facturas/route.ts`, agregar el import:

```ts
import { parseInvoiceFilters } from '@/lib/gestion-locales/invoice-filters';
```

Después del bloque que valida `branch` (línea 68), agregar:

```ts
  const filters = parseInvoiceFilters(params);
  if (!filters) return reply({ message: 'Revisa los filtros de la consulta.' }, 400);
```

Y cambiar la llamada de la línea 78:

```ts
    const facturas = await store.list(branch.branch, Number(page), pending === '1', false, filters);
```

- [ ] **Step 4: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/facturas/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/gestion-locales/facturas/route.ts src/app/api/gestion-locales/facturas/route.test.ts
git commit -m "feat: accept the invoice list filters in the API"
```

---

### Task 7: El panel de filtros en el listado

**Files:**
- Modify: `src/app/registros/facturas/InvoiceHistory.tsx:101-115,150-180`
- Test: `src/app/registros/facturas/FacturasWorkspace.test.tsx`

**Interfaces:**
- Consumes: los parámetros que acepta la ruta tras Task 6.
- Produces: nada que consuman tareas posteriores.

- [ ] **Step 1: Escribir la prueba que falla**

Agregar a `src/app/registros/facturas/FacturasWorkspace.test.tsx`:

```tsx
test('los filtros viajan en la consulta y vuelven a la primera página', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await user.type(screen.getByLabelText('N.º de factura'), 'A-12');
  await user.type(screen.getByLabelText('Monto exacto'), '450000');
  await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }));

  const urls = fetchMock.mock.calls.map(([url]: [string]) => String(url));
  const last = urls[urls.length - 1];
  expect(last).toContain('numero=A-12');
  expect(last).toContain('monto=450000');
  expect(last).not.toContain('pagina=');
});
```

- [ ] **Step 2: Correr la prueba y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: FAIL — no existen los campos «N.º de factura» ni «Monto exacto».

- [ ] **Step 3: Agregar el estado de los filtros**

En `src/app/registros/facturas/InvoiceHistory.tsx`, junto a los otros `useState`:

```ts
const [form, setForm] = useState({ campoFecha: 'vencimiento', desde: '', hasta: '', numero: '', monto: '' });
const [applied, setApplied] = useState(form);
```

Y en el armado de `params`, después de la línea de `sucursal`:

```ts
if (applied.desde || applied.hasta) params.set('campoFecha', applied.campoFecha);
if (applied.desde) params.set('desde', applied.desde);
if (applied.hasta) params.set('hasta', applied.hasta);
if (applied.numero) params.set('numero', applied.numero);
if (applied.monto) params.set('monto', applied.monto);
```

Como `applied` entra en `query`, y `query` entra en `key`, el efecto de carga ya existente se vuelve a disparar solo: no hace falta tocarlo.

- [ ] **Step 4: Agregar los controles**

Debajo del bloque del filtro de sucursal, dentro de la cabecera de la sección:

```tsx
<form
  className="flex w-full flex-wrap items-end gap-3"
  onSubmit={(event) => {
    event.preventDefault();
    setApplied(form);
    setPage(1);
    setResult(null);
    setSelected(null);
    setConfirmation('');
  }}
>
  <div>
    <label htmlFor="invoice-date-field" className="mb-1 block text-[13px] font-semibold">Fecha</label>
    <select id="invoice-date-field" className={controlClass} value={form.campoFecha}
      onChange={(event) => setForm({ ...form, campoFecha: event.target.value })}>
      <option value="vencimiento">Vencimiento</option>
      <option value="ingreso">Ingreso</option>
    </select>
  </div>
  <div>
    <label htmlFor="invoice-desde" className="mb-1 block text-[13px] font-semibold">Desde</label>
    <input id="invoice-desde" type="date" className={controlClass} value={form.desde}
      onChange={(event) => setForm({ ...form, desde: event.target.value })} />
  </div>
  <div>
    <label htmlFor="invoice-hasta" className="mb-1 block text-[13px] font-semibold">Hasta</label>
    <input id="invoice-hasta" type="date" className={controlClass} value={form.hasta}
      onChange={(event) => setForm({ ...form, hasta: event.target.value })} />
  </div>
  <div>
    <label htmlFor="invoice-numero" className="mb-1 block text-[13px] font-semibold">N.º de factura</label>
    <input id="invoice-numero" className={controlClass} maxLength={100} value={form.numero}
      onChange={(event) => setForm({ ...form, numero: event.target.value })} />
  </div>
  <div>
    <label htmlFor="invoice-monto" className="mb-1 block text-[13px] font-semibold">Monto exacto</label>
    <input id="invoice-monto" type="number" min={1} step={1} inputMode="numeric" className={controlClass}
      value={form.monto} onChange={(event) => setForm({ ...form, monto: event.target.value })} />
  </div>
  <button type="submit"
    className={`min-h-11 cursor-pointer rounded-xl bg-[var(--brand-navy)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-navy-dark)] ${focusClass}`}>
    Aplicar filtros
  </button>
</form>
```

- [ ] **Step 5: Correr la prueba y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/app/registros/facturas/InvoiceHistory.tsx src/app/registros/facturas/FacturasWorkspace.test.tsx
git commit -m "feat: filter the invoice list by date, number and amount"
```

---

### Task 8: Verificación completa

**Files:**
- Verify: todo el worktree.

- [ ] **Step 1: Suite completa**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npm test`
Expected: exit `0`. La línea base previa a este plan es 285 pruebas pasando y 5 omitidas; ahora deben pasar 285 más las agregadas acá, sin fallos.

- [ ] **Step 2: Pruebas de los scripts del guard**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/run-gestion-locales-isolated.test.mjs scripts/run-gestion-locales-preview.test.mjs`
Expected: 47 pruebas pasando.

- [ ] **Step 3: Tipos**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node node_modules/typescript/bin/tsc --noEmit --incremental false`
Expected: exit `0`, sin ninguna línea `error TS`.

- [ ] **Step 4: Linter dirigido**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node node_modules/eslint/bin/eslint.js src/lib/gestion-locales/invoice-filters.ts src/lib/gestion-locales/invoice-store.ts src/lib/gestion-locales/invoice-input.ts src/app/api/gestion-locales/facturas/route.ts src/app/registros/facturas/InvoiceFields.tsx src/app/registros/facturas/InvoiceForm.tsx src/app/registros/facturas/InvoiceHistory.tsx`
Expected: exit `0`. El lint global tiene 76 errores heredados; por la excepción aprobada solo se exige que los archivos modificados estén limpios.

- [ ] **Step 5: Comprobación en el navegador**

Levantar la vista de staging y entrar a `http://127.0.0.1:3100/registros`:

```bash
node scripts/run-gestion-locales-isolated.mjs -- node scripts/run-gestion-locales-preview.mjs
```

Verificar a mano: la fecha de ingreso trae hoy; no existe el campo Tipo; una factura con vencimiento de otro mes pide confirmación; los filtros de número y monto devuelven resultados y la paginación vuelve a la página 1.

- [ ] **Step 6: Actualizar el estado del entorno**

En `docs/gestion-locales-environment-status.md`, agregar bajo «Qué sigue» una línea marcada registrando los valores por defecto, el aviso de mes y los filtros del listado.

- [ ] **Step 7: Commit final**

```bash
git add docs/gestion-locales-environment-status.md
git commit -m "docs: record the invoice defaults and list filters"
```
