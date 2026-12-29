# Catálogos de Gestión de Locales — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que proveedor, tipo de merma, persona de retiro y producto de merma se elijan de una lista compartida en vez de escribirse a mano, con altas que un administrador aprueba o fusiona.

**Architecture:** Una tabla `gestion_locales_catalogos` con una columna que discrimina cuál de los cuatro catálogos es, consultiva: los registros siguen guardando texto y no se toca ninguna tabla existente. El SQL se prueba con PGlite cargando las migraciones reales, como ya hacen las suites de base del módulo.

**Tech Stack:** PostgreSQL vía Supabase, PGlite para probar el SQL, Next.js 16, React 19, Vitest, Testing Library.

## Global Constraints

- Worktree `.worktrees/gestion-locales`, rama `codex/gestion-locales`.
- Todo comando pasa por el guard: `node scripts/run-gestion-locales-isolated.mjs -- <comando>`.
- No se modifican las tablas `gestion_locales_facturas` ni `gestion_locales_mermas`, ni sus RPC.
- No se tocan el cierre de períodos ni el alcance por sucursal de los registros.
- Fusionar **no** reescribe registros ya guardados.
- La migración nueva se agrega sin editar ninguna de las diez existentes.
- Spec: `docs/superpowers/specs/2026-11-28-catalogos-gestion-locales-design.md`.

## Estructura de archivos

- Create: `supabase/migrations/20261128120000_gestion_locales_catalogos.sql` — tabla, eventos, RLS, funciones.
- Create: `src/lib/gestion-locales/catalogos-database.test.ts` — pruebas del SQL con PGlite.
- Create: `src/lib/gestion-locales/catalogo-contract.ts` — nombres de catálogo, límites y tipos compartidos.
- Create: `src/lib/gestion-locales/catalogo-input.ts` — validación del valor y de la acción.
- Create: `src/lib/gestion-locales/catalogo-input.test.ts`
- Create: `src/lib/gestion-locales/catalogo-store.ts` — acceso vía relay.
- Create: `src/app/api/gestion-locales/catalogos/route.ts`
- Create: `src/app/api/gestion-locales/catalogos/route.test.ts`
- Create: `src/app/registros/CatalogoSelect.tsx` — selector con búsqueda y alta.
- Create: `src/app/registros/catalogos/CatalogosPanel.tsx` — revisión para administradores.
- Create: `src/app/registros/catalogos/CatalogosPanel.test.tsx`
- Create: `scripts/extraer-catalogos.mjs` — extracción revisable desde las planillas.
- Create: `scripts/extraer-catalogos.test.mjs`
- Modify: `scripts/run-gestion-locales-preview.mjs` — rutas del relay.
- Modify: `src/app/registros/facturas/InvoiceFields.tsx` — proveedor por selector.
- Modify: `src/app/registros/merma/MermaForm.tsx` — tipo, producto y persona por selector.
- Modify: `src/middleware.ts` — la API de catálogos entra en `RECORD_APIS`.

---

### Task 1: La tabla y sus reglas

**Files:**
- Create: `supabase/migrations/20261128120000_gestion_locales_catalogos.sql`
- Test: `src/lib/gestion-locales/catalogos-database.test.ts`

**Interfaces:**
- Consumes: `gestion_locales_private.factura_claims()`, ya definida en la migración de facturas.
- Produces:
  - Tabla `public.gestion_locales_catalogos` y `public.gestion_locales_catalogo_events`.
  - `public.gestion_locales_catalogo_crear(p_catalogo text, p_valor text) RETURNS uuid`
  - `public.gestion_locales_catalogo_resolver(p_id uuid, p_estado text, p_destino uuid, p_motivo text) RETURNS void`

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `src/lib/gestion-locales/catalogos-database.test.ts`:

```ts
// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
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
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    if (file.endsWith('.sql')) await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 30000);

afterAll(async () => { await db?.close(); });

type Claims = object | null;

function asRole<T>(claims: Claims, query: (tx: Transaction) => Promise<T>, role = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

function crear(claims: Claims, catalogo: string, valor: string) {
  return asRole(claims, (tx) => tx.query<{ id: string }>(
    'SELECT public.gestion_locales_catalogo_crear($1, $2) AS id', [catalogo, valor]));
}

function resolver(claims: Claims, id: string, estado: string, destino: string | null, motivo: string) {
  return asRole(claims, (tx) => tx.query(
    'SELECT public.gestion_locales_catalogo_resolver($1, $2, $3, $4)', [id, estado, destino, motivo]));
}

test('un local crea una entrada y nace pendiente con su autor', async () => {
  const { rows } = await crear(bilbao, 'proveedor', '  Molinos del Sur  ');
  const leido = await asRole(bilbao, (tx) => tx.query<{ valor: string; estado: string; created_by: string }>(
    'SELECT valor, estado, created_by FROM public.gestion_locales_catalogos WHERE id = $1', [rows[0].id]));
  expect(leido.rows[0]).toMatchObject({
    valor: 'Molinos del Sur', estado: 'pendiente', created_by: 'bilbao-prueba',
  });
});

test('no se puede repetir un valor que solo difiere en mayúsculas o espacios', async () => {
  await crear(admin, 'proveedor', 'Coca Cola');
  await expect(crear(admin, 'proveedor', '  coca   cola ')).rejects.toThrow();
});

test('el mismo valor puede existir en dos catálogos distintos', async () => {
  await crear(admin, 'tipo_merma', 'Vencido');
  await expect(crear(admin, 'producto_merma', 'Vencido')).resolves.toBeDefined();
});

test('rechaza un catálogo desconocido y un valor vacío', async () => {
  await expect(crear(admin, 'inventado', 'Algo')).rejects.toThrow();
  await expect(crear(admin, 'proveedor', '   ')).rejects.toThrow();
});

test('un tipo de merma no puede superar los 120 caracteres aunque un proveedor sí', async () => {
  await expect(crear(admin, 'tipo_merma', 'A'.repeat(121))).rejects.toThrow();
  await expect(crear(admin, 'proveedor', 'A'.repeat(200))).resolves.toBeDefined();
});

test('solo un administrador resuelve una entrada', async () => {
  const { rows } = await crear(bilbao, 'proveedor', 'Lácteos del Valle');
  await expect(resolver(bilbao, rows[0].id, 'aprobado', null, 'Correcto')).rejects.toThrow();
  await expect(resolver(admin, rows[0].id, 'aprobado', null, 'Correcto')).resolves.toBeDefined();
});

test('se puede descartar sin fusionar, y fusionar deja la entrada apuntando al destino', async () => {
  const suelta = (await crear(bilbao, 'proveedor', 'asdkjh')).rows[0].id;
  await resolver(admin, suelta, 'descartado', null, 'Texto sin sentido');

  const buena = (await crear(admin, 'proveedor', 'Molinos Patagónicos')).rows[0].id;
  const variante = (await crear(bilbao, 'proveedor', 'molinos patagonicos SA')).rows[0].id;
  await resolver(admin, variante, 'descartado', buena, 'Mismo proveedor');

  const leido = await asRole(admin, (tx) => tx.query<{ estado: string; fusionado_en: string | null }>(
    'SELECT estado, fusionado_en FROM public.gestion_locales_catalogos WHERE id = ANY($1)', [[suelta, variante]]));
  expect(leido.rows).toEqual(expect.arrayContaining([
    { estado: 'descartado', fusionado_en: null },
    { estado: 'descartado', fusionado_en: buena },
  ]));
});

test('fusionar no toca los registros ya guardados', async () => {
  // Es la garantía central del diseño: una fusión de catálogo no es una
  // corrección aprobada de cada factura que usaba ese texto.
  const requestId = '99999999-8888-4777-8666-555555555555';
  await asRole(bilbao, (tx) => tx.query(
    `INSERT INTO public.gestion_locales_facturas
       (branch, fecha, fecha_emision, tipo, proveedor, total_factura, request_id)
     VALUES ('bilbao', '2026-10-05', '2026-10-20', 'GASTO', 'molinos patagonicos SA', 1000, $1)`,
    [requestId]));

  const buena = (await crear(admin, 'proveedor', 'Molinos Patagónicos SpA')).rows[0].id;
  const variante = (await crear(bilbao, 'proveedor', 'molinos patagonicos SA')).rows[0].id;
  await resolver(admin, variante, 'descartado', buena, 'Mismo proveedor');

  const factura = await asRole(bilbao, (tx) => tx.query<{ proveedor: string }>(
    'SELECT proveedor FROM public.gestion_locales_facturas WHERE request_id = $1', [requestId]));
  expect(factura.rows[0].proveedor).toBe('molinos patagonicos SA');
});

test('una entrada no se puede fusionar consigo misma', async () => {
  const { rows } = await crear(admin, 'proveedor', 'Vinos del Maipo');
  await expect(resolver(admin, rows[0].id, 'descartado', rows[0].id, 'Error')).rejects.toThrow();
});

test('fusionar deja constancia en el historial', async () => {
  const destino = (await crear(admin, 'tipo_merma', 'Corporativo')).rows[0].id;
  const origen = (await crear(bilbao, 'tipo_merma', 'corporativos')).rows[0].id;
  await resolver(admin, origen, 'descartado', destino, 'Mismo tipo');
  const eventos = await asRole(admin, (tx) => tx.query<{ actor: string; reason: string }>(
    'SELECT actor, reason FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1', [origen]));
  expect(eventos.rows).toContainEqual({ actor: 'admin-prueba', reason: 'Mismo tipo' });
});

test('el cliente no puede falsificar el autor ni escribir la tabla directo', async () => {
  await expect(asRole(bilbao, (tx) => tx.query(
    "INSERT INTO public.gestion_locales_catalogos (catalogo, valor, created_by) VALUES ('proveedor', 'X', 'otro')",
  ))).rejects.toThrow();
});

test('una sesión sin claims del módulo no lee el catálogo', async () => {
  await expect(asRole(null, (tx) => tx.query('SELECT * FROM public.gestion_locales_catalogos')))
    .rejects.toThrow();
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/catalogos-database.test.ts`
Expected: FAIL — no existe `gestion_locales_catalogo_crear`.

