// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { POST as send } from './send-email/route';
import { POST as analyze } from './ai-analysis/route';
import { GET as readSettings, POST as saveSettings } from './settings/route';

const settings = vi.hoisted(() => ({ getReportSettings: vi.fn(), setReportSettings: vi.fn() }));
vi.mock('@/lib/report-settings', () => settings);

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'clave-de-prueba-para-vista-de-informes');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  vi.stubEnv('GESTION_LOCALES_STAGING_RELAY', '1');
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

async function request(path: string, method: 'GET' | 'POST') {
  const req = new NextRequest('http://127.0.0.1:3100/api/informes/' + path, {
    method, ...(method === 'POST' ? { body: JSON.stringify({ recipients: ['test@example.invalid'], weeklyEnabled: true }) } : {}),
  });
  req.cookies.set(SESSION_COOKIE, (await signSession({ username: 'admin-prueba', role: 'admin' }))!);
  return req;
}

test('la vista aislada bloquea el envío y el análisis externo', async () => {
  for (const response of [await send(await request('send-email', 'POST')), await analyze(await request('ai-analysis', 'POST'))]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ ok: false, vistaPrevia: true });
  }
});

test('la configuración de prueba es de solo lectura y nunca usa el almacenamiento de informes', async () => {
  const enabled = await readSettings(await request('settings', 'GET'));
  expect(await enabled.json()).toEqual({
    ok: true, vistaPrevia: true, settings: { weeklyEnabled: false, monthlyEnabled: false },
  });
  expect((await saveSettings(await request('settings', 'POST'))).status).toBe(409);
  expect(settings.getReportSettings).not.toHaveBeenCalled();
  expect(settings.setReportSettings).not.toHaveBeenCalled();
});
