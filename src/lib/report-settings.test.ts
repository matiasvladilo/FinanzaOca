// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import { getReportSettings } from './report-settings';

const get = vi.hoisted(() => vi.fn());
vi.mock('@netlify/blobs', () => ({ getStore: () => ({ get }) }));
afterEach(() => { get.mockReset(); vi.restoreAllMocks(); });

test('la lectura exigida por el cron propaga un fallo de Netlify Blobs', async () => {
  get.mockRejectedValueOnce(new Error('Fallo simulado de almacenamiento'));
  await expect(getReportSettings({ requireStore: true })).rejects.toThrow('Fallo simulado');
});

test('la lectura exigida por el cron conserva una programación desactivada', async () => {
  get.mockResolvedValueOnce({ weeklyEnabled: false, monthlyEnabled: true });
  await expect(getReportSettings({ requireStore: true })).resolves.toEqual({ weeklyEnabled: false, monthlyEnabled: true });
});