- [ ] **Step 3: Escribir la migración**

Create `supabase/migrations/20261128120000_gestion_locales_catalogos.sql`:

```sql
CREATE TABLE public.gestion_locales_catalogos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogo text NOT NULL CHECK (catalogo IN
    ('proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma')),
  -- El valor tiene que caber en la columna de destino: mermas.tipo admite 120
  -- y el resto 240. Si no, se crearía una entrada que ningún registro puede
  -- guardar.
  valor text NOT NULL CHECK (
    valor ~ '[^[:space:]]'
    AND char_length(valor) <= CASE WHEN catalogo = 'tipo_merma' THEN 120 ELSE 240 END
  ),
  estado text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'aprobado', 'descartado')),
  fusionado_en uuid REFERENCES public.gestion_locales_catalogos (id),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL DEFAULT (gestion_locales_private.factura_claims() ->> 'actor'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Fusionar implica descartar, pero se puede descartar sin fusionar.
  CONSTRAINT catalogos_fusion_coherente CHECK (fusionado_en IS NULL OR estado = 'descartado'),
  CONSTRAINT catalogos_sin_autofusion CHECK (fusionado_en IS DISTINCT FROM id)
);

CREATE UNIQUE INDEX gestion_locales_catalogos_valor_idx
ON public.gestion_locales_catalogos (
  catalogo,
  lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g')))
);

CREATE TABLE public.gestion_locales_catalogo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogo_id uuid NOT NULL REFERENCES public.gestion_locales_catalogos (id),
  previo_estado text NOT NULL,
  estado text NOT NULL,
  destino uuid REFERENCES public.gestion_locales_catalogos (id),
  actor text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE FUNCTION public.gestion_locales_catalogo_crear(p_catalogo text, p_valor text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  limpio text := btrim(regexp_replace(COALESCE(p_valor, ''), '[[:space:]]+', ' ', 'g'));
  nuevo uuid;
BEGIN
  IF claims IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.gestion_locales_catalogos (catalogo, valor, created_by)
    VALUES (p_catalogo, limpio, claims ->> 'actor')
    RETURNING id INTO nuevo;
  RETURN nuevo;
END;
$$;

CREATE FUNCTION public.gestion_locales_catalogo_resolver(
  p_id uuid, p_estado text, p_destino uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  claims jsonb := gestion_locales_private.factura_claims();
  previo text;
  catalogo_origen text;
  catalogo_destino text;
  motivo text := btrim(COALESCE(p_motivo, ''));
BEGIN
  IF claims ->> 'scope' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_estado NOT IN ('aprobado', 'descartado') OR motivo = '' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT estado, catalogo INTO previo, catalogo_origen
  FROM public.gestion_locales_catalogos WHERE id = p_id FOR UPDATE;
  IF previo IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_destino IS NOT NULL THEN
    SELECT catalogo INTO catalogo_destino
    FROM public.gestion_locales_catalogos WHERE id = p_destino;
    -- Fusionar entre catálogos distintos mezclaría un proveedor con un tipo
    -- de merma: el destino tiene que ser del mismo catálogo y no descartado.
    IF catalogo_destino IS DISTINCT FROM catalogo_origen THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
    IF p_estado <> 'descartado' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.gestion_locales_catalogos
  SET estado = p_estado, fusionado_en = p_destino,
      revision = revision + 1, updated_at = now()
  WHERE id = p_id;

  INSERT INTO public.gestion_locales_catalogo_events
    (catalogo_id, previo_estado, estado, destino, actor, reason, created_at)
    VALUES (p_id, previo, p_estado, p_destino, claims ->> 'actor', motivo, now());
END;
$$;

ALTER TABLE public.gestion_locales_catalogos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_catalogos FORCE ROW LEVEL SECURITY;
ALTER TABLE public.gestion_locales_catalogo_events ENABLE ROW LEVEL SECURITY;

-- Los catálogos son compartidos: alcanza con tener acceso al módulo.
CREATE POLICY gestion_locales_catalogos_read ON public.gestion_locales_catalogos
FOR SELECT TO authenticated
USING (gestion_locales_private.factura_claims() IS NOT NULL);

CREATE POLICY gestion_locales_catalogo_events_read ON public.gestion_locales_catalogo_events
FOR SELECT TO authenticated
USING (gestion_locales_private.factura_claims() IS NOT NULL);

REVOKE ALL ON TABLE public.gestion_locales_catalogos, public.gestion_locales_catalogo_events
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gestion_locales_catalogo_crear(text, text),
  public.gestion_locales_catalogo_resolver(uuid, text, uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

-- Sin INSERT ni UPDATE directos: toda escritura pasa por las funciones, que
-- son las que fijan el autor desde el token.
GRANT SELECT (id, catalogo, valor, estado, fusionado_en, revision, created_by, created_at, updated_at)
ON TABLE public.gestion_locales_catalogos TO authenticated;
GRANT SELECT (id, catalogo_id, previo_estado, estado, destino, actor, reason, created_at)
ON TABLE public.gestion_locales_catalogo_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestion_locales_catalogo_crear(text, text),
  public.gestion_locales_catalogo_resolver(uuid, text, uuid, text)
TO authenticated;
```

