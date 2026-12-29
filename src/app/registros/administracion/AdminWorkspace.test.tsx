import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import type { TransferRecord } from '@/lib/gestion-locales/transfer-contract';

const apiPath = '/api/gestion-locales/administracion';
const invoice: InvoiceRecord = {
  id: 'a8dddc1a-de66-4d6d-abad-0581f2578b43', sucursal: 'bilbao', fecha: '2026-12-01', fechaEmision: '2026-12-15',
  tipo: 'GASTO', proveedor: 'Molino del Sur', totalFactura: 12500, mes: 12, estado: 'registrada', solicitud: 'anulacion',
  revision: 2, subtipo: 'Factura', numeroCheque: null, medioPago: null, informacionPago: null, numeroFactura: 'A-12',
  creadoPor: 'local-prueba', creadoEn: '2026-12-01T16:30:00Z',
};
const requestedInvoice = {
  modulo: 'facturas', registro: invoice, solicitadoEn: '2026-12-02T17:30:00Z', motivo: 'Factura duplicada', solicitadoPor: 'local-prueba',
};
const transfer: TransferRecord = {
  id: 'b8dddc1a-de66-4d6d-abad-0581f2578b43', tipo: 'interno', origen: 'bilbao', destino: 'la-reina',
  monto: 12000, fechaImputacion: '2026-12-12', facturaId: null, observacion: null, estado: 'pendiente',
  creadoPor: 'local-prueba', confirmadoPor: null, creadoEn: '2026-12-12T17:30:00Z', confirmadoEn: null,
  actualizadoEn: '2026-12-12T17:30:00Z', revision: 0,
};

function response(body: object, ok = true) {
  return { ok, json: async () => body };
}

function list(registros: unknown[] = [], siguiente?: string) {
  return response({ registros, hayMas: Boolean(siguiente), siguiente });
}

afterEach(() => vi.unstubAllGlobals());

test('abre Por revisar con los datos de la solicitud y enlaces al historial', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(list([requestedInvoice]));
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);

  expect(screen.getByRole('tab', { name: 'Por revisar', selected: true })).toBeInTheDocument();
  expect(await screen.findByText('Factura duplicada')).toBeInTheDocument();
  expect(screen.getByText('local-prueba')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Revisar.*Molino del Sur/ })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Historial.*Molino del Sur/ })).toHaveAttribute('href', `/registros/historial?modulo=facturas&registro=${invoice.id}`);
  expect(fetchImpl.mock.calls[0][0]).toBe(`${apiPath}?vista=por-revisar`);
});

test('conserva los filtros de Facturas al cambiar de pestaña y omite los vacíos', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(list());
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  await user.click(screen.getByRole('tab', { name: 'Facturas' }));
  await user.selectOptions(screen.getByLabelText('Sucursal'), 'bilbao');
  await user.type(screen.getByLabelText('Proveedor'), 'Molino');
  await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  const filtered = `${apiPath}?vista=facturas&sucursal=bilbao&proveedor=Molino`;
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe(filtered));

  await user.click(screen.getByRole('tab', { name: 'Merma' }));
  expect(screen.getByLabelText('Sucursal')).toHaveValue('');
  expect(screen.getByLabelText('Producto')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Facturas' }));
  expect(screen.getByLabelText('Proveedor')).toHaveValue('Molino');
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe(filtered));
});

test('sugiere proveedores del catálogo y limpia el valor visible con los filtros', async () => {
  const fetchImpl = vi.fn(async (url: string) => url.includes('/catalogos')
    ? response({ entradas: [{ id: 'colun', valor: 'Colun', estado: 'aprobado' }] })
    : list());
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  await user.click(screen.getByRole('tab', { name: 'Facturas' }));
  const provider = screen.getByRole('combobox', { name: 'Proveedor' });
  await user.type(provider, 'un');
  expect(await screen.findByRole('option', { name: 'Colun' })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(provider).toHaveValue('Colun');
  await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  expect(fetchImpl.mock.lastCall?.[0]).toBe(`${apiPath}?vista=facturas&proveedor=Colun`);
  await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
  expect(provider).toHaveValue('');
  expect(fetchImpl.mock.lastCall?.[0]).toBe(`${apiPath}?vista=facturas`);
});

test('avanza y retrocede por el cursor de solicitudes y permite reintentar', async () => {
  const fetchImpl = vi.fn()
    .mockResolvedValueOnce(response({ message: 'El listado no está disponible.' }, false))
    .mockResolvedValue(list([requestedInvoice], 'pagina+2'));
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  expect(await screen.findByRole('alert')).toHaveTextContent('El listado no está disponible.');
  await user.click(screen.getByRole('button', { name: 'Reintentar' }));
  await user.click(await screen.findByRole('button', { name: 'Siguiente' }));
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe(`${apiPath}?vista=por-revisar&cursor=pagina%2B2`));
  await user.click(await screen.findByRole('button', { name: 'Anterior' }));
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe(`${apiPath}?vista=por-revisar`));
});

