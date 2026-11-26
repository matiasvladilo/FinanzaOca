# Gestión de Locales Isolated Development Environment Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crear un worktree reproducible para Gestión de Locales que pueda instalar, probar y servir `/login` sin heredar ni cargar conexiones o secretos de producción.

**Architecture:** El código se aislará en `.worktrees/gestion-locales` sobre la rama `codex/gestion-locales`. Un wrapper Node sin dependencias externas validará los archivos `.env`, construirá una lista positiva de variables y lanzará todos los comandos hijos con ese entorno saneado. La preparación no implementa módulos funcionales ni conecta Supabase; solo establece y verifica la barrera de desarrollo.

**Tech Stack:** Git worktrees, Node.js 24, npm 11, Next.js 16, pruebas nativas `node:test`, Vitest y ESLint existentes.

---

## Seguimiento general

- [x] Auditar autenticación, roles y alcance por sucursal.
- [x] Crear `docs/gestion-locales.md` con las decisiones vigentes.
- [x] Diseñar el entorno aislado.
- [x] Revisar y aprobar técnicamente la especificación del entorno.
- [x] Crear el worktree y la rama aislada.
- [x] Implementar y probar el wrapper de entorno saneado.
- [x] Instalar dependencias sin heredar variables productivas.
- [x] Registrar la línea base de tests y linter.
- [x] Levantar `/login` y verificar que no existan conexiones externas.
- [x] Documentar el entorno listo y el siguiente bloque de producto.

## Estructura de archivos

- Create: `scripts/run-gestion-locales-isolated.mjs` — valida la configuración local, construye el entorno permitido y ejecuta comandos hijos.
- Create: `scripts/run-gestion-locales-isolated.test.mjs` — pruebas unitarias nativas del parser, lista positiva y rechazos.
- Create: `.env.gestion-locales.example` — plantilla versionada con variables locales seguras.
- Create, untracked: `.env.local` — configuración efectiva del worktree, solo con valores locales seguros.
- Create: `docs/gestion-locales-environment-status.md` — evidencia de ruta, rama, commit base, baseline y verificación de red.
- Do not modify: `.env.local` del árbol principal, archivos de producción, Google Sheets, Supabase o los cambios locales ajenos.

### Task 1: Crear el worktree sin alterar el árbol principal

**Files:**
- Verify: `.gitignore`
- Verify: `docs/superpowers/specs/2026-11-25-gestion-locales-development-environment-design.md`
- Verify: `docs/superpowers/plans/2026-11-25-gestion-locales-development-environment.md`

- [x] **Step 1: Registrar el estado del árbol principal**

Run:

```bash
git branch --show-current
git rev-parse HEAD
git status --short
git worktree list
git status --porcelain=v1 -z > /private/tmp/finanzaoca-primary-status.before
```

Expected: branch `rediseño`; el estado muestra los cambios locales preexistentes, que no deben modificarse durante esta tarea.

- [x] **Step 2: Verificar que el directorio de worktrees está ignorado**

Run:

```bash
git check-ignore -v .worktrees
```

Expected: una regla de `.gitignore` para `.worktrees/`.

- [x] **Step 3: Verificar que la rama y la ruta destino no existen**

Run:

```bash
git show-ref --verify --quiet refs/heads/codex/gestion-locales; test $? -eq 1
test ! -e .worktrees/gestion-locales
```

Expected: ambos comandos terminan con código `0`, confirmando que no se sobrescribirá nada.

- [x] **Step 4: Crear el worktree desde el commit exacto del plan**

Run from the repository root:

```bash
git cat-file -e HEAD:docs/superpowers/plans/2026-11-25-gestion-locales-development-environment.md
gestion_locales_base_commit=$(git rev-parse HEAD)
git worktree add .worktrees/gestion-locales -b codex/gestion-locales "$gestion_locales_base_commit"
```

Expected: el primer comando confirma que el plan aprobado está dentro de `HEAD`; Git crea `.worktrees/gestion-locales` y la rama `codex/gestion-locales` en ese mismo commit.