- [ ] **Step 4: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/catalogos-database.test.ts`
Expected: PASS, 12 pruebas.

Si alguna suite de base existente falla al cargar todas las migraciones del directorio, revisar que la nueva no dependa de nada que se cree después de ella por orden alfabético.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261128120000_gestion_locales_catalogos.sql src/lib/gestion-locales/catalogos-database.test.ts
git commit -m "feat: add the shared catalog table with its rules"
```

---

### Task 2: Contrato y validación de entrada

**Files:**
- Create: `src/lib/gestion-locales/catalogo-contract.ts`
- Create: `src/lib/gestion-locales/catalogo-input.ts`
- Test: `src/lib/gestion-locales/catalogo-input.test.ts`

**Interfaces:**
- Consumes: nada de tareas anteriores.
- Produces:
  - `export const CATALOGO_API_PATH = '/api/gestion-locales/catalogos'`
  - `export const CATALOGOS = ['proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma'] as const`
  - `export type CatalogoNombre = (typeof CATALOGOS)[number]`
  - `export function catalogoLimite(catalogo: CatalogoNombre): number` — 120 para `tipo_merma`, 240 para el resto.
  - `export type CatalogoEntrada = { id: string; catalogo: CatalogoNombre; valor: string; estado: 'pendiente' | 'aprobado' | 'descartado'; fusionadoEn: string | null; revision: number; creadoPor: string }`
  - `export function validarCatalogoNombre(value: unknown): CatalogoNombre | null`
  - `export function validarValorCatalogo(catalogo: CatalogoNombre, value: unknown): string | null` — devuelve el valor con espacios normalizados, o `null`.
  - `export function validarResolucion(body: unknown): { id: string; estado: 'aprobado' | 'descartado'; destino: string | null; motivo: string } | null`

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `src/lib/gestion-locales/catalogo-input.test.ts`:

```ts
import { expect, test } from 'vitest';
import { validarCatalogoNombre, validarValorCatalogo, validarResolucion } from './catalogo-input';

const uuid = '11111111-2222-4333-8444-555555555555';

test('reconoce los cuatro catálogos y rechaza cualquier otro', () => {
  for (const nombre of ['proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma']) {
    expect(validarCatalogoNombre(nombre)).toBe(nombre);
  }
  expect(validarCatalogoNombre('inventado')).toBeNull();
  expect(validarCatalogoNombre(7)).toBeNull();
});

test('normaliza los espacios del valor', () => {
  expect(validarValorCatalogo('proveedor', '  Molinos   del Sur ')).toBe('Molinos del Sur');
});

test('rechaza un valor vacío o que es solo espacios', () => {
  expect(validarValorCatalogo('proveedor', '')).toBeNull();
  expect(validarValorCatalogo('proveedor', '    ')).toBeNull();
  expect(validarValorCatalogo('proveedor', 7)).toBeNull();
});

test('aplica el límite de cada catálogo', () => {
  expect(validarValorCatalogo('tipo_merma', 'A'.repeat(120))).toHaveLength(120);
  expect(validarValorCatalogo('tipo_merma', 'A'.repeat(121))).toBeNull();
  expect(validarValorCatalogo('proveedor', 'A'.repeat(240))).toHaveLength(240);
  expect(validarValorCatalogo('proveedor', 'A'.repeat(241))).toBeNull();
});

test('acepta una resolución completa', () => {
  expect(validarResolucion({ id: uuid, estado: 'descartado', destino: uuid, motivo: ' Mismo proveedor ' }))
    .toEqual({ id: uuid, estado: 'descartado', destino: uuid, motivo: 'Mismo proveedor' });
});

test('acepta descartar sin destino', () => {
  expect(validarResolucion({ id: uuid, estado: 'descartado', motivo: 'Basura' }))
    .toMatchObject({ destino: null });
});

test('rechaza una resolución sin motivo, con estado inválido o con id mal formado', () => {
  expect(validarResolucion({ id: uuid, estado: 'descartado', motivo: '   ' })).toBeNull();
  expect(validarResolucion({ id: uuid, estado: 'pendiente', motivo: 'X' })).toBeNull();
  expect(validarResolucion({ id: 'no-es-uuid', estado: 'aprobado', motivo: 'X' })).toBeNull();
});

test('rechaza aprobar con destino: fusionar implica descartar', () => {
  expect(validarResolucion({ id: uuid, estado: 'aprobado', destino: uuid, motivo: 'X' })).toBeNull();
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/catalogo-input.test.ts`
Expected: FAIL con `Failed to resolve import "./catalogo-input"`.

- [ ] **Step 3: Escribir el contrato**

Create `src/lib/gestion-locales/catalogo-contract.ts`:

```ts
export const CATALOGO_API_PATH = '/api/gestion-locales/catalogos';
export const CATALOGOS = ['proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma'] as const;
export type CatalogoNombre = (typeof CATALOGOS)[number];

/** Mismo techo que la columna de destino: mermas.tipo admite 120. */
export function catalogoLimite(catalogo: CatalogoNombre) {
  return catalogo === 'tipo_merma' ? 120 : 240;
}

export const CATALOGO_ETIQUETAS: Record<CatalogoNombre, string> = {
  proveedor: 'Proveedores',
  tipo_merma: 'Tipos de merma',
  persona_retiro: 'Personas de retiro corporativo',
  producto_merma: 'Productos de merma',
};

export type CatalogoEstado = 'pendiente' | 'aprobado' | 'descartado';

export type CatalogoEntrada = {
  id: string;
  catalogo: CatalogoNombre;
  valor: string;
  estado: CatalogoEstado;
  fusionadoEn: string | null;
  revision: number;
  creadoPor: string;
};

export const CATALOGO_COLUMNS = [
  'id', 'catalogo', 'valor', 'estado', 'fusionadoEn:fusionado_en', 'revision', 'creadoPor:created_by',
].join(',');
```

- [ ] **Step 4: Escribir la validación**

Create `src/lib/gestion-locales/catalogo-input.ts`:

```ts
import { CATALOGOS, catalogoLimite, type CatalogoNombre } from './catalogo-contract';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validarCatalogoNombre(value: unknown): CatalogoNombre | null {
  return typeof value === 'string' && (CATALOGOS as readonly string[]).includes(value)
    ? value as CatalogoNombre
    : null;
}

/** Normaliza los espacios igual que el índice único de la tabla, para que el
 *  cliente vea el mismo valor que se va a guardar. */
export function validarValorCatalogo(catalogo: CatalogoNombre, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const limpio = value.replace(/\s+/gu, ' ').trim();
  if (!limpio || [...limpio].length > catalogoLimite(catalogo)) return null;
  return limpio;
}

export function validarResolucion(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const campos = body as Record<string, unknown>;
  const id = typeof campos.id === 'string' && UUID.test(campos.id) ? campos.id : null;
  const estado = campos.estado === 'aprobado' || campos.estado === 'descartado' ? campos.estado : null;
  const motivo = typeof campos.motivo === 'string' ? campos.motivo.trim() : '';
  const destinoCrudo = campos.destino;
  const destino = destinoCrudo === undefined || destinoCrudo === null
    ? null
    : (typeof destinoCrudo === 'string' && UUID.test(destinoCrudo) ? destinoCrudo : undefined);

  // Fusionar implica descartar: aprobar con destino es contradictorio.
  if (!id || !estado || !motivo || destino === undefined) return null;
  if (destino !== null && estado !== 'descartado') return null;
  return { id, estado, destino, motivo };
}
```

