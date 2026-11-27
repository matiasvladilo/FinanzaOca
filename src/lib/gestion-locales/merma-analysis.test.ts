import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadMermaAnalysisRows } from './analysis-store';

vi.mock('server-only', () => ({}));
vi.mock('./analysis-store', () => ({ loadMermaAnalysisRows: vi.fn() }));

beforeEach(() => {
  vi.stubEnv('GESTION_LOCALES_CORTE_GASTOS', JSON.stringify({ 'la-reina': '2026-09-01', bilbao: '2026-09-03' }));
  vi.mocked(loadMermaAnalysisRows).mockReset().mockResolvedValue([
    { id: 'uno', branch: 'la-reina', producto: 'Pan de prueba', tipo: 'Vencimiento', monto: 8_000, fecha: '2026-09-04' },
    { id: 'dos', branch: 'bilbao', producto: 'Fruta de prueba', tipo: 'vencimiento', monto: 5_000, fecha: '2026-09-08' },
    { id: 'tres', branch: 'bilbao', producto: 'Bebida fuera de corte', tipo: 'Rotura', monto: 50_000, fecha: '2026-09-02' },
    { id: 'cuatro', branch: 'pt', producto: 'Puente sin corte', tipo: 'Rotura', monto: 90_000, fecha: '2026-09-05' },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

test('combina mermas por corte, conserva agosto y agrega septiembre sin duplicados ni sucursales fuera del alcance', async () => {
  const { fetchPreviewMermaForReport, loadPreviewMermaRows } = await import('./merma-analysis');
  const agosto = await fetchPreviewMermaForReport('sesión', null, '2026-08-01', '2026-08-31');
  expect(agosto.totalMerma).toBe(10_000);
  const septiembre = await fetchPreviewMermaForReport('sesión', null, '2026-09-01', '2026-09-30');
  expect(septiembre.totalMerma).toBe(13_000);
  expect(septiembre.porTipo).toEqual([{ tipo: 'Vencimiento', monto: 13000, pct: 100 }]);
  expect(septiembre.porLocal.map(r => r.local)).toEqual(['La Reina', 'Bilbao']);
  const local = await loadPreviewMermaRows('sesión', 'bilbao');
  expect(local.map(({ local, origenDatos }) => [local, origenDatos])).toEqual([['Bilbao', 'sheets'], ['Bilbao', 'supabase']]);
  expect(loadMermaAnalysisRows).toHaveBeenLastCalledWith('sesión', 'bilbao', '2026-09-03');
});

test('agrupa tipos y descripciones de texto libre aunque coincidan con claves heredadas', async () => {
  vi.mocked(loadMermaAnalysisRows).mockResolvedValue([
    { id: 'a', branch: 'bilbao', producto: 'Constructor', tipo: 'Corporativo', monto: 3500, fecha: '2026-09-04' },
    { id: 'b', branch: 'bilbao', producto: 'Pan de prueba', tipo: 'Constructor', monto: 4000, fecha: '2026-09-04' },
  ]);
  const { fetchPreviewMermaForReport, loadPreviewMermaRows } = await import('./merma-analysis');
  const result = await fetchPreviewMermaForReport('sesión', 'bilbao', '2026-09-01', '2026-09-30');
  expect(result.porTipo).toEqual([
    { tipo: 'Constructor', monto: 4000, pct: 53 },
    { tipo: 'Corporativo', monto: 3500, pct: 47 },
  ]);
  expect((await loadPreviewMermaRows('sesión', 'bilbao')).find(row => row.id === 'a')?.producto).toBe('Constructor');
});