- [x] **Step 5: Confirmar el aislamiento**

Run:

```bash
git -C .worktrees/gestion-locales branch --show-current
git -C .worktrees/gestion-locales status --short
git status --porcelain=v1 -z > /private/tmp/finanzaoca-primary-status.after
cmp /private/tmp/finanzaoca-primary-status.before /private/tmp/finanzaoca-primary-status.after
git status --short
```

Expected: el worktree está limpio en `codex/gestion-locales`; el árbol principal conserva exactamente sus cambios locales anteriores.

### Task 2: Crear el guard de entorno con TDD

**Files:**
- Create: `.worktrees/gestion-locales/scripts/run-gestion-locales-isolated.test.mjs`
- Create: `.worktrees/gestion-locales/scripts/run-gestion-locales-isolated.mjs`
- Create: `.worktrees/gestion-locales/.env.gestion-locales.example`
- Create, untracked: `.worktrees/gestion-locales/.env.local`

- [x] **Step 1: Escribir pruebas que inicialmente fallen**

Create `scripts/run-gestion-locales-isolated.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildIsolatedEnv,
  loadWorkspaceConfig,
  parseLocalEnv,
  validateLocalConfig,
} from './run-gestion-locales-isolated.mjs';

test('parsea solo asignaciones dotenv simples', () => {
  assert.deepEqual(
    parseLocalEnv('# local\nSESSION_SECRET=abcdefghijklmnopqrstuvwxyz123456\nGESTION_LOCALES_ENV=local-isolated\n'),
    {
      SESSION_SECRET: 'abcdefghijklmnopqrstuvwxyz123456',
      GESTION_LOCALES_ENV: 'local-isolated',
    },
  );
});

test('rechaza claves de integración en la configuración local', () => {
  assert.throws(
    () => validateLocalConfig({
      SESSION_SECRET: 'abcdefghijklmnopqrstuvwxyz123456',
      GESTION_LOCALES_ENV: 'local-isolated',
      SUPABASE_URL: 'https://example.supabase.co',
    }),
    /SUPABASE_URL/,
  );
});

test('rechaza un marcador distinto del entorno aislado', () => {
  assert.throws(
    () => validateLocalConfig({
      SESSION_SECRET: 'abcdefghijklmnopqrstuvwxyz123456',
      GESTION_LOCALES_ENV: 'production',
    }),
    /GESTION_LOCALES_ENV/,
  );
});

test('el entorno hijo elimina secretos heredados', () => {
  const isolated = buildIsolatedEnv(
    {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      TMPDIR: '/private/tmp',
      SUPABASE_SERVICE_ROLE_KEY: 'never-forward-this',
      GOOGLE_PRIVATE_KEY: 'never-forward-this',
    },
    {
      SESSION_SECRET: 'abcdefghijklmnopqrstuvwxyz123456',
      GESTION_LOCALES_ENV: 'local-isolated',
    },
  );

  assert.equal(isolated.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(isolated.GOOGLE_PRIVATE_KEY, undefined);
  assert.equal(isolated.NODE_ENV, 'development');
  assert.equal(isolated.NEXT_TELEMETRY_DISABLED, '1');
  assert.equal(isolated.GESTION_LOCALES_ENV, 'local-isolated');
});

test('rechaza archivos Next.js de entorno adicionales', () => {
  const root = mkdtempSync(join(tmpdir(), 'finanzaoca-isolated-env-'));
  try {
    writeFileSync(
      join(root, '.env.local'),
      'SESSION_SECRET=abcdefghijklmnopqrstuvwxyz123456\nGESTION_LOCALES_ENV=local-isolated\n',
    );
    writeFileSync(join(root, '.env.development.local'), 'SUPABASE_URL=https://example.supabase.co\n');
    assert.throws(() => loadWorkspaceConfig(root), /.env.development.local/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
```

- [x] **Step 2: Ejecutar las pruebas y comprobar el fallo rojo**