- [ ] **Step 5: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/lib/gestion-locales/catalogo-input.test.ts`
Expected: PASS, 8 pruebas.

- [ ] **Step 6: Commit**

```bash
git add src/lib/gestion-locales/catalogo-contract.ts src/lib/gestion-locales/catalogo-input.ts src/lib/gestion-locales/catalogo-input.test.ts
git commit -m "feat: add the catalog contract and input validation"
```

---

### Task 3: El acceso por el relay y la ruta

**Files:**
- Create: `src/lib/gestion-locales/catalogo-store.ts`
- Create: `src/app/api/gestion-locales/catalogos/route.ts`
- Test: `src/app/api/gestion-locales/catalogos/route.test.ts`
- Modify: `scripts/run-gestion-locales-preview.mjs`
- Modify: `src/middleware.ts`

**Interfaces:**
- Consumes: `openRecordsRelay` de `records-staging.ts`; las validaciones de Task 2; `CATALOGO_COLUMNS` del contrato.
- Produces: `export async function openCatalogoStore(session: string | undefined)` con `list(catalogo, estados)`, `create(catalogo, valor)` y `resolve(input)`. La ruta expone `GET`, `POST` y `PATCH`.

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `src/app/api/gestion-locales/catalogos/route.test.ts`, copiando del archivo de facturas el montaje de `vi.hoisted`, `vi.mock`, el ayudante `request` y los usuarios `admin` y `bilbao`, y adaptando los nombres:

```ts
test('exige sesión firmada', async () => {
  expect((await GET(await request())).status).toBe(401);
});

test('rechaza un catálogo desconocido', async () => {
  expect((await GET(await request(bilbao, '?catalogo=inventado'))).status).toBe(400);
  expect(list).not.toHaveBeenCalled();
});

test('lista las entradas de un catálogo', async () => {
  list.mockResolvedValue([]);
  const response = await GET(await request(bilbao, '?catalogo=proveedor'));
  expect(response.status).toBe(200);
  expect(list).toHaveBeenCalledWith('proveedor');
});

test('un local crea una entrada', async () => {
  create.mockResolvedValue('nueva-id');
  const response = await POST(await request(bilbao, '', { catalogo: 'proveedor', valor: '  Molinos  del Sur ' }));
  expect(response.status).toBe(201);
  expect(create).toHaveBeenCalledWith('proveedor', 'Molinos del Sur');
});

test('rechaza un valor vacío al crear', async () => {
  const response = await POST(await request(bilbao, '', { catalogo: 'proveedor', valor: '   ' }));
  expect(response.status).toBe(400);
  expect(create).not.toHaveBeenCalled();
});

test('solo un administrador resuelve', async () => {
  const cuerpo = { id: '11111111-2222-4333-8444-555555555555', estado: 'aprobado', motivo: 'Correcto' };
  expect((await PATCH(await request(bilbao, '', cuerpo, 'PATCH'))).status).toBe(403);
  expect(resolve).not.toHaveBeenCalled();
  expect((await PATCH(await request(admin, '', cuerpo, 'PATCH'))).status).toBe(200);
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/catalogos/route.test.ts`
Expected: FAIL — la ruta no existe.

- [ ] **Step 3: Escribir el store**

Create `src/lib/gestion-locales/catalogo-store.ts`:

```ts
import 'server-only';

import { CATALOGO_COLUMNS, type CatalogoEntrada, type CatalogoNombre } from './catalogo-contract';
import { openRecordsRelay } from './records-staging';

export { RecordsStoreError as CatalogoStoreError } from './records-staging';

export async function openCatalogoStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/catalogos');

  return {
    list(catalogo: CatalogoNombre) {
      return readRows<CatalogoEntrada>('', new URLSearchParams({
        select: CATALOGO_COLUMNS, catalogo: 'eq.' + catalogo, order: 'valor.asc',
      }));
    },
    async create(catalogo: CatalogoNombre, valor: string) {
      return call('/crear', null, { p_catalogo: catalogo, p_valor: valor });
    },
    async resolve({ id, estado, destino, motivo }: {
      id: string; estado: 'aprobado' | 'descartado'; destino: string | null; motivo: string;
    }) {
      await call('/resolver', null, {
        p_id: id, p_estado: estado, p_destino: destino, p_motivo: motivo,
      });
    },
  };
}

export { RecordsStoreError };
```

- [ ] **Step 4: Escribir la ruta**

Create `src/app/api/gestion-locales/catalogos/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsActor } from '@/lib/gestion-locales/authorization';
import { validarCatalogoNombre, validarResolucion, validarValorCatalogo } from '@/lib/gestion-locales/catalogo-input';
import { openCatalogoStore } from '@/lib/gestion-locales/catalogo-store';
import { readRecordsFields, recordsReply as reply } from '@/lib/gestion-locales/records-api';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

function invalid() {
  return reply({ message: 'Revisa los datos del catálogo.' }, 400);
}

