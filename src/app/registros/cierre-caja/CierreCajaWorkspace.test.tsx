import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { CashRecord } from '@/lib/gestion-locales/cash-contract';
import CierreCajaWorkspace from './CierreCajaWorkspace';

const endpoint = '/api/gestion-locales/cierre-caja';
const today = '2026-11-27';
const record: CashRecord = {
  id: 'cierre-1',
  sucursal: 'bilbao',
  fecha: today,
  responsable: 'Encargada ficticia',
  efectivo: 20000,
  tarjetas: 13000,
  transferencias: 9000,
  totalVentas: 42000,
  mes: 11,
  creadoPor: 'usuario-local',
  creadoEn: '2026-11-27T21:00:00Z',
  actualizadoEn: '2026-11-27T21:00:00Z',
  estado: 'registrada',
  solicitud: null,
  revision: 1,
};

afterEach(() => vi.unstubAllGlobals());

function mockApi(
  get: (url: string) => Promise<Response> = async () => Response.json({ cierres: [] }),
  post: (options: RequestInit) => Promise<Response> = async () => Response.json({ id: record.id }, { status: 201 }),
  patch: (options: RequestInit) => Promise<Response> = async () => Response.json({ ok: true }),
) {
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (options?.method === 'POST') return post(options);
    if (options?.method === 'PATCH') return patch(options);
    return get(url);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function localWorkspace() {
  render(<CierreCajaWorkspace scope={{ role: 'local', branch: 'bilbao' }} username="usuario-local" today={today} />);
}

test('registra el total de los medios de pago e identifica al responsable y al usuario que registró el cierre', async () => {
  let saved = false;
  const fetchMock = mockApi(
    async () => Response.json({ cierres: saved ? [record] : [] }),
    async () => {
      saved = true;
      return Response.json({ id: record.id }, { status: 201 });
    },
  );
  const user = userEvent.setup();
  localWorkspace();

  expect(await screen.findByText('Aún no hay cierres de caja registrados.')).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: /sucursal/i })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Fecha del cierre')).toHaveValue(today);
  const responsible = screen.getByLabelText('Responsable');
  expect(responsible).toHaveValue('usuario-local');
  await user.clear(responsible);
  await user.type(responsible, record.responsable);
  fireEvent.change(screen.getByLabelText('Efectivo final (CLP)'), { target: { value: '20000' } });
  fireEvent.change(screen.getByLabelText('Tarjetas (CLP)'), { target: { value: '13000' } });
  fireEvent.change(screen.getByLabelText('Transferencias (CLP)'), { target: { value: '9000' } });
  expect(within(screen.getByRole('region', { name: 'Registrar cierre' })).getByRole('status')).toHaveTextContent('$42.000');

  await user.click(screen.getByRole('button', { name: 'Guardar cierre' }));

  expect(await screen.findByText('Cierre guardado en Bilbao.')).toBeInTheDocument();
  const history = screen.getByRole('region', { name: 'Historial de cierres' });
  expect((await within(history).findAllByText(record.responsable))[0]).toBeInTheDocument();
  expect(within(history).getAllByText(record.creadoPor)[0]).toBeInTheDocument();
  expect(within(history).getAllByText('$42.000')[0]).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    requestId: expect.any(String), fecha: today, responsable: record.responsable,
    efectivo: 20000, tarjetas: 13000, transferencias: 9000,
  });
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method !== 'POST').map(([url]) => url))
    .toEqual([endpoint, endpoint]);
});