Run from `.worktrees/gestion-locales`:

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin TMPDIR=/private/tmp /usr/local/bin/node --test scripts/run-gestion-locales-isolated.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `run-gestion-locales-isolated.mjs`.

- [x] **Step 3: Implementar el wrapper mínimo**

Create `scripts/run-gestion-locales-isolated.mjs`:

```js
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const ALLOWED_LOCAL_KEYS = new Set([
  'SESSION_SECRET',
  'GESTION_LOCALES_ENV',
  'PORT',
]);

const NEXT_ENV_FILES_NOT_ALLOWED = [
  '.env',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
  '.env.test',
  '.env.test.local',
];

export function parseLocalEnv(source) {
  const result = {};
  for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) throw new Error(`Línea dotenv inválida: ${index + 1}`);
    result[match[1]] = match[2];
  }
  return result;
}

export function validateLocalConfig(config) {
  for (const key of Object.keys(config)) {
    if (!ALLOWED_LOCAL_KEYS.has(key)) {
      throw new Error(`Variable no permitida en el entorno aislado: ${key}`);
    }
  }
  if (config.GESTION_LOCALES_ENV !== 'local-isolated') {
    throw new Error('GESTION_LOCALES_ENV debe ser local-isolated');
  }
  if (!config.SESSION_SECRET || config.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET local debe tener al menos 32 caracteres');
  }
  if (config.PORT && !/^\d+$/.test(config.PORT)) {
    throw new Error('PORT debe ser numérico');
  }
  return config;
}

export function loadWorkspaceConfig(root) {
  for (const filename of NEXT_ENV_FILES_NOT_ALLOWED) {
    if (existsSync(join(root, filename))) {
      throw new Error(`Archivo de entorno no permitido: ${filename}`);
    }
  }
  const localPath = join(root, '.env.local');
  if (!existsSync(localPath)) throw new Error('Falta .env.local aislado');
  return validateLocalConfig(parseLocalEnv(readFileSync(localPath, 'utf8')));
}

export function buildIsolatedEnv(parentEnv, localConfig) {
  const env = {
    PATH: parentEnv.PATH || '/usr/local/bin:/usr/bin:/bin',
    TMPDIR: parentEnv.TMPDIR || tmpdir(),
    NODE_ENV: 'development',
    NEXT_TELEMETRY_DISABLED: '1',
    NPM_CONFIG_CACHE: join(parentEnv.TMPDIR || tmpdir(), 'finanzaoca-gestion-locales-npm-cache'),
    ...localConfig,
  };
  validateLocalConfig({
    SESSION_SECRET: env.SESSION_SECRET,
    GESTION_LOCALES_ENV: env.GESTION_LOCALES_ENV,
    ...(env.PORT ? { PORT: env.PORT } : {}),
  });
  return env;
}

async function main() {
  const root = process.cwd();
  const localConfig = loadWorkspaceConfig(root);
  const isolatedEnv = buildIsolatedEnv(process.env, localConfig);
  const forbiddenForwarded = Object.keys(isolatedEnv).filter(key =>
    /^(SUPABASE_|USER_PROFILES_|GOOGLE_|SHEET_|RESEND_|ANTHROPIC_|PREDICTHQ_|CRON_)/.test(key),
  );
  if (forbiddenForwarded.length) {
    throw new Error(`Preflight falló: ${forbiddenForwarded.join(', ')}`);
  }

  const [command, ...args] = process.argv.slice(2);
  console.log(`[isolated-env] preflight ok; keys=${Object.keys(isolatedEnv).sort().join(',')}`);
  if (!command || command === '--check') return;

  const child = spawn(command, args, { cwd: root, env: isolatedEnv, stdio: 'inherit' });
  child.on('error', error => {
    console.error(`[isolated-env] no se pudo iniciar ${command}: ${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}