async function store(req: NextRequest) {
  return openCatalogoStore(req.cookies.get(SESSION_COOKIE)?.value);
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (!getRecordsActor(auth.user)) return reply({ message: 'No tienes acceso al catálogo.' }, 403);

  const catalogo = validarCatalogoNombre(req.nextUrl.searchParams.get('catalogo'));
  if (!catalogo) return invalid();
  try {
    return reply({ entradas: await (await store(req)).list(catalogo) });
  } catch {
    return reply({ message: 'No se pudo cargar el catálogo.' }, 503);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (!getRecordsActor(auth.user)) return reply({ message: 'No tienes acceso al catálogo.' }, 403);

  const body = await readRecordsFields(req, 'Revisa los datos del catálogo.');
  if (body instanceof NextResponse) return body;
  const catalogo = validarCatalogoNombre((body as Record<string, unknown>).catalogo);
  if (!catalogo) return invalid();
  const valor = validarValorCatalogo(catalogo, (body as Record<string, unknown>).valor);
  if (!valor) return invalid();

  try {
    await (await store(req)).create(catalogo, valor);
    return reply({ ok: true }, 201);
  } catch {
    return reply({ message: 'No se pudo crear la entrada. Puede que ya exista.' }, 409);
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsActor(auth.user);
  if (!actor) return reply({ message: 'No tienes acceso al catálogo.' }, 403);
  if (actor.role !== 'admin') return reply({ message: 'Solo un administrador resuelve el catálogo.' }, 403);

  const body = await readRecordsFields(req, 'Revisa los datos del catálogo.');
  if (body instanceof NextResponse) return body;
  const resolucion = validarResolucion(body);
  if (!resolucion) return invalid();

  try {
    await (await store(req)).resolve(resolucion);
    return reply({ ok: true });
  } catch {
    return reply({ message: 'No se pudo resolver la entrada.' }, 409);
  }
}
```

- [ ] **Step 5: Abrir las rutas en el relay y el middleware**

En `scripts/run-gestion-locales-preview.mjs`, agregar a la tabla de rutas, junto a las de merma:

```js
  ['/catalogos', { resource: 'gestion_locales_catalogos', methods: ['GET'], allowQuery: true }],
  ['/catalogos/crear', { resource: 'rpc/gestion_locales_catalogo_crear', methods: ['POST'], allowQuery: false }],
  ['/catalogos/resolver', { resource: 'rpc/gestion_locales_catalogo_resolver', methods: ['POST'], allowQuery: false }],
```

En `src/lib/gestion-locales/records-staging.ts`, agregar `'/catalogos'` al tipo `RecordsResource`.

En `src/middleware.ts`, agregar `CATALOGO_API_PATH` al conjunto `RECORD_APIS`, importándolo de `catalogo-contract`.

- [ ] **Step 6: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/api/gestion-locales/catalogos/route.test.ts`
Expected: PASS, 6 pruebas.

- [ ] **Step 7: Commit**

```bash
git add src/lib/gestion-locales/catalogo-store.ts src/app/api/gestion-locales/catalogos src/middleware.ts scripts/run-gestion-locales-preview.mjs src/lib/gestion-locales/records-staging.ts
git commit -m "feat: expose the catalog through the staging relay"
```

---

### Task 4: El selector con búsqueda y alta

**Files:**
- Create: `src/app/registros/CatalogoSelect.tsx`
- Test: `src/app/registros/CatalogoSelect.test.tsx`

**Interfaces:**
- Consumes: `CATALOGO_API_PATH`, `CatalogoEntrada` y `CatalogoNombre` del contrato.
- Produces: `export default function CatalogoSelect({ catalogo, name, label, initialValue, required, errors }: { catalogo: CatalogoNombre; name: string; label: string; initialValue?: string | null; required?: boolean; errors?: Partial<Record<string, string>> })`. Renderiza un `input` con `list` nativo (`datalist`) y un botón «Agregar al catálogo» cuando el texto escrito no coincide con ninguna entrada.

Se usa `datalist` y no un desplegable a medida: resuelve búsqueda y accesibilidad sin dependencias, y el valor que viaja en el formulario sigue siendo el texto, que es lo que guarda el registro.

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `src/app/registros/CatalogoSelect.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import CatalogoSelect from './CatalogoSelect';

afterEach(() => vi.unstubAllGlobals());

function mockCatalogo(entradas: { id: string; valor: string; estado: string }[]) {
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'POST') return Response.json({ ok: true }, { status: 201 });
    return Response.json({ entradas });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

test('ofrece las entradas aprobadas y pendientes, nunca las descartadas', async () => {
  mockCatalogo([
    { id: '1', valor: 'Molinos del Sur', estado: 'aprobado' },
    { id: '2', valor: 'Lácteos del Valle', estado: 'pendiente' },
    { id: '3', valor: 'molinos sur', estado: 'descartado' },
  ]);
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);

  await waitFor(() => expect(screen.getByRole('option', { name: 'Molinos del Sur' })).toBeInTheDocument());
  expect(screen.getByRole('option', { name: 'Lácteos del Valle' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'molinos sur' })).not.toBeInTheDocument();
});

test('ofrece agregar al catálogo solo cuando el texto no coincide', async () => {
  mockCatalogo([{ id: '1', valor: 'Molinos del Sur', estado: 'aprobado' }]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await waitFor(() => expect(screen.getByRole('option', { name: 'Molinos del Sur' })).toBeInTheDocument());

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos del Sur');
  expect(screen.queryByRole('button', { name: /Agregar al catálogo/ })).not.toBeInTheDocument();

  await user.clear(screen.getByLabelText('Proveedor o emisor'));
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Panificadora Nueva');
  expect(screen.getByRole('button', { name: /Agregar al catálogo/ })).toBeInTheDocument();
});

test('agregar envía el valor y lo deja disponible', async () => {
  const fetchMock = mockCatalogo([{ id: '1', valor: 'Molinos del Sur', estado: 'aprobado' }]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await waitFor(() => expect(screen.getByRole('option', { name: 'Molinos del Sur' })).toBeInTheDocument());

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Panificadora Nueva');
  await user.click(screen.getByRole('button', { name: /Agregar al catálogo/ }));

  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ catalogo: 'proveedor', valor: 'Panificadora Nueva' });
  expect(await screen.findByText(/queda pendiente de revisión/i)).toBeInTheDocument();
});

test('la comparación ignora mayúsculas y espacios repetidos', async () => {
  mockCatalogo([{ id: '1', valor: 'Molinos del Sur', estado: 'aprobado' }]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await waitFor(() => expect(screen.getByRole('option', { name: 'Molinos del Sur' })).toBeInTheDocument());

  await user.type(screen.getByLabelText('Proveedor o emisor'), '  molinos   DEL sur ');
  expect(screen.queryByRole('button', { name: /Agregar al catálogo/ })).not.toBeInTheDocument();
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/CatalogoSelect.test.tsx`
Expected: FAIL con `Failed to resolve import "./CatalogoSelect"`.

- [ ] **Step 3: Escribir el componente**

Create `src/app/registros/CatalogoSelect.tsx`:

```tsx
'use client';

import { Plus } from 'lucide-react';
import React, { useCallback, useEffect, useId, useState } from 'react';
import { CATALOGO_API_PATH, catalogoLimite, type CatalogoEntrada, type CatalogoNombre } from '@/lib/gestion-locales/catalogo-contract';
import { controlClass, focusClass } from './facturas/invoice-ui';

/** Misma normalización que el índice único de la tabla. */
function clave(valor: string) {
  return valor.replace(/\s+/gu, ' ').trim().toLowerCase();
}

export default function CatalogoSelect({ catalogo, name, label, initialValue, required, errors }: {
  catalogo: CatalogoNombre;
  name: string;
  label: string;
  initialValue?: string | null;
  required?: boolean;
  errors?: Partial<Record<string, string>>;
}) {
  const id = useId();
  const [entradas, setEntradas] = useState<CatalogoEntrada[]>([]);
  const [valor, setValor] = useState(initialValue ?? '');
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const error = errors?.[name];

  const cargar = useCallback(async () => {
    const response = await fetch(`${CATALOGO_API_PATH}?catalogo=${catalogo}`, { cache: 'no-store' });
    const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
    if (Array.isArray(body?.entradas)) setEntradas(body.entradas);
  }, [catalogo]);

  useEffect(() => { void cargar(); }, [cargar]);

  const disponibles = entradas.filter((entrada) => entrada.estado !== 'descartado');
  const escrito = clave(valor);
  const yaExiste = disponibles.some((entrada) => clave(entrada.valor) === escrito);

  async function agregar() {
    setGuardando(true);
    try {
      const response = await fetch(CATALOGO_API_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogo, valor: valor.replace(/\s+/gu, ' ').trim() }),
      });
      setAviso(response.ok
        ? 'Se agregó y queda pendiente de revisión.'
        : 'No se pudo agregar. Puede que ya exista.');
      if (response.ok) await cargar();
    } catch {
      setAviso('No se pudo agregar.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[13px] font-semibold">
        <label htmlFor={id}>{label}</label>
        {required && <span aria-hidden="true" className="ml-1 text-[var(--text-2)]">*</span>}
      </div>
      <input
        id={id}
        name={name}
        list={`${id}-opciones`}
        className={controlClass}
        required={required}
        maxLength={catalogoLimite(catalogo)}
        value={valor}
        aria-invalid={error ? true : undefined}
        onChange={(event) => { setValor(event.target.value); setAviso(null); }}
      />
      <datalist id={`${id}-opciones`}>
        {disponibles.map((entrada) => <option key={entrada.id} value={entrada.valor} />)}
      </datalist>
      {escrito && !yaExiste && (
        <button type="button" onClick={agregar} disabled={guardando}
          className={`mt-1 inline-flex min-h-9 cursor-pointer items-center gap-1 text-[13px] font-semibold text-[var(--brand-navy)] ${focusClass}`}>
          <Plus aria-hidden="true" className="size-4" />
          Agregar al catálogo
        </button>
      )}
      {aviso && <p role="status" className="mt-1 text-[12px] text-[var(--text-2)]">{aviso}</p>}
      {error && <p className="mt-1 text-[13px] text-[var(--risk-text)]">{error}</p>}
    </div>
  );
}
```

- [ ] **Step 4: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/CatalogoSelect.test.tsx`
Expected: PASS, 4 pruebas.

- [ ] **Step 5: Commit**

```bash
git add src/app/registros/CatalogoSelect.tsx src/app/registros/CatalogoSelect.test.tsx
git commit -m "feat: add the catalog picker with inline creation"
```

---

### Task 5: Conectar el selector a Facturas y Merma

**Files:**
- Modify: `src/app/registros/facturas/InvoiceFields.tsx`
- Modify: `src/app/registros/merma/MermaForm.tsx`
- Test: `src/app/registros/facturas/FacturasWorkspace.test.tsx`
- Test: `src/app/registros/merma/MermaWorkspace.test.tsx`

**Interfaces:**
- Consumes: `CatalogoSelect` de Task 4.
- Produces: nada que consuman tareas posteriores.

- [ ] **Step 1: Escribir las pruebas que fallan**

Agregar a `src/app/registros/facturas/FacturasWorkspace.test.tsx`:

```tsx
test('el proveedor se elige del catálogo y se sigue guardando como texto', async () => {
  const fetchMock = mockedApi(async (url) => (url.includes('/catalogos')
    ? Response.json({ entradas: [{ id: '1', catalogo: 'proveedor', valor: 'Molinos del Sur', estado: 'aprobado' }] })
    : Response.json({ facturas: [] })));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await waitFor(() => expect(screen.getByRole('option', { name: 'Molinos del Sur' })).toBeInTheDocument());
  await completeRequiredFields(user);
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ proveedor: 'Proveedor ficticio' });
});
```

El ayudante `completeRequiredFields` ya escribe el proveedor; con el selector sigue siendo un `input` con la misma etiqueta, así que no hace falta cambiarlo.

Agregar a `src/app/registros/merma/MermaWorkspace.test.tsx`, reutilizando el doble de `fetch` que el archivo ya monta y agregándole la respuesta del catálogo:

```tsx
test('el tipo de merma se elige del catálogo', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') return Response.json({ merma: { id: 'm1' } }, { status: 201 });
    if (String(url).includes('/catalogos')) {
      return Response.json({ entradas: [
        { id: 't1', catalogo: 'tipo_merma', valor: 'Corporativo', estado: 'aprobado', fusionadoEn: null, revision: 1, creadoPor: 'admin' },
        { id: 't2', catalogo: 'tipo_merma', valor: 'Vencido', estado: 'pendiente', fusionadoEn: null, revision: 1, creadoPor: 'bilbao' },
      ] });
    }
    return Response.json({ mermas: [] });
  }));
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await waitFor(() => expect(screen.getByRole('option', { name: 'Corporativo' })).toBeInTheDocument());
  expect(screen.getByRole('option', { name: 'Vencido' })).toBeInTheDocument();
});

