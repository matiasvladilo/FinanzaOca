import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_LOCAL_KEYS = new Set([
  'SESSION_SECRET',
  'GESTION_LOCALES_ENV',
  'PORT',
  'GESTION_LOCALES_CORTE_GASTOS',
  'GESTION_LOCALES_ANALISIS_FICTICIO',
]);

const FORBIDDEN_WORKSPACE_FILES = [
  '.env',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
  '.env.test',
  '.env.test.local',
];

const FORBIDDEN_INTEGRATION_PREFIXES = [
  'SUPABASE_',
  'USER_PROFILES_',
  'GOOGLE_',
  'SHEET_',
  'RESEND_',
  'ANTHROPIC_',
  'PREDICTHQ_',
  'CRON_',
];

export function parseLocalEnv(source) {
  const config = Object.create(null);

  for (const [index, line] of source.split(/\r?\n/u).entries()) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const assignment = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/u);
    if (!assignment) {
      throw new Error(`Malformed local environment assignment on line ${index + 1}`);
    }

    const key = assignment[1];
    if (Object.hasOwn(config, key)) {
      throw new Error(`Duplicate local environment key ${key} on line ${index + 1}`);
    }

    config[key] = assignment[2];
  }

  return config;
}

export function validateLocalConfig(config) {
  for (const key of Object.keys(config)) {
    if (!ALLOWED_LOCAL_KEYS.has(key)) {
      throw new Error(`Unapproved local environment key: ${key}`);
    }
  }

  if (config.GESTION_LOCALES_ENV !== 'local-isolated') {
    throw new Error('GESTION_LOCALES_ENV must be local-isolated');
  }

  if (config.GESTION_LOCALES_ANALISIS_FICTICIO !== undefined && config.GESTION_LOCALES_ANALISIS_FICTICIO !== '1') {
    throw new Error('GESTION_LOCALES_ANALISIS_FICTICIO must be 1 when configured');
  }
  if (config.GESTION_LOCALES_ANALISIS_FICTICIO === '1'
    && (typeof config.GESTION_LOCALES_CORTE_GASTOS !== 'string' || !config.GESTION_LOCALES_CORTE_GASTOS.trim())) {
    throw new Error('GESTION_LOCALES_CORTE_GASTOS is required for synthetic analysis');
  }

  if (typeof config.SESSION_SECRET !== 'string' || config.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters');
  }

  if (
    config.PORT !== undefined &&
    (!/^[1-9]\d*$/u.test(config.PORT) || Number(config.PORT) > 65535)
  ) {
    throw new Error('PORT must be an integer from 1 through 65535');
  }

  return config;
}

export function loadWorkspaceConfig(workspaceDirectory) {
  for (const fileName of FORBIDDEN_WORKSPACE_FILES) {
    if (existsSync(join(workspaceDirectory, fileName))) {
      throw new Error(`Forbidden workspace environment file: ${fileName}`);
    }
  }

  const localEnvPath = join(workspaceDirectory, '.env.local');
  if (!existsSync(localEnvPath)) {
    throw new Error('Missing required workspace environment file: .env.local');
  }

  return validateLocalConfig(parseLocalEnv(readFileSync(localEnvPath, 'utf8')));
}

export function buildIsolatedEnv(inheritedEnv, localConfig) {
  validateLocalConfig(localConfig);

  const temporaryDirectory =
    typeof inheritedEnv.TMPDIR === 'string' && isAbsolute(inheritedEnv.TMPDIR)
      ? inheritedEnv.TMPDIR
      : tmpdir();
  const environment = {
    PATH: inheritedEnv.PATH || '/usr/local/bin:/usr/bin:/bin',
    TMPDIR: temporaryDirectory,
    NODE_ENV: 'development',
    NEXT_TELEMETRY_DISABLED: '1',
    NPM_CONFIG_CACHE: join(temporaryDirectory, 'gestion-locales-npm-cache'),
  };

  for (const key of ALLOWED_LOCAL_KEYS) {
    if (localConfig[key] !== undefined) environment[key] = localConfig[key];
  }

  return environment;
}

function assertNoForbiddenIntegrationKeys(environment) {
  const forbiddenKey = Object.keys(environment).find((key) =>
    FORBIDDEN_INTEGRATION_PREFIXES.some((prefix) => key.startsWith(prefix)),
  );

  if (forbiddenKey) {
    throw new Error(`Forbidden integration key reached isolated environment: ${forbiddenKey}`);
  }
}

async function runCli() {
  const config = loadWorkspaceConfig(process.cwd());
  const environment = buildIsolatedEnv(process.env, config);
  assertNoForbiddenIntegrationKeys(environment);

  console.log(`Isolated environment keys: ${Object.keys(environment).sort().join(', ')}`);

  const cliArguments = process.argv.slice(2);
  if (cliArguments.length === 1 && cliArguments[0] === '--check') {
    console.log('Isolated environment preflight succeeded.');
    return;
  }

  if (cliArguments[0] === '--') cliArguments.shift();
  if (cliArguments.length === 0) {
    throw new Error('Provide --check or a command to run');
  }

  const child = spawn(cliArguments[0], cliArguments.slice(1), {
    env: environment,
    stdio: 'inherit',
  });

  const forwardedSignals = ['SIGINT', 'SIGTERM'];
  const signalHandlers = new Map(
    forwardedSignals.map((signal) => [
      signal,
      () => {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      },
    ]),
  );

  for (const [signal, handler] of signalHandlers) process.on(signal, handler);

  let result;
  try {
    result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
  } finally {
    for (const [signal, handler] of signalHandlers) process.off(signal, handler);
  }

  if (result.signal) {
    process.kill(process.pid, result.signal);
    return;
  }

  process.exitCode = result.code ?? 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
