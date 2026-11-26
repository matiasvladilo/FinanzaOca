import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import type { TransferEvent, TransferRecord } from '@/lib/gestion-locales/transfer-contract';
import TraspasosWorkspace from './TraspasosWorkspace';

const transfer: TransferRecord = {
  id: '0ea817f5-f019-41f9-bf66-da9dd739f5e0',
  tipo: 'interno',
  origen: 'bilbao',
  destino: 'la-reina',
  monto: 15000,
  fechaImputacion: '2026-11-26',
  facturaId: null,
  observacion: 'Distribución de un gasto compartido',
  estado: 'pendiente',
  creadoPor: 'origen-prueba',
  confirmadoPor: null,
  creadoEn: '2026-11-26T12:00:00Z',
  confirmadoEn: null,
  actualizadoEn: '2026-11-26T12:00:00Z',
  revision: 1,
};

const event: TransferEvent = {
  id: '87169c1e-ccb8-4a74-b14d-d6f457b950d8',
  tipo: 'created',
  actor: 'origen-prueba',
  motivo: null,
  anterior: null,
  actual: transfer,
  creadoEn: transfer.creadoEn,
  autorizacionPeriodo: false,
};

const invoice: InvoiceRecord = {
  id: 'bbd17c34-b1d8-4ea1-9c49-220dc21a2322',
  sucursal: 'bilbao',
  fecha: '2026-11-26',
  fechaEmision: '2026-11-24',
  tipo: 'GASTO',
  proveedor: 'Proveedor de Bilbao',
  totalFactura: 15000,
  mes: 11,
  estado: 'registrada',
  solicitud: null,
  revision: 1,
  subtipo: 'Factura',
  numeroCheque: null,
  medioPago: null,
  informacionPago: null,
  numeroFactura: '0008',
  creadoPor: 'origen-prueba',
  creadoEn: '2026-11-26T12:00:00Z',
};

afterEach(() => vi.unstubAllGlobals());

function mockApi({
  get,
  post,
  patch,
}: {
  get?: (query: URLSearchParams) => Promise<Response>;
  post?: (options: RequestInit) => Promise<Response>;
  patch?: (options: RequestInit) => Promise<Response>;
} = {}) {
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      return post?.(options) ?? Promise.resolve(Response.json({ id: transfer.id }, { status: 201 }));
    }
    if (options?.method === 'PATCH') return patch?.(options) ?? Promise.resolve(Response.json({ ok: true }));
    const query = new URL(url, 'http://localhost').searchParams;
    if (get) return get(query);
    if (query.has('traspaso')) return Promise.resolve(Response.json({ eventos: [event] }));
    return Promise.resolve(Response.json({ traspasos: [transfer] }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function submitted(fetchMock: ReturnType<typeof mockApi>, method: 'POST' | 'PATCH') {
  return fetchMock.mock.calls
    .filter(([, options]) => options?.method === method)
    .map(([, options]) => JSON.parse(String(options?.body)));
}

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByLabelText('Destino'), 'la-reina');
  await user.type(screen.getByLabelText('Monto (CLP)'), '15000');
  await user.type(screen.getByLabelText('Fecha de imputación'), '2026-11-26');
}

async function openTransfer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /Ver detalle.*Bilbao.*La Reina/ }));
  return screen.getByRole('region', { name: 'Detalle del traspaso' });
}