test('con tipo Corporativo el segundo campo pide la persona que retiró', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/catalogos')
    ? Response.json({ entradas: [{ id: 't1', catalogo: 'tipo_merma', valor: 'Corporativo', estado: 'aprobado', fusionadoEn: null, revision: 1, creadoPor: 'admin' }] })
    : Response.json({ mermas: [] }))));
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await waitFor(() => expect(screen.getByRole('option', { name: 'Corporativo' })).toBeInTheDocument());
  await user.type(screen.getByLabelText('Tipo'), 'Corporativo');
  expect(await screen.findByLabelText('Persona que retiró')).toBeInTheDocument();
  expect(screen.queryByLabelText('Producto')).not.toBeInTheDocument();
});
```

Si las etiquetas reales de los campos de `MermaForm` no son exactamente `Tipo` y `Producto`, usar las que estén en el archivo en lugar de renombrarlas.

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx src/app/registros/merma/MermaWorkspace.test.tsx`
Expected: FAIL — no aparece ninguna `option`, porque los formularios todavía usan campos de texto.

- [ ] **Step 3: Reemplazar el campo de proveedor**

En `src/app/registros/facturas/InvoiceFields.tsx`, importar `CatalogoSelect` y reemplazar:

```tsx
<Field name="proveedor" label="Proveedor o emisor" errors={errors} maxLength={INVOICE_TEXT_LIMITS.proveedor} initialValue={invoice?.proveedor} required className={branchField ? 'xl:col-span-2' : ''} />
```

por:

```tsx
<div className={branchField ? 'xl:col-span-2' : ''}>
  <CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor"
    initialValue={invoice?.proveedor} required errors={errors} />
</div>
```

- [ ] **Step 4: Reemplazar los campos de Merma**

En `src/app/registros/merma/MermaForm.tsx`, reemplazar los campos de texto de tipo y producto por `CatalogoSelect` con `catalogo="tipo_merma"` y `catalogo="producto_merma"`, conservando sus etiquetas y su obligatoriedad actuales.

Cuando el tipo elegido es `Corporativo`, el campo de producto usa `catalogo="persona_retiro"` en lugar de `producto_merma`: en esa clase de merma la columna lleva quién retiró, no un producto. La etiqueta cambia a «Persona que retiró».

- [ ] **Step 5: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/facturas/FacturasWorkspace.test.tsx src/app/registros/merma/MermaWorkspace.test.tsx`
Expected: PASS. Las pruebas existentes de ambos formularios siguen pasando: el control sigue siendo un `input` con la misma etiqueta.

- [ ] **Step 6: Commit**

```bash
git add src/app/registros/facturas/InvoiceFields.tsx src/app/registros/merma/MermaForm.tsx src/app/registros/facturas/FacturasWorkspace.test.tsx src/app/registros/merma/MermaWorkspace.test.tsx
git commit -m "feat: pick providers and merma values from the catalog"
```

---

### Task 6: El panel de revisión

**Files:**
- Create: `src/app/registros/catalogos/CatalogosPanel.tsx`
- Create: `src/app/registros/catalogos/page.tsx`
- Test: `src/app/registros/catalogos/CatalogosPanel.test.tsx`

**Interfaces:**
- Consumes: la ruta de Task 3 y el contrato de Task 2.
- Produces: nada que consuman tareas posteriores.

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `src/app/registros/catalogos/CatalogosPanel.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import CatalogosPanel from './CatalogosPanel';

afterEach(() => vi.unstubAllGlobals());

const entradas = [
  { id: 'a1', catalogo: 'proveedor', valor: 'Molinos del Sur', estado: 'aprobado', fusionadoEn: null, revision: 1, creadoPor: 'admin' },
  { id: 'b2', catalogo: 'proveedor', valor: 'molinos sur sa', estado: 'pendiente', fusionadoEn: null, revision: 1, creadoPor: 'bilbao' },
];