const isMain = process.argv[1]
  && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) main().catch(error => {
  console.error(`[isolated-env] ${error.message}`);
  process.exitCode = 1;
});
```

- [x] **Step 4: Crear las configuraciones segura y de ejemplo**

Create `.env.gestion-locales.example`:

```dotenv
# Copiar solamente dentro del worktree como .env.local.
GESTION_LOCALES_ENV=local-isolated
SESSION_SECRET=local-only-<base-commit>-gestion-locales
PORT=3100
```

Replace `<base-commit>` with the recorded worktree base commit, producing a unique local-only value. Create the ignored `.env.local` with those safe values. Do not copy or open the main worktree's `.env.local`.

- [x] **Step 5: Ejecutar las pruebas y el preflight**

Run:

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin TMPDIR=/private/tmp /usr/local/bin/node --test scripts/run-gestion-locales-isolated.test.mjs
env -i PATH=/usr/local/bin:/usr/bin:/bin TMPDIR=/private/tmp /usr/local/bin/node scripts/run-gestion-locales-isolated.mjs --check
```

Recorded result: 13 tests PASS. Preflight prints only `GESTION_LOCALES_ENV`, `NEXT_TELEMETRY_DISABLED`, `NODE_ENV`, `NPM_CONFIG_CACHE`, `PATH`, `PORT`, `SESSION_SECRET` and `TMPDIR` as key names.

- [x] **Step 6: Commit del guard**

Run:

```bash
git add .env.gestion-locales.example scripts/run-gestion-locales-isolated.mjs scripts/run-gestion-locales-isolated.test.mjs
git commit -m "chore: add isolated development environment guard"
```

Expected: `.env.local` remains untracked/ignored and is not part of the commit.

### Task 3: Instalar dependencias y obtener la línea base

**Files:**
- Verify: `.worktrees/gestion-locales/package-lock.json`
- Verify: `.worktrees/gestion-locales/package.json`

- [x] **Step 1: Instalar con el wrapper saneado**

Run from `.worktrees/gestion-locales`:

```bash
/usr/local/bin/node scripts/run-gestion-locales-isolated.mjs /usr/local/bin/npm ci
```

Expected: exit `0`; `package-lock.json` remains unchanged.

If the command exits nonzero or changes `package-lock.json`, stop immediately and report the baseline failure before running any later step.

- [x] **Step 2: Ejecutar la suite nativa del guard otra vez**

Run:

```bash
/usr/local/bin/node scripts/run-gestion-locales-isolated.mjs /usr/local/bin/node --test scripts/run-gestion-locales-isolated.test.mjs
```

Expected: 13 tests PASS. If any test fails, stop immediately and report it before running the existing suite.

- [x] **Step 3: Ejecutar la suite existente**

Run:

```bash
/usr/local/bin/node scripts/run-gestion-locales-isolated.mjs /usr/local/bin/npm test
```

Expected: exit `0`, with the existing Vitest suite reporting zero failures.

If the command exits nonzero, stop immediately and report the failing tests before running the linter.

- [x] **Step 4: Ejecutar el linter existente**

Run:

```bash
/usr/local/bin/node scripts/run-gestion-locales-isolated.mjs /usr/local/bin/npm run lint
```

Original expected result: exit `0`, with zero ESLint errors.

Recorded baseline on 2026-11-25: exit `1`, with 76 errors and 27 warnings in pre-existing files outside the isolated-environment changes. The application suite still passed 45/45 tests and the guard passed 13/13 tests. With explicit user authorization, this inherited lint debt does not block Task 4. From this point forward, every changed source file must pass targeted ESLint, while the global lint result remains recorded without applying unrelated fixes.

- [x] **Step 5: Aplicar la regla de baseline**

Record command, exit code and concise result for each baseline check. Do not implement unrelated lint fixes. Continue only under the explicit inherited-lint exception documented in Step 4.

### Task 4: Levantar y comprobar la superficie segura

**Files:**
- Verify: `.worktrees/gestion-locales/src/app/login/page.tsx`
- Verify: `.worktrees/gestion-locales/src/middleware.ts`

- [x] **Step 1: Iniciar Next.js mediante el wrapper**