test('recarga la bandeja al rechazar una solicitud desde el detalle existente', async () => {
  let resolved = false;
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      resolved = true;
      return response({ ok: true });
    }
    if (url.startsWith(apiPath)) return list(resolved ? [] : [requestedInvoice]);
    return response({ eventos: [], hayMas: false });
  });
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  await user.click(await screen.findByRole('button', { name: /Revisar.*Molino del Sur/ }));
  await user.click(screen.getByRole('button', { name: 'Rechazar solicitud' }));
  await user.type(screen.getByLabelText('Motivo'), 'Se verificó el folio');
  await user.click(screen.getByRole('button', { name: 'Confirmar rechazo' }));
  expect(await screen.findByText('Solicitud rechazada.')).toBeInTheDocument();
  expect(await screen.findByText('No hay solicitudes pendientes.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Revisar.*Molino del Sur/ })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Solicitudes pendientes' })).toHaveFocus();
});

test('usa los permisos de administración al abrir un traspaso pendiente', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (
    url.startsWith(`${apiPath}?vista=traspasos`) ? list([{ modulo: 'traspasos', registro: transfer }]) : response({ eventos: [], registros: [], hayMas: false })
  )));
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  screen.getByRole('tab', { name: 'Por revisar' }).focus();
  await user.keyboard('{End}');
  expect(screen.getByRole('tab', { name: 'Traspasos financieros' })).toHaveFocus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('button', { name: /Ver detalle.*Traspaso interno/ }));
  expect(screen.getByRole('button', { name: 'Cancelar traspaso' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirmar traspaso' })).toBeNull();
});

test('consolida una factura desde el historial y la deja en verde', async () => {
  const listed = { modulo: 'facturas', registro: { ...invoice, solicitud: null, numeroCheque: '00042', medioPago: 'Cheque' } };
  const fetchImpl = vi.fn(async (url: string) => url.endsWith('/consolidar') ? response({ consolidada: true }) : list([listed]));
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  await user.click(screen.getByRole('tab', { name: 'Facturas' }));
  expect(await screen.findByText(/Cheque 00042/)).toBeInTheDocument();
  const button = screen.getByRole('button', { name: 'Consolidar Molino del Sur' });
  expect(button).toHaveAttribute('aria-pressed', 'false');
  await user.click(button);

  const done = await screen.findByRole('button', { name: /^Consolidada Molino del Sur/ });
  expect(done).toHaveAttribute('aria-pressed', 'true');
  expect(done.closest('tr')).toHaveAttribute('data-consolidada', 'true');
  const post = fetchImpl.mock.calls.find(([url]) => url.endsWith('/consolidar')) as unknown as [string, RequestInit];
  expect(JSON.parse(String(post[1].body))).toEqual({ id: invoice.id, sucursal: 'bilbao', consolidada: true });
});

test('filtra por consolidación y por número de cheque', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(list());
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  await user.click(screen.getByRole('tab', { name: 'Facturas' }));
  await user.selectOptions(screen.getByLabelText('Consolidación bancaria'), 'no');
  await user.type(screen.getByLabelText('Número de cheque'), '0042');
  await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe(`${apiPath}?vista=facturas&consolidacion=no&cheque=0042`));
});

test('el filtro de consolidación se aplica al elegirlo y saca la factura que deja de cumplirlo', async () => {
  const listed = { modulo: 'facturas', registro: { ...invoice, solicitud: null } };
  const fetchImpl = vi.fn(async (url: string) => url.endsWith('/consolidar') ? response({ consolidada: true }) : list([listed]));
  vi.stubGlobal('fetch', fetchImpl);
  const { default: AdminWorkspace } = await import('./AdminWorkspace');
  render(<AdminWorkspace />);
  const user = userEvent.setup();

  await user.click(screen.getByRole('tab', { name: 'Facturas' }));
  await user.selectOptions(screen.getByLabelText('Consolidación bancaria'), 'no');
  // Sin apretar "Aplicar filtros".
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe(`${apiPath}?vista=facturas&consolidacion=no`));

  await user.click(await screen.findByRole('button', { name: 'Consolidar Molino del Sur' }));
  expect(await screen.findByText('Molino del Sur quedó consolidada.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Molino del Sur/ })).not.toBeInTheDocument();
});
