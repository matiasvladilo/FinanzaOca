import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildIsolatedEnv,
  loadWorkspaceConfig,
  parseLocalEnv,
  validateLocalConfig,
} from './run-gestion-locales-isolated.mjs';
import { buildPreviewEnvironment } from './run-gestion-locales-preview.mjs';

const validConfig = {
  GESTION_LOCALES_ENV: 'local-isolated',
  SESSION_SECRET: 'local-only-test-secret-1234567890',
  PORT: '3100',
};

const wrapperPath = fileURLToPath(new URL('./run-gestion-locales-isolated.mjs', import.meta.url));
const integrationSecret = 'local-only-integration-secret-never-log-this-value';

function createIntegrationWorkspace() {
  const workspace = mkdtempSync(join(tmpdir(), 'gestion-locales-cli-'));
  writeFileSync(
    join(workspace, '.env.local'),
    `GESTION_LOCALES_ENV=local-isolated\nSESSION_SECRET=${integrationSecret}\nPORT=3100\n`,
  );
  return workspace;
}

function spawnWrapper(workspace, arguments_) {
  return spawn(process.execPath, [wrapperPath, ...arguments_], {
    cwd: workspace,
    env: {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      TMPDIR: tmpdir(),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function waitForExit(child, timeoutMilliseconds = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for process exit')), timeoutMilliseconds);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

function waitForStdoutMatch(child, pattern, timeoutMilliseconds = 5000) {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for stdout matching ${pattern}`)),
      timeoutMilliseconds,
    );
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(pattern);
      if (match) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolve(match);
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', onData);
  });
}

async function runWrapper(workspace, arguments_) {
  const child = spawnWrapper(workspace, arguments_);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const result = await waitForExit(child);
  return { ...result, stdout, stderr };
}

test('parseLocalEnv parses comments and simple dotenv assignments', () => {
  const result = parseLocalEnv(`
# local-only configuration
GESTION_LOCALES_ENV=local-isolated
SESSION_SECRET=local-only-test-secret-1234567890

PORT=3100
`);

  assert.deepEqual({ ...result }, validConfig);
});

test('parseLocalEnv preserves __proto__ so validation rejects it as unapproved', () => {
  const parsed = parseLocalEnv(`
GESTION_LOCALES_ENV=local-isolated
SESSION_SECRET=local-only-test-secret-1234567890
__proto__=unsafe
`);

  assert.equal(Object.hasOwn(parsed, '__proto__'), true);
  assert.throws(() => validateLocalConfig(parsed), /__proto__/);
});

test('parseLocalEnv rejects duplicate keys with the duplicate line number', () => {
  assert.throws(
    () => parseLocalEnv('PORT=3100\n# repeated by mistake\nPORT=3200\n'),
    /Duplicate.*PORT.*line 3/i,
  );
});

test('validateLocalConfig rejects SUPABASE_URL and every unapproved key', () => {
  assert.throws(
    () => validateLocalConfig({ ...validConfig, SUPABASE_URL: 'https://example.invalid' }),
    /SUPABASE_URL/,
  );
  assert.throws(
    () => validateLocalConfig({ ...validConfig, UNAPPROVED_SETTING: 'value' }),
    /UNAPPROVED_SETTING/,
  );
});

test('validateLocalConfig rejects a non-isolated environment marker', () => {
  assert.throws(
    () => validateLocalConfig({ ...validConfig, GESTION_LOCALES_ENV: 'development' }),
    /GESTION_LOCALES_ENV.*local-isolated/,
  );
});

test('validateLocalConfig accepts only integer ports from 1 through 65535', () => {
  assert.throws(() => validateLocalConfig({ ...validConfig, PORT: '0' }), /PORT.*1.*65535/);
  assert.throws(() => validateLocalConfig({ ...validConfig, PORT: '65536' }), /PORT.*1.*65535/);
  assert.equal(validateLocalConfig({ ...validConfig, PORT: '65535' }).PORT, '65535');
});

test('allows workspace preview settings through both launchers without inheriting credentials', () => {
  const workspaceConfig = {
    ...validConfig,
    GESTION_LOCALES_ANALISIS_FICTICIO: '1',
    GESTION_LOCALES_CORTE_GASTOS: '{"la-reina":"2026-09-04","bilbao":"2026-09-04"}',
  };
  const workspace = createIntegrationWorkspace();

  try {
    writeFileSync(join(workspace, '.env.local'), Object.entries(workspaceConfig).map(([key, value]) => `${key}=${value}`).join('\n'));
    const config = loadWorkspaceConfig(workspace);
    const isolated = buildIsolatedEnv({
      GESTION_LOCALES_ANALISIS_FICTICIO: 'unsafe',
      GESTION_LOCALES_CORTE_GASTOS: 'unsafe',
      GOOGLE_PRIVATE_KEY: 'must-not-survive',
      SUPABASE_SERVICE_ROLE_KEY: 'must-not-survive',
    }, config);
    const preview = buildPreviewEnvironment(isolated, config);

    assert.equal(preview.NODE_ENV, 'development');
    assert.equal(preview.GESTION_LOCALES_STAGING_RELAY, '1');
    assert.equal(preview.GESTION_LOCALES_ANALISIS_FICTICIO, workspaceConfig.GESTION_LOCALES_ANALISIS_FICTICIO);
    assert.equal(preview.GESTION_LOCALES_CORTE_GASTOS, workspaceConfig.GESTION_LOCALES_CORTE_GASTOS);
    assert.equal(preview.GOOGLE_PRIVATE_KEY, undefined);
    assert.equal(preview.SUPABASE_SERVICE_ROLE_KEY, undefined);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('rejects every configured synthetic analysis flag except literal 1', () => {
  for (const value of ['', '0', 'true', 1]) {
    assert.throws(() => validateLocalConfig({ ...validConfig, GESTION_LOCALES_ANALISIS_FICTICIO: value }),
      /GESTION_LOCALES_ANALISIS_FICTICIO/u);
  }
});

test('requires a configured cutoff before enabling synthetic analysis', () => {
  assert.throws(() => validateLocalConfig({ ...validConfig, GESTION_LOCALES_ANALISIS_FICTICIO: '1' }),
    /GESTION_LOCALES_CORTE_GASTOS/u);
});

test('buildIsolatedEnv removes inherited integration secrets and preserves the local marker', () => {
  const parentEnv = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    TMPDIR: '/private/tmp',
    SUPABASE_SERVICE_ROLE_KEY: 'must-not-survive',
    GOOGLE_PRIVATE_KEY: 'must-not-survive',
  };

  const result = buildIsolatedEnv(parentEnv, validConfig);

  assert.equal(result.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(result.GOOGLE_PRIVATE_KEY, undefined);
  assert.equal(result.NODE_ENV, 'development');
  assert.equal(result.NEXT_TELEMETRY_DISABLED, '1');
  assert.equal(result.GESTION_LOCALES_ENV, 'local-isolated');
  assert.deepEqual(Object.keys(result).sort(), [
    'GESTION_LOCALES_ENV',
    'NEXT_TELEMETRY_DISABLED',
    'NODE_ENV',
    'NPM_CONFIG_CACHE',
    'PATH',
    'PORT',
    'SESSION_SECRET',
    'TMPDIR',
  ]);
});

test('buildIsolatedEnv replaces empty operational paths with safe absolute defaults', () => {
  const result = buildIsolatedEnv({ PATH: '', TMPDIR: '' }, validConfig);

  assert.equal(result.PATH, '/usr/local/bin:/usr/bin:/bin');
  assert.equal(result.TMPDIR, tmpdir());
  assert.equal(isAbsolute(result.NPM_CONFIG_CACHE), true);
});

test('buildIsolatedEnv replaces a non-absolute TMPDIR and keeps its cache absolute', () => {
  const result = buildIsolatedEnv(
    { PATH: '/custom/bin', TMPDIR: 'relative-temporary-directory' },
    validConfig,
  );

  assert.equal(result.PATH, '/custom/bin');
  assert.equal(result.TMPDIR, tmpdir());
  assert.equal(isAbsolute(result.NPM_CONFIG_CACHE), true);
});

test('loadWorkspaceConfig rejects additional Next environment files', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'gestion-locales-env-'));

  try {
    writeFileSync(
      join(workspace, '.env.local'),
      'GESTION_LOCALES_ENV=local-isolated\nSESSION_SECRET=local-only-test-secret-1234567890\nPORT=3100\n',
    );
    writeFileSync(join(workspace, '.env.development.local'), 'NEXT_PUBLIC_FLAG=unsafe\n');

    assert.throws(() => loadWorkspaceConfig(workspace), /.env.development.local/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('CLI --check succeeds without disclosing the local secret value', async () => {
  const workspace = createIntegrationWorkspace();

  try {
    const result = await runWrapper(workspace, ['--check']);

    assert.deepEqual({ code: result.code, signal: result.signal }, { code: 0, signal: null });
    assert.match(result.stdout, /preflight succeeded/i);
    const combinedOutput = `${result.stdout}${result.stderr}`;
    assert.equal(combinedOutput.includes(integrationSecret), false);
    assert.equal(combinedOutput.includes('local-isolated'), false);
    assert.equal(combinedOutput.includes('3100'), false);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('CLI preserves an ordinary child exit code', async () => {
  const workspace = createIntegrationWorkspace();

  try {
    const result = await runWrapper(workspace, ['--', process.execPath, '-e', 'process.exit(7)']);

    assert.deepEqual({ code: result.code, signal: result.signal }, { code: 7, signal: null });
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('CLI forwards SIGTERM to its child and then terminates by SIGTERM', { timeout: 10000 }, async () => {
  const workspace = createIntegrationWorkspace();
  const markerPath = join(workspace, 'child-received-sigterm');
  const childSource = `
const { writeFileSync } = require('node:fs');
const markerPath = process.argv[1];
process.on('SIGTERM', () => {
  writeFileSync(markerPath, 'SIGTERM');
  process.removeAllListeners('SIGTERM');
  process.kill(process.pid, 'SIGTERM');
});
console.log('CHILD_READY:' + process.pid);
setInterval(() => {}, 1000);
`;
  const wrapper = spawnWrapper(workspace, [
    '--',
    process.execPath,
    '-e',
    childSource,
    markerPath,
  ]);
  const wrapperExit = waitForExit(wrapper);
  let childPid;

  try {
    const readyMatch = await waitForStdoutMatch(wrapper, /CHILD_READY:(\d+)/u);
    childPid = Number(readyMatch[1]);
    wrapper.kill('SIGTERM');

    const result = await wrapperExit;
    assert.deepEqual(result, { code: null, signal: 'SIGTERM' });
    assert.equal(existsSync(markerPath), true);
    assert.equal(readFileSync(markerPath, 'utf8'), 'SIGTERM');
  } finally {
    if (wrapper.exitCode === null && wrapper.signalCode === null) wrapper.kill('SIGKILL');
    if (childPid !== undefined) {
      try {
        process.kill(childPid, 'SIGKILL');
      } catch (error) {
        if (error?.code !== 'ESRCH') throw error;
      }
    }
    rmSync(workspace, { recursive: true, force: true });
  }
});
