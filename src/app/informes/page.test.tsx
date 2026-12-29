import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import InformesPage from './page';
import InformesLayout from './layout';

const emptyPeriod = {
  ventas: 0, gastos: 0, margen: 0, margenPct: 0, transacciones: 0, ticketPromedio: 0,
  porSucursal: {}, topProveedores: [], porDia: [],
};

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test('la vista previa se identifica en el informe y oculta el envío y la configuración de correo', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => url.startsWith('/api/informes/generate?') ? {
      ok: true, vistaPrevia: true, origenVentasProduccion: 'ficticio',
      filters: { fechaDesde: '2026-09-04', fechaHasta: '2026-09-05', sucursal: '', tipo: 'completo' },
      periodoAnterior: { fechaDesde: '2026-09-02', fechaHasta: '2026-09-03' },
      generatedAt: '2026-09-06T12:00:00Z', deltaVentas: 0, deltaGastos: 0, deltaMargen: 0,
      deltaTx: 0, insights: [], current: emptyPeriod, previous: emptyPeriod,
    } : { ok: true, settings: { weeklyEnabled: false, monthlyEnabled: false } },
  })));
  const { container } = render(<InformesPage />);

  const generate = screen.getByRole('button', { name: 'Generar informe' });
  await userEvent.click(generate);

  expect(await screen.findByRole('button', { name: 'Descargar informe' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Enviar por correo' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Automatización de informes' })).toBeNull();
  expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Ventas de Producción ficticias');

  vi.mocked(fetch).mockRejectedValueOnce(new Error('Fallo de prueba'));
  await userEvent.click(generate);
  expect(await screen.findByText('Error de conexión al servidor')).toBeInTheDocument();
  expect(container.querySelector('iframe')).toBeNull();
});

test('el entorno aislado no solicita la configuración de correo al abrir Informes', () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);

  render(<InformesLayout><InformesPage /></InformesLayout>);

  expect(screen.getByText('Vista previa de staging · Envío de correo desactivado')).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Producción' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Automatización de informes' })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

test('el informe exportable conserva como texto las etiquetas dinámicas', async () => {
  const nombre = '<b>Pan & Café</b>';
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  const fetcher = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      ok: true, vistaPrevia: true,
      filters: { fechaDesde: '2026-09-04', fechaHasta: '2026-09-05', sucursal: '', tipo: 'completo' },
      periodoAnterior: { fechaDesde: '2026-09-02', fechaHasta: '2026-09-03' },
      generatedAt: '2026-09-06T12:00:00Z', deltaVentas: 0, deltaGastos: 0, deltaMargen: 0,
      deltaTx: 0, insights: [], previous: emptyPeriod,
      current: { ...emptyPeriod, topProveedores: [{ nombre, monto: 50, pct: 100 }] },
      mermaData: { totalMerma: 50, porLocal: [], porTipo: [{ tipo: nombre, monto: 50, pct: 100 }] },
      produccionData: { totalPedidos: 1, topProductos: [{ nombre, categoria: nombre, unidades: 1, ingresos: 50 }] },
      proyeccion: { porSucursal: [{ nombre, ventasActuales: 50, promedioDiario: 50, ventasProyectadasMes: 50 }] },
    }),
  }));
  vi.stubGlobal('fetch', fetcher);
  render(<InformesLayout><InformesPage /></InformesLayout>);
  await userEvent.selectOptions(screen.getByRole('combobox'), 'Producción');
  await userEvent.click(screen.getByRole('button', { name: 'Generar informe' }));

  const html = (await screen.findByTitle('Informe de gestión')).getAttribute('srcdoc');
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('sucursal=Producci%C3%B3n'), expect.anything());
  expect(html).not.toContain(nombre);
  expect(html?.match(/&lt;b&gt;Pan &amp; Café&lt;\/b&gt;/g)).toHaveLength(5);
});