test('el local registra un traspaso interno con su origen fijo y una observación', async () => {
  const fetchMock = mockApi();
  const user = userEvent.setup();
  render(<TraspasosWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  await user.selectOptions(screen.getByLabelText('Tipo de traspaso'), 'interno');
  expect(screen.queryByRole('combobox', { name: 'Origen' })).not.toBeInTheDocument();
  expect(within(screen.getByLabelText('Destino')).queryByRole('option', { name: 'Bilbao' })).not.toBeInTheDocument();
  await fillBasics(user);
  await user.click(screen.getByRole('button', { name: 'Registrar traspaso' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Revisa los campos indicados.');
  expect(screen.getByLabelText('Observación')).toHaveAccessibleDescription('Explica el motivo del traspaso interno.');
  expect(submitted(fetchMock, 'POST')).toHaveLength(0);
  await user.type(screen.getByLabelText('Observación'), 'Gasto distribuido');
  await user.click(screen.getByRole('button', { name: 'Registrar traspaso' }));

  expect(await screen.findByText('Traspaso registrado.')).toBeInTheDocument();
  expect(submitted(fetchMock, 'POST')).toEqual([{
    requestId: expect.any(String), tipo: 'interno', origen: 'bilbao', destino: 'la-reina',
    monto: 15000, fechaImputacion: '2026-11-26', observacion: 'Gasto distribuido',
  }]);
});

test('el selector carga facturas del origen con paginación y descarta la selección al cambiar de origen', async () => {
  const fetchMock = mockApi({
    get: async (query) => {
      if (query.get('facturasOrigen') === 'bilbao') {
        if (query.get('pagina') === '2') return Response.json({ facturas: [invoice] });
        return Response.json({ facturas: [{ ...invoice, id: 'otra', proveedor: 'Proveedor reciente' }], hayMas: true });
      }
      if (query.has('facturasOrigen')) return Response.json({ facturas: [] });
      return Response.json({ traspasos: [] });
    },
  });
  const user = userEvent.setup();
  render(<TraspasosWorkspace scope={{ role: 'admin' }} />);
  await user.selectOptions(screen.getByLabelText('Tipo de traspaso'), 'factura');
  await user.selectOptions(screen.getByLabelText('Origen'), 'bilbao');
  await fillBasics(user);
  const pagination = await screen.findByRole('navigation', { name: 'Páginas de facturas de origen' });
  await user.click(within(pagination).getByRole('button', { name: 'Siguiente' }));
  expect(screen.getByRole('group', { name: 'Facturas del local de origen' })).toHaveFocus();
  await user.selectOptions(await screen.findByLabelText('Factura vinculada'), invoice.id);
  await user.selectOptions(screen.getByLabelText('Origen'), 'pt');
  expect(await screen.findByText('No hay facturas de gasto registradas en este origen.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Registrar traspaso' }));
  expect(submitted(fetchMock, 'POST')).toHaveLength(0);
  await user.selectOptions(screen.getByLabelText('Origen'), 'bilbao');
  await user.click(within(await screen.findByRole('navigation', { name: 'Páginas de facturas de origen' })).getByRole('button', { name: 'Siguiente' }));
  await user.selectOptions(await screen.findByLabelText('Factura vinculada'), invoice.id);
  await user.click(screen.getByRole('button', { name: 'Registrar traspaso' }));
  expect(await screen.findByText('Traspaso registrado.')).toBeInTheDocument();
  expect(submitted(fetchMock, 'POST')).toMatchObject([{
    tipo: 'factura', origen: 'bilbao', destino: 'la-reina', facturaId: invoice.id,
  }]);
});

test('el receptor confirma con la revisión vigente y puede consultar la auditoría', async () => {
  const fetchMock = mockApi();
  const user = userEvent.setup();
  render(<TraspasosWorkspace scope={{ role: 'local', branch: 'la-reina' }} />);
  const detail = await openTransfer(user);
  expect(await within(detail).findByText('Traspaso registrado')).toBeInTheDocument();
  expect(within(detail).getAllByText('origen-prueba').length).toBeGreaterThan(0);
  expect(within(detail).queryByRole('button', { name: 'Cancelar traspaso' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Confirmar traspaso' }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Gasto verificado');
  await user.click(within(detail).getByRole('button', { name: 'Guardar confirmación' }));
  expect(await screen.findByText('Traspaso confirmado.')).toBeInTheDocument();
  expect(submitted(fetchMock, 'PATCH')).toMatchObject([{
    traspasoId: transfer.id, revision: 1, accion: 'confirmar', motivo: 'Gasto verificado',
  }]);
});

test('el origen puede observar un traspaso pendiente y el admin puede autorizar un período cerrado', async () => {
  const fetchMock = mockApi({
    patch: vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 'period_closed', message: 'Período cerrado.' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ok: true })),
  });
  const user = userEvent.setup();
  const view = render(<TraspasosWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  const localDetail = await openTransfer(user);
  expect(within(localDetail).getByRole('button', { name: 'Observar traspaso' })).toBeInTheDocument();
  expect(within(localDetail).queryByRole('button', { name: 'Confirmar traspaso' })).not.toBeInTheDocument();
  view.unmount();

  render(<TraspasosWorkspace scope={{ role: 'admin' }} />);
  const detail = await openTransfer(user);
  await user.click(within(detail).getByRole('button', { name: 'Confirmar traspaso' }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Cuadre autorizado');
  expect(within(detail).queryByRole('checkbox')).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Guardar confirmación' }));
  const override = await within(detail).findByRole('checkbox', { name: 'Autorizar ajuste en período cerrado' });
  expect(override).not.toBeChecked();
  expect(within(detail).getByRole('button', { name: 'Guardar confirmación' })).toBeDisabled();
  await user.click(override);
  await user.click(within(detail).getByRole('button', { name: 'Guardar confirmación' }));
  expect(await screen.findByText('Traspaso confirmado.')).toBeInTheDocument();
  expect(submitted(fetchMock, 'PATCH')).toMatchObject([{ autorizarPeriodo: false }, { autorizarPeriodo: true }]);
});

test('los resultados de un filtro anterior no reemplazan la sucursal seleccionada', async () => {
  let resolveAll: (response: Response) => void = () => {};
  const allBranches = new Promise<Response>((resolve) => { resolveAll = resolve; });
  mockApi({
    get: async (query) => !query.has('sucursal')
      ? allBranches
      : Response.json({ traspasos: [{ ...transfer, origen: 'pt' }] }),
  });
  const user = userEvent.setup();
  render(<TraspasosWorkspace scope={{ role: 'admin' }} />);
  await user.selectOptions(screen.getByLabelText('Filtrar por sucursal'), 'pt');
  expect(await screen.findByRole('button', { name: /Ver detalle.*Puente.*La Reina/ })).toBeInTheDocument();
  await act(async () => { resolveAll(Response.json({ traspasos: [transfer] })); });
  expect(screen.queryByRole('button', { name: /Ver detalle.*Bilbao.*La Reina/ })).not.toBeInTheDocument();
});

test('un reintento del mismo registro conserva la clave de idempotencia', async () => {
  const fetchMock = mockApi({
    post: vi.fn()
      .mockRejectedValueOnce(new TypeError('No se recibió la respuesta'))
      .mockResolvedValueOnce(Response.json({ id: transfer.id }, { status: 201 })),
  });
  const user = userEvent.setup();
  render(<TraspasosWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  await user.selectOptions(screen.getByLabelText('Tipo de traspaso'), 'interno');
  await fillBasics(user);
  await user.type(screen.getByLabelText('Observación'), 'Gasto distribuido');
  const save = screen.getByRole('button', { name: 'Registrar traspaso' });
  await user.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('Reintenta con los mismos datos.');
  expect(screen.getByLabelText('Monto (CLP)')).toHaveValue(15000);
  await user.click(save);
  expect(await screen.findByText('Traspaso registrado.')).toBeInTheDocument();

  const requests = submitted(fetchMock, 'POST');
  expect(requests).toHaveLength(2);
  expect(requests[0].requestId).toEqual(expect.any(String));
  expect(requests[1]).toEqual(requests[0]);
});

test('una revisión obsoleta vuelve al listado actualizado y muestra las acciones vigentes', async () => {
  let updated = false;
  const fetchMock = mockApi({
    get: async (query) => query.has('traspaso')
      ? Response.json({ eventos: [event] })
      : Response.json({ traspasos: [updated ? { ...transfer, revision: 2, estado: 'observado' } : transfer] }),
    patch: async () => {
      updated = true;
      return Response.json({ code: 'stale', message: 'El traspaso cambió.' }, { status: 409 });
    },
  });
  const user = userEvent.setup();
  render(<TraspasosWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  const original = await openTransfer(user);
  await user.click(within(original).getByRole('button', { name: 'Observar traspaso' }));
  await user.type(within(original).getByLabelText('Motivo'), 'Hay una diferencia');
  await user.click(within(original).getByRole('button', { name: 'Guardar observación' }));
  expect(await within(original).findByRole('alert')).toHaveTextContent('El traspaso cambió.');
  await user.click(within(original).getByRole('button', { name: 'Actualizar traspasos' }));
  expect(screen.getByRole('heading', { name: 'Historial de traspasos' })).toHaveFocus();

  const current = await openTransfer(user);
  expect(within(current).getByRole('button', { name: 'Reactivar traspaso' })).toBeInTheDocument();
  expect(within(current).queryByRole('button', { name: 'Observar traspaso' })).not.toBeInTheDocument();
  expect(submitted(fetchMock, 'PATCH')).toHaveLength(1);
});