test('reintenta el cierre en cero con el mismo identificador tras perder la conexión', async () => {
  const post = vi.fn<(options: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new Error('Sin conexión'))
    .mockResolvedValueOnce(Response.json({ id: record.id }, { status: 201 }));
  mockApi(undefined, post);
  const user = userEvent.setup();
  localWorkspace();

  await user.click(screen.getByRole('button', { name: 'Guardar cierre' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo confirmar el cierre');
  await user.click(screen.getByRole('button', { name: 'Guardar cierre' }));
  expect(await screen.findByText('Cierre guardado en Bilbao.')).toBeInTheDocument();
  const requests = post.mock.calls.map(([options]) => JSON.parse(String(options.body)));
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({ efectivo: 0, tarjetas: 0, transferencias: 0 });
  expect(requests[1]).toEqual(requests[0]);
});

test('rechaza montos negativos o fraccionarios antes de enviar el cierre', async () => {
  const post = vi.fn(async () => Response.json({ id: record.id }, { status: 201 }));
  mockApi(undefined, post);
  const user = userEvent.setup();
  localWorkspace();

  const efectivo = screen.getByLabelText('Efectivo final (CLP)');
  const tarjetas = screen.getByLabelText('Tarjetas (CLP)');
  fireEvent.change(efectivo, { target: { value: '-1' } });
  fireEvent.change(tarjetas, { target: { value: '1.5' } });
  await user.click(screen.getByRole('button', { name: 'Guardar cierre' }));

  expect(efectivo).toHaveAccessibleDescription('Ingresa un monto entero en pesos, mayor o igual a cero.');
  expect(tarjetas).toHaveAccessibleDescription('Ingresa un monto entero en pesos, mayor o igual a cero.');
  expect(post).not.toHaveBeenCalled();
});

test('permite al administrador acotar el historial, paginar y volver a todos los meses', async () => {
  const fetchMock = mockApi(async (url) => Response.json({
    cierres: [record], hayMas: !url.includes('pagina=2'),
  }));
  const user = userEvent.setup();
  render(<CierreCajaWorkspace scope={{ role: 'admin' }} username="admin-prueba" today={today} />);

  expect(screen.getByRole('combobox', { name: 'Sucursal' })).toHaveValue('');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filtrar por sucursal' }), 'bilbao');
  fireEvent.change(screen.getByLabelText('Filtrar por mes'), { target: { value: '2026-11' } });
  await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao&mes=2026-11`));
  await user.click(await screen.findByRole('button', { name: 'Siguiente' }));
  expect(await screen.findByText('Página 2')).toBeInTheDocument();
  expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao&mes=2026-11&pagina=2`);
  expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Quitar filtro de mes' }));
  expect(await screen.findByText('Página 1')).toBeInTheDocument();
  expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao`);
});

test('informa un cierre duplicado y conserva los datos ingresados', async () => {
  const post = vi.fn<(options: RequestInit) => Promise<Response>>(async () => Response.json({
    code: 'duplicate', message: 'Ya existe un cierre para esa sucursal y fecha o este envío ya se usó. Revisa el listado.',
  }, { status: 409 }));
  mockApi(undefined, post);
  const user = userEvent.setup();
  render(<CierreCajaWorkspace scope={{ role: 'admin' }} username="admin-prueba" today={today} />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Sucursal' }), 'bilbao');
  fireEvent.change(screen.getByLabelText('Efectivo final (CLP)'), { target: { value: '14000' } });
  await user.click(screen.getByRole('button', { name: 'Guardar cierre' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe un cierre para esa sucursal y fecha o este envío ya se usó. Revisa el listado.');
  expect(screen.getByRole('combobox', { name: 'Sucursal' })).toHaveValue('bilbao');
  expect(screen.getByLabelText('Efectivo final (CLP)')).toHaveValue(14000);
  expect(JSON.parse(String(post.mock.calls.at(0)?.[0]?.body))).toMatchObject({ sucursal: 'bilbao' });
});

test('permite reintentar la carga del historial', async () => {
  mockApi(vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 'unavailable', message: 'Historial no disponible.' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ cierres: [] })));
  const user = userEvent.setup();
  localWorkspace();

  expect(await screen.findByRole('alert')).toHaveTextContent('Historial no disponible.');
  await user.click(screen.getByRole('button', { name: 'Reintentar carga' }));
  expect(await screen.findByText('Aún no hay cierres de caja registrados.')).toBeInTheDocument();
});

async function openCashDetail(user: ReturnType<typeof userEvent.setup>) {
  const [button] = await screen.findAllByRole('button', { name: 'Ver cierre de Bilbao del 27/11/2026' });
  await user.click(button);
  return screen.getByRole('region', { name: 'Detalle del cierre' });
}

test('el local solicita corregir un cierre y ve la solicitud pendiente', async () => {
  let pending = false;
  const fetchMock = mockApi(
    async () => Response.json({ cierres: [{ ...record, solicitud: pending ? 'correccion' : null }] }),
    undefined,
    async () => {
      pending = true;
      return Response.json({ ok: true });
    },
  );
  const user = userEvent.setup();
  localWorkspace();
  const detail = await openCashDetail(user);
  expect(within(detail).queryByRole('button', { name: 'Corregir cierre' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Solicitar corrección' }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Cuadratura actualizada');
  await user.click(within(detail).getByRole('button', { name: 'Enviar solicitud' }));
  expect(await screen.findByText('Solicitud enviada.')).toBeInTheDocument();
  const updated = await openCashDetail(user);
  expect(within(updated).getByText('Solicitud pendiente de corrección')).toBeInTheDocument();
  expect(within(updated).queryByRole('button', { name: 'Solicitar anulación' })).not.toBeInTheDocument();
  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
    id: record.id, revision: 1, accion: 'solicitar_correccion', motivo: 'Cuadratura actualizada',
  });
});

test('el administrador corrige el cierre con todos los campos y actualiza la vista del total', async () => {
  const fetchMock = mockApi(async () => Response.json({ cierres: [{ ...record, solicitud: 'correccion' }] }));
  const user = userEvent.setup();
  render(<CierreCajaWorkspace scope={{ role: 'admin' }} username="admin-prueba" today={today} />);
  const detail = await openCashDetail(user);
  expect(within(detail).getByRole('button', { name: 'Rechazar solicitud' })).toBeInTheDocument();
  expect(within(detail).queryByRole('button', { name: 'Anular cierre' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Corregir cierre' }));
  expect(within(detail).getByLabelText('Responsable')).toHaveValue(record.responsable);
  fireEvent.change(within(detail).getByLabelText('Efectivo final (CLP)'), { target: { value: '0' } });
  fireEvent.change(within(detail).getByLabelText('Fecha del cierre'), { target: { value: '2026-11-26' } });
  await user.type(within(detail).getByLabelText('Motivo'), 'Corrección de la cuadratura');
  expect(within(detail).getByRole('status')).toHaveTextContent('$22.000');
  await user.click(within(detail).getByRole('button', { name: 'Guardar corrección' }));
  expect(await screen.findByText('Corrección guardada.')).toBeInTheDocument();
  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
    id: record.id, sucursal: 'bilbao', revision: 1, accion: 'corregir', motivo: 'Corrección de la cuadratura',
    responsable: record.responsable, fecha: '2026-11-26', efectivo: 0, tarjetas: 13000, transferencias: 9000,
  });
});

test.each([
  [{ estado: 'registrada', solicitud: 'anulacion' }, 'Anular cierre', 'Confirmar anulación', 'anular', 'Cierre anulado.'],
  [{ estado: 'anulada', solicitud: null }, 'Restaurar cierre', 'Confirmar restauración', 'restaurar', 'Cierre restaurado.'],
  [{ estado: 'registrada', solicitud: 'correccion' }, 'Rechazar solicitud', 'Confirmar rechazo', 'rechazar', 'Solicitud rechazada.'],
] as const)('permite al administrador resolver el estado %j', async (state, label, submit, action, message) => {
  const request = mockApi(async () => Response.json({ cierres: [{ ...record, ...state, revision: 2 }] }));
  const user = userEvent.setup();
  render(<CierreCajaWorkspace scope={{ role: 'admin' }} username="admin-prueba" today={today} />);
  const detail = await openCashDetail(user);
  await user.click(within(detail).getByRole('button', { name: label }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Validado con el local');
  await user.click(within(detail).getByRole('button', { name: submit }));
  expect(await screen.findByText(message)).toBeInTheDocument();

  const patch = request.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
    id: record.id, sucursal: 'bilbao', revision: 2, accion: action, motivo: 'Validado con el local',
  });
});

test('permite refrescar el historial cuando la revisión del cierre cambió', async () => {
  mockApi(async () => Response.json({ cierres: [record] }), undefined, async () => Response.json({
    code: 'stale', message: 'El cierre cambió. Actualiza el listado.',
  }, { status: 409 }));
  const user = userEvent.setup();
  render(<CierreCajaWorkspace scope={{ role: 'admin' }} username="admin-prueba" today={today} />);
  const detail = await openCashDetail(user);
  await user.click(within(detail).getByRole('button', { name: 'Anular cierre' }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Ingreso erróneo');
  await user.click(within(detail).getByRole('button', { name: 'Confirmar anulación' }));
  expect(await within(detail).findByRole('alert')).toHaveTextContent('El cierre cambió. Actualiza el listado.');
  expect(within(detail).queryByRole('button', { name: 'Confirmar anulación' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Actualizar listado' }));
  expect(screen.queryByRole('region', { name: 'Detalle del cierre' })).not.toBeInTheDocument();
  expect((await screen.findAllByRole('button', { name: 'Ver cierre de Bilbao del 27/11/2026' }))[0]).toBeInTheDocument();
});

test('un local no tiene bandeja por revisar porque solicita la corrección, no la resuelve', async () => {
  const fetchMock = mockApi(async () => Response.json({ cierres: [record] }));
  localWorkspace();

  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Por revisar' })).not.toBeInTheDocument();
});

test('el admin abre la bandeja por revisar, que descarta los filtros y vuelve a la primera página', async () => {
  const pedido: CashRecord = { ...record, id: 'cierre-pendiente', solicitud: 'correccion' };
  const fetchMock = mockApi(async (url) => Response.json({
    cierres: url.includes('porRevisar=1') ? [pedido] : [record], hayMas: !url.includes('porRevisar=1'),
  }));
  const user = userEvent.setup();
  render(<CierreCajaWorkspace scope={{ role: 'admin' }} username="admin-prueba" today={today} />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Filtrar por sucursal' }), 'bilbao');
  await user.click(await screen.findByRole('button', { name: 'Siguiente' }));
  await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao&pagina=2`));

  await user.click(screen.getByRole('button', { name: 'Por revisar' }));

  // La bandeja es excluyente con los filtros y con la página en que estabas.
  await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?porRevisar=1`));
  expect(screen.queryByRole('combobox', { name: 'Filtrar por sucursal' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Filtrar por mes')).not.toBeInTheDocument();
  // La insignia sale dos veces: la tabla y las tarjetas del diseño angosto.
  expect(await screen.findAllByText('Pendiente de corrección')).not.toHaveLength(0);

  await user.click(screen.getByRole('button', { name: 'Todos' }));
  await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(endpoint));
});

test('el monto escrito reemplaza el cero inicial en vez de quedar pegado detrás', async () => {
  mockApi();
  const user = userEvent.setup();
  localWorkspace();

  const efectivo = screen.getByLabelText('Efectivo final (CLP)');
  expect(efectivo).toHaveValue(0);
  await user.click(efectivo);
  await user.keyboard('4735');

  // Sin seleccionar al enfocar, el campo controlado quedaría en «04735».
  expect(efectivo).toHaveValue(4735);
  expect(await screen.findByText('$4.735')).toBeInTheDocument();
});