function mockPanel() {
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => (options?.method === 'PATCH'
    ? Response.json({ ok: true })
    : Response.json({ entradas })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

test('muestra las pendientes primero', async () => {
  mockPanel();
  render(<CatalogosPanel />);
  const filas = await screen.findAllByRole('listitem');
  expect(filas[0]).toHaveTextContent('molinos sur sa');
});

test('aprobar exige motivo y envía la resolución', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Aprobar molinos sur sa' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));
  expect(await screen.findByText(/Ingresa un motivo/i)).toBeInTheDocument();

  await user.type(screen.getByLabelText('Motivo'), 'Proveedor nuevo real');
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    id: 'b2', estado: 'aprobado', motivo: 'Proveedor nuevo real',
  });
});

test('fusionar manda el destino y descarta la entrada', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Fusionar molinos sur sa' }));
  await user.selectOptions(screen.getByLabelText('Fusionar con'), 'a1');
  await user.type(screen.getByLabelText('Motivo'), 'Mismo proveedor');
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    id: 'b2', estado: 'descartado', destino: 'a1', motivo: 'Mismo proveedor',
  });
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/catalogos/CatalogosPanel.test.tsx`
Expected: FAIL con `Failed to resolve import "./CatalogosPanel"`.

- [ ] **Step 3: Escribir el panel**

Create `src/app/registros/catalogos/CatalogosPanel.tsx`:

```tsx
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CATALOGO_API_PATH, CATALOGO_ETIQUETAS, CATALOGOS,
  type CatalogoEntrada, type CatalogoNombre,
} from '@/lib/gestion-locales/catalogo-contract';
import { controlClass, errorClass, focusClass, panelClass } from '../facturas/invoice-ui';

type Accion = { id: string; valor: string; estado: 'aprobado' | 'descartado'; fusionar: boolean };