Run in a persistent terminal from `.worktrees/gestion-locales`. The macOS sandbox policy denies every outbound network connection for the server and its descendants while retaining local inbound access:

```bash
/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network-outbound)' /usr/local/bin/node scripts/run-gestion-locales-isolated.mjs /usr/local/bin/npm run dev -- --webpack --hostname 127.0.0.1 --port 3100
```

Expected: Next.js reports ready at `http://127.0.0.1:3100` and the preflight lists only allowed key names. If the sandboxed server cannot start, stop and report the incompatibility; do not retry without the deny policy.

Recorded diagnostic: the default Turbopack path returned HTTP 500 because its PostCSS helper process could not initialize under `sandbox-exec`. Changing only the bundler to the supported `--webpack` option produced HTTP 200 while preserving the same outbound-deny policy. Webpack is therefore the required development bundler for this isolated environment.

- [x] **Step 2: Solicitar únicamente `/login`**

Run in another terminal:

```bash
/usr/bin/curl --fail --silent --show-error --output /private/tmp/finanzaoca-gestion-locales-login.html http://127.0.0.1:3100/login
```

Expected: exit `0`; the response is the FinanzaOca login page.

- [x] **Step 3: Verificar sockets del proceso servidor**

Run:

```bash
gestion_locales_server_pid=$(/usr/sbin/lsof -nP -iTCP:3100 -sTCP:LISTEN -t | head -n 1)
/usr/sbin/lsof -nP -a -p "$gestion_locales_server_pid" -iTCP
```

Expected: the process only listens on `127.0.0.1:3100`. The absence of outbound traffic is enforced by `sandbox-exec`; the socket snapshot is supporting evidence for the local listener, not proof about previously closed connections.

- [x] **Step 4: Revisar logs del servidor**

Expected: no successful external connections and no requests or errors mention Supabase, Google Sheets, Resend, Anthropic or PredictHQ. Next attempted to resolve Google Fonts three times; the outbound-deny policy blocked every attempt with `ENOTFOUND` and Next used its local fallback font. Stop the server after capturing the result.

- [x] **Step 5: Revertir únicamente el cambio generado por Next.js**

Run:

```bash
git diff -- next-env.d.ts
```

Expected: if Next.js changed the file, the only diff replaces `./.next/types/routes.d.ts` with `./.next/dev/types/routes.d.ts`. If any other line changed, stop and report it. Restore only that generated line with `apply_patch`:

```diff
*** Begin Patch
*** Update File: next-env.d.ts
@@
-import "./.next/dev/types/routes.d.ts";
+import "./.next/types/routes.d.ts";
*** End Patch
```

Run `git diff -- next-env.d.ts` again. Expected: no output.

### Task 5: Registrar el entorno listo

**Files:**
- Create: `.worktrees/gestion-locales/docs/gestion-locales-environment-status.md`

- [x] **Step 1: Crear el informe con evidencia real**

El [estado del entorno](../../gestion-locales-environment-status.md) registra la evidencia de la prueba, el comando de arranque y el checklist del siguiente incremento.

- [x] **Step 2: Verificar que no se rastrea `.env.local`**

Run:

```bash
git check-ignore -v .env.local
git status --short
git diff --check
```

Expected: `.env.local` is ignored. The status document and the updates to this plan are the only changes for this step.

- [x] **Step 3: Commit del estado validado**

Run:

```bash
git add docs/gestion-locales-environment-status.md docs/superpowers/plans/2026-11-25-gestion-locales-development-environment.md
git commit -m "docs: record isolated environment baseline"
```

- [x] **Step 4: Verificación final**

Run:

```bash
git status --short
git log -3 --oneline --decorate
```

Expected: the worktree is clean, the two environment commits are on `codex/gestion-locales`, and the primary worktree still retains its unrelated local changes.

## Qué sigue después de este plan

Con el entorno validado, el siguiente bloque será una especificación separada para la pantalla de selección de áreas y el selector permanente. No se conectará Supabase staging hasta que exista un proyecto separado y se apruebe su identidad de staging.
