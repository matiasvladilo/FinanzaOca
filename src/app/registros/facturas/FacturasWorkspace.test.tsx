import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import FacturasWorkspace from './FacturasWorkspace';

const endpoint = '/api/gestion-locales/facturas';
const invoice: InvoiceRecord = {
  id: 'test-factura',
  sucursal: 'bilbao',
  fecha: '2026-11-26',
  fechaEmision: '2026-11-24',
  tipo: 'GASTO',
  proveedor: 'Proveedor ficticio',
  totalFactura: 15000,
  mes: 11,
  estado: 'registrada',
  subtipo: 'Factura',
  numeroCheque: null,
  medioPago: null,
  informacionPago: null,
  numeroFactura: '0008',
  creadoPor: 'local-prueba',
  creadoEn: '2026-11-26T12:00:00Z',
};

afterEach(() => vi.unstubAllGlobals());

function mockedApi(onGet?: (url: string) => Promise<Response>, onPost?: (options: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      return onPost?.(options) ?? Promise.resolve(Response.json({ factura: invoice }, { status: 201 }));
    }
    return onGet?.(url) ?? Promise.resolve(Response.json({ facturas: [] }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function completeRequiredFields(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Fecha del registro'), '2026-11-26');
  await user.type(screen.getByLabelText('Fecha de emisión'), '2026-11-24');
  await user.selectOptions(screen.getByLabelText('Tipo'), 'GASTO');
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Proveedor ficticio');
  await user.type(screen.getByLabelText('Total factura (CLP)'), '15000');
}

test('registra y actualiza el historial para la sucursal asignada', async () => {
  let saved = false;
  const fetchMock = mockedApi(
    async () => Response.json({ facturas: saved ? [invoice] : [] }),
    async () => {
      saved = true;
      return Response.json({ factura: invoice }, { status: 201 });
    },
  );
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  expect(screen.queryByRole('combobox', { name: 'Filtrar por sucursal' })).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Sucursal' })).not.toBeInTheDocument();
  expect(await screen.findByText('Aún no hay facturas registradas.')).toBeInTheDocument();
  await completeRequiredFields(user);
  await user.type(screen.getByLabelText('Número de factura'), '0008');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(await screen.findByText('Factura guardada en Bilbao.')).toBeInTheDocument();
  const history = screen.getByRole('region', { name: 'Facturas recientes' });
  expect(await within(history).findAllByText('Proveedor ficticio')).not.toHaveLength(0);
  expect(screen.getByLabelText('Proveedor o emisor')).toHaveValue('');
  const posts = fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST');
  const body = JSON.parse(String(posts[0]?.[1]?.body));
  expect(posts).toHaveLength(1);
  expect(body).toMatchObject({ totalFactura: 15000, numeroFactura: '0008', requestId: expect.any(String) });
  expect(body).not.toHaveProperty('sucursal');
  expect(body).not.toHaveProperty('creadoPor');
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method !== 'POST').map(([url]) => url)).toEqual([endpoint, endpoint]);
});

test('señala los campos obligatorios y no envía una factura incompleta', async () => {
  const fetchMock = mockedApi();
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);

  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Revisa los campos indicados.');
  expect(screen.getByLabelText('Sucursal')).toHaveAccessibleDescription('Elige la sucursal de la factura.');
  expect(screen.getByLabelText('Fecha de emisión')).toHaveAttribute('aria-invalid', 'true');
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
});

test('pide el número solo al elegir Cheque y lo retira si cambia el medio', async () => {
  const fetchMock = mockedApi();
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  await completeRequiredFields(user);
  const medio = screen.getByRole('combobox', { name: 'Medio de pago' });
  expect(screen.queryByLabelText('Subtipo')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Número de cheque')).not.toBeInTheDocument();

  await user.selectOptions(medio, 'Cheque');
  const cheque = screen.getByLabelText('Número de cheque');
  expect(cheque).toBeRequired();
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(cheque).toHaveAccessibleDescription('Ingresa el número de cheque.');
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);

  await user.type(cheque, '00004');
  await user.selectOptions(medio, 'Transferencia');
  expect(screen.queryByLabelText('Número de cheque')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByText('Factura guardada en Bilbao.')).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ medioPago: 'Transferencia' });
  expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty('numeroCheque');
  expect(medio).toHaveValue('');
});

test('informa el duplicado y reutiliza el identificador hasta que se modifica el formulario', async () => {
  const responses = [503, 409, 201];
  const fetchMock = mockedApi(undefined, async () => {
    const status = responses.shift();
    if (status === 201) return Response.json({ factura: invoice }, { status });
    if (status === 409) return Response.json({ code: 'duplicate', message: 'Ya existe una factura con este folio.' }, { status });
    return Response.json({ message: 'El servicio no está disponible. Intenta nuevamente.' }, { status });
  });
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);
  await completeRequiredFields(user);
  await user.selectOptions(screen.getByLabelText('Sucursal'), 'bilbao');
  await user.type(screen.getByLabelText('Número de factura'), '0007');

  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('El servicio no está disponible.');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe una factura con este folio.');
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method !== 'POST')).toHaveLength(2);
  expect(screen.getByLabelText('Número de factura')).toHaveValue('0007');
  await user.clear(screen.getByLabelText('Número de factura'));
  await user.type(screen.getByLabelText('Número de factura'), '0008');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByText('Factura guardada en Bilbao.')).toBeInTheDocument();

  const payloads = fetchMock.mock.calls
    .filter(([, options]) => options?.method === 'POST')
    .map(([, options]) => JSON.parse(String(options?.body)));
  expect(payloads).toHaveLength(3);
  expect(payloads[0]).toMatchObject({ sucursal: 'bilbao', numeroFactura: '0007' });
  expect(payloads[1].requestId).toBe(payloads[0].requestId);
  expect(payloads[2].requestId).not.toBe(payloads[0].requestId);
});

test('no vuelve a mostrar otra sucursal si una consulta anterior termina después del filtro actual', async () => {
  let resolveAll: (response: Response) => void = () => {};
  const allBranches = new Promise<Response>((resolve) => { resolveAll = resolve; });
  const fetchMock = mockedApi(async (url) => url === endpoint
    ? allBranches
    : Response.json({ facturas: [{ ...invoice, sucursal: 'la-reina', proveedor: 'Proveedor La Reina' }] }));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);

  await user.selectOptions(screen.getByLabelText('Filtrar por sucursal'), 'la-reina');
  expect(await screen.findAllByText('Proveedor La Reina')).not.toHaveLength(0);
  expect(screen.getByLabelText('Sucursal')).toHaveValue('');
  await act(async () => { resolveAll(Response.json({ facturas: [invoice] })); });

  expect(screen.queryByText('Proveedor ficticio')).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(`${endpoint}?sucursal=la-reina`, expect.any(Object));
});

test('ofrece reintentar la carga del historial si falla la consulta', async () => {
  const fetchMock = mockedApi(vi.fn()
    .mockResolvedValueOnce(Response.json({ message: 'No se pudieron cargar las facturas.' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ facturas: [invoice] })));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);

  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las facturas.');
  await user.click(screen.getByRole('button', { name: 'Reintentar carga' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(await screen.findAllByText('Proveedor ficticio')).not.toHaveLength(0);
});