export default function CatalogosPanel() {
  const [catalogo, setCatalogo] = useState<CatalogoNombre>('proveedor');
  const [entradas, setEntradas] = useState<CatalogoEntrada[]>([]);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [motivo, setMotivo] = useState('');
  const [destino, setDestino] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const response = await fetch(`${CATALOGO_API_PATH}?catalogo=${catalogo}`, { cache: 'no-store' });
    const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
    setEntradas(Array.isArray(body?.entradas) ? body.entradas : []);
  }, [catalogo]);

  useEffect(() => { void cargar(); }, [cargar]);

  // Las pendientes primero: son las que esperan una decisión.
  const visibles = entradas
    .filter((entrada) => entrada.estado !== 'descartado')
    .sort((a, b) => (a.estado === b.estado ? a.valor.localeCompare(b.valor) : a.estado === 'pendiente' ? -1 : 1));
  const aprobadas = entradas.filter((entrada) => entrada.estado === 'aprobado');

  function abrir(entrada: CatalogoEntrada, estado: 'aprobado' | 'descartado', fusionar: boolean) {
    setAccion({ id: entrada.id, valor: entrada.valor, estado, fusionar });
    setMotivo('');
    setDestino('');
    setAviso(null);
  }

  async function confirmar() {
    if (!accion) return;
    if (!motivo.trim()) { setAviso('Ingresa un motivo.'); return; }
    if (accion.fusionar && !destino) { setAviso('Elige con cuál fusionar.'); return; }

    const response = await fetch(CATALOGO_API_PATH, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: accion.id, estado: accion.estado,
        destino: accion.fusionar ? destino : null, motivo: motivo.trim(),
      }),
    });
    if (!response.ok) { setAviso('No se pudo resolver la entrada.'); return; }
    setAccion(null);
    await cargar();
  }

  return (
    <section aria-labelledby="catalogos-title" className={panelClass}>
      <div className="border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <h2 id="catalogos-title" className="text-[15px] font-bold">Catálogos</h2>
        <label htmlFor="catalogo-nombre" className="mb-1 mt-3 block text-[13px] font-semibold">Catálogo</label>
        <select id="catalogo-nombre" className={controlClass} value={catalogo}
          onChange={(event) => setCatalogo(event.target.value as CatalogoNombre)}>
          {CATALOGOS.map((nombre) => (
            <option key={nombre} value={nombre}>{CATALOGO_ETIQUETAS[nombre]}</option>
          ))}
        </select>
      </div>

      <ul className="divide-y divide-[var(--border-2)]">
        {visibles.map((entrada) => (
          <li key={entrada.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere]">{entrada.valor}</p>
              <p className="text-[12px] text-[var(--text-2)]">
                {entrada.estado === 'pendiente' ? 'Pendiente' : 'Aprobado'} · {entrada.creadoPor}
              </p>
            </div>
            {entrada.estado === 'pendiente' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => abrir(entrada, 'aprobado', false)}
                  className={`min-h-9 cursor-pointer rounded-lg border border-[var(--border-2)] px-3 text-[13px] font-semibold ${focusClass}`}>
                  {`Aprobar ${entrada.valor}`}
                </button>
                <button type="button" onClick={() => abrir(entrada, 'descartado', false)}
                  className={`min-h-9 cursor-pointer rounded-lg border border-[var(--border-2)] px-3 text-[13px] font-semibold ${focusClass}`}>
                  {`Descartar ${entrada.valor}`}
                </button>
                <button type="button" onClick={() => abrir(entrada, 'descartado', true)}
                  className={`min-h-9 cursor-pointer rounded-lg border border-[var(--border-2)] px-3 text-[13px] font-semibold ${focusClass}`}>
                  {`Fusionar ${entrada.valor}`}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {accion && (
        <div className="border-t border-[var(--border-2)] px-4 py-4 sm:px-5">
          {accion.fusionar && (
            <>
              <label htmlFor="catalogo-destino" className="mb-1 block text-[13px] font-semibold">Fusionar con</label>
              <select id="catalogo-destino" className={controlClass} value={destino}
                onChange={(event) => setDestino(event.target.value)}>
                <option value="">Elige una entrada</option>
                {aprobadas.map((entrada) => (
                  <option key={entrada.id} value={entrada.id}>{entrada.valor}</option>
                ))}
              </select>
            </>
          )}
          <label htmlFor="catalogo-motivo" className="mb-1 mt-3 block text-[13px] font-semibold">Motivo</label>
          <input id="catalogo-motivo" className={controlClass} value={motivo}
            onChange={(event) => setMotivo(event.target.value)} />
          {aviso && <p role="alert" className={errorClass}>{aviso}</p>}
          <button type="button" onClick={confirmar}
            className={`mt-3 min-h-11 cursor-pointer rounded-xl bg-[var(--brand-navy)] px-4 text-[13px] font-semibold text-white ${focusClass}`}>
            Confirmar
          </button>
        </div>
      )}
    </section>
  );
}
```

Create `src/app/registros/catalogos/page.tsx` siguiendo exactamente el patrón de `src/app/registros/facturas/page.tsx` para resolver la sesión y el rol, pero devolviendo el panel solo cuando el rol es `admin` y redirigiendo a `/registros` en caso contrario. Copiar la estructura de ese archivo en vez de inventar una nueva: ya resuelve la lectura de la cookie firmada del lado del servidor.

Verificar que `errorClass` y `panelClass` existan en `../facturas/invoice-ui`; si alguno no está exportado, usar las clases que ese módulo sí exporte.

- [ ] **Step 4: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npx vitest run src/app/registros/catalogos/CatalogosPanel.test.tsx`
Expected: PASS, 3 pruebas.

- [ ] **Step 5: Commit**

```bash
git add src/app/registros/catalogos
git commit -m "feat: review catalog entries from an admin panel"
```

---

### Task 7: La extracción revisable desde las planillas

**Files:**
- Create: `scripts/extraer-catalogos.mjs`
- Test: `scripts/extraer-catalogos.test.mjs`

**Interfaces:**
- Consumes: nada del módulo; es un script independiente.
- Produces: `export function agruparValores(filas, campo)` → `{ valor, apariciones, variantes }[]`, ordenado por apariciones descendente. El script escribe un JSON en la ruta que recibe por argumento.

**Restricción:** la lectura de las planillas necesita las credenciales de Google Sheets y red saliente, que el worktree aislado no tiene. El script acepta un archivo JSON de filas ya exportadas, de modo que la parte probable de romperse —el agrupado— se prueba sin red. Quien corra la extracción completa lo hace en el entorno que ya lee las planillas.

- [ ] **Step 1: Escribir las pruebas que fallan**

Create `scripts/extraer-catalogos.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { agruparValores } from './extraer-catalogos.mjs';

test('agrupa variantes que solo difieren en mayúsculas o espacios', () => {
  const filas = [
    { proveedor: 'Molinos del Sur' },
    { proveedor: '  molinos   del sur ' },
    { proveedor: 'MOLINOS DEL SUR' },
    { proveedor: 'Lácteos del Valle' },
  ];
  const grupos = agruparValores(filas, 'proveedor');
  assert.equal(grupos.length, 2);
  assert.equal(grupos[0].apariciones, 3);
  assert.deepEqual(grupos[0].variantes.sort(), ['  molinos   del sur ', 'MOLINOS DEL SUR', 'Molinos del Sur']);
});

test('elige como valor la variante más frecuente', () => {
  const filas = [
    { proveedor: 'coca cola' }, { proveedor: 'coca cola' }, { proveedor: 'Coca Cola' },
  ];
  assert.equal(agruparValores(filas, 'proveedor')[0].valor, 'coca cola');
});

test('descarta filas sin valor', () => {
  assert.deepEqual(agruparValores([{ proveedor: '' }, { proveedor: '   ' }, {}], 'proveedor'), []);
});

test('ordena por apariciones descendente', () => {
  const filas = [{ t: 'A' }, { t: 'B' }, { t: 'B' }];
  assert.deepEqual(agruparValores(filas, 't').map((g) => g.valor), ['B', 'A']);
});
```

- [ ] **Step 2: Correr las pruebas y ver el rojo**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/extraer-catalogos.test.mjs`
Expected: FAIL con `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Escribir el script**

Create `scripts/extraer-catalogos.mjs`:

```js
import { readFileSync, writeFileSync } from 'node:fs';

/** Misma normalización que el índice único de la tabla de catálogos. */
function clave(valor) {
  return String(valor ?? '').replace(/\s+/gu, ' ').trim().toLowerCase();
}

/**
 * Agrupa los valores distintos de un campo. Devuelve, por grupo, la variante
 * más frecuente como valor propuesto y todas las variantes encontradas: ver
 * las variantes juntas es el punto del ejercicio.
 */
export function agruparValores(filas, campo) {
  const grupos = new Map();
  for (const fila of filas) {
    const crudo = fila?.[campo];
    const id = clave(crudo);
    if (!id) continue;
    const grupo = grupos.get(id) ?? { apariciones: 0, conteos: new Map() };
    grupo.apariciones += 1;
    grupo.conteos.set(crudo, (grupo.conteos.get(crudo) ?? 0) + 1);
    grupos.set(id, grupo);
  }
  return [...grupos.values()]
    .map(({ apariciones, conteos }) => {
      const variantes = [...conteos.keys()];
      const valor = variantes.reduce((mejor, actual) =>
        (conteos.get(actual) > conteos.get(mejor) ? actual : mejor), variantes[0]);
      return { valor, apariciones, variantes };
    })
    .sort((a, b) => b.apariciones - a.apariciones || a.valor.localeCompare(b.valor));
}

const CAMPOS = [
  ['proveedor', 'proveedor'],
  ['tipo_merma', 'tipo'],
  ['producto_merma', 'producto'],
];

function main() {
  const [entrada, salida] = process.argv.slice(2);
  if (!entrada || !salida) {
    console.error('Uso: node scripts/extraer-catalogos.mjs <filas.json> <salida.json>');
    process.exitCode = 1;
    return;
  }
  const filas = JSON.parse(readFileSync(entrada, 'utf8'));
  const resultado = Object.fromEntries(CAMPOS.map(([catalogo, campo]) =>
    [catalogo, agruparValores(filas, campo)]));
  writeFileSync(salida, JSON.stringify(resultado, null, 2));
  for (const [catalogo, grupos] of Object.entries(resultado)) {
    const conVariantes = grupos.filter((grupo) => grupo.variantes.length > 1).length;
    console.log(`${catalogo}: ${grupos.length} valores, ${conVariantes} con más de una variante`);
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) main();
```

- [ ] **Step 4: Correr las pruebas y ver el verde**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/extraer-catalogos.test.mjs`
Expected: PASS, 4 pruebas.

- [ ] **Step 5: Commit**

```bash
git add scripts/extraer-catalogos.mjs scripts/extraer-catalogos.test.mjs
git commit -m "feat: group spreadsheet values for catalog review"
```

---

### Task 8: Verificación completa

**Files:**
- Verify: todo el worktree.

- [ ] **Step 1: Suite completa**

Run: `node scripts/run-gestion-locales-isolated.mjs -- npm test`
Expected: exit `0`. La línea base previa a este plan es 318 pruebas pasando y 5 omitidas.

- [ ] **Step 2: Pruebas de los scripts**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node --test scripts/*.test.mjs`
Expected: todas pasan; a las 47 anteriores se suman las de extracción.

- [ ] **Step 3: Tipos**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node node_modules/typescript/bin/tsc --noEmit --incremental false`
Expected: exit `0`, sin líneas `error TS`.

- [ ] **Step 4: Linter dirigido**

Run: `node scripts/run-gestion-locales-isolated.mjs -- node node_modules/eslint/bin/eslint.js src/lib/gestion-locales/catalogo-contract.ts src/lib/gestion-locales/catalogo-input.ts src/lib/gestion-locales/catalogo-store.ts src/app/api/gestion-locales/catalogos/route.ts src/app/registros/CatalogoSelect.tsx src/app/registros/catalogos/CatalogosPanel.tsx src/app/registros/catalogos/page.tsx src/app/registros/facturas/InvoiceFields.tsx src/app/registros/merma/MermaForm.tsx src/middleware.ts`
Expected: exit `0`. El lint global tiene 76 errores heredados; por la excepción aprobada solo se exige que los archivos tocados estén limpios.

- [ ] **Step 5: Aplicar la migración en staging**

La migración nueva **no** está aplicada en la rama `gestion-locales-staging` de Supabase. Aplicarla es una acción sobre la infraestructura y requiere autorización explícita de la persona responsable. Hasta que se aplique, el módulo sigue funcionando: los formularios caen al comportamiento de texto libre si el catálogo no responde.

Dejar registrado en `docs/gestion-locales-environment-status.md` que la migración quedó pendiente de aplicar, con su nombre de archivo.

- [ ] **Step 6: Comprobación en el navegador**

Con la migración aplicada, levantar la vista y entrar a `http://127.0.0.1:3100/registros/facturas`. Verificar que el proveedor ofrezca el catálogo, que escribir uno nuevo muestre «Agregar al catálogo», y que un administrador lo vea como pendiente en el panel.

- [ ] **Step 7: Commit final**

```bash
git add docs/gestion-locales-environment-status.md
git commit -m "docs: record the shared catalogs"
```
