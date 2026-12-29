import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { MermaRecord } from '@/lib/gestion-locales/merma-contract';
import MermaWorkspace from './MermaWorkspace';

const endpoint = '/api/gestion-locales/merma';
const today = '2026-11-27';
const record: MermaRecord = {
  id: 'merma-1',
  sucursal: 'bilbao',
  producto: 'Pan integral',
  tipo: 'Panadería',
  monto: 12000,
  fecha: today,
  mes: 11,
  estado: 'registrada',
  solicitud: null,
  revision: 1,
  creadoPor: 'usuario-local',
  creadoEn: '2026-11-27T21:00:00Z',
  actualizadoEn: '2026-11-27T21:00:00Z',
};

afterEach(() => { vi.unstubAllGlobals(); catalogo = []; });

let catalogo: { id: string; valor: string; estado: string }[] = [];

function mockApi(
  get: (url: string) => Promise<Response> = async () => Response.json({ mermas: [record] }),
  post: (options: RequestInit) => Promise<Response> = async () => Response.json({ id: record.id }, { status: 201 }),
  patch: (options: RequestInit) => Promise<Response> = async () => Response.json({ ok: true }),
) {
  const request = vi.fn((url: string, options?: RequestInit) => {
    if (options?.method === 'POST') return post(options);
    if (options?.method === 'PATCH') return patch(options);
    // El catálogo lo consulta cada CatalogoSelect al montarse.
    if (String(url).includes('/catalogos')) {
      return Promise.resolve(Response.json({ entradas: catalogo }));
    }
    return get(url);
  });
  vi.stubGlobal('fetch', request);
  return request;
}

async function fillNewRecord(user: ReturnType<typeof userEvent.setup>) {
  const entry = screen.getByRole('region', { name: 'Registrar merma' });
  await user.type(within(entry).getByLabelText('Producto o descripción'), record.producto);
  await user.type(within(entry).getByLabelText('Tipo de merma'), record.tipo);
  fireEvent.change(within(entry).getByLabelText('Monto (CLP)'), { target: { value: String(record.monto) } });
}

async function openRecord(user: ReturnType<typeof userEvent.setup>) {
  const [open] = await screen.findAllByRole('button', { name: 'Ver merma de Pan integral' });
  await user.click(open);
  return screen.getByRole('region', { name: 'Detalle de merma' });
}

test('registra merma dentro de la sucursal asignada y actualiza el listado', async () => {
  let saved = false;
  const request = mockApi(
    async () => Response.json({ mermas: saved ? [record] : [] }),
    async () => {
      saved = true;
      return Response.json({ id: record.id }, { status: 201 });
    },
  );
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);

  expect(await screen.findByText('Aún no hay mermas registradas.')).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: /sucursal/i })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Fecha de merma')).toHaveValue(today);
  await fillNewRecord(user);
  await user.click(screen.getByRole('button', { name: 'Guardar merma' }));
  expect(await screen.findByText('Merma guardada en Bilbao.')).toBeInTheDocument();
  const detail = await openRecord(user);
  expect(within(detail).getByText(record.creadoPor)).toBeInTheDocument();
  expect(within(detail).getByText('$12.000')).toBeInTheDocument();

  const creation = request.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(creation?.[1]?.body))).toEqual({
    requestId: expect.any(String), producto: record.producto, tipo: record.tipo, monto: 12000, fecha: today,
  });
});

test('un reintento de alta con los mismos datos conserva el identificador de la solicitud', async () => {
  const post = vi.fn<(options: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new Error('Sin conexión'))
    .mockResolvedValueOnce(Response.json({ id: record.id }, { status: 201 }));
  mockApi(undefined, post);
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'admin' }} today={today} />);
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sucursal' }), 'bilbao');
  await fillNewRecord(user);
  await user.click(screen.getByRole('button', { name: 'Guardar merma' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo confirmar el registro de merma');
  await user.click(screen.getByRole('button', { name: 'Guardar merma' }));
  expect(await screen.findByText('Merma guardada en Bilbao.')).toBeInTheDocument();

  expect(post).toHaveBeenCalledTimes(2);
  const first = JSON.parse(String(post.mock.calls[0]?.[0].body));
  expect(first).toMatchObject({ sucursal: 'bilbao', requestId: expect.any(String) });
  expect(JSON.parse(String(post.mock.calls[1]?.[0].body))).toEqual(first);
});

test('un importe fraccionario se informa cerca del campo y evita el alta', async () => {
  const post = vi.fn(async () => Response.json({ id: record.id }, { status: 201 }));
  mockApi(undefined, post);
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);
  await fillNewRecord(user);
  const amount = screen.getByLabelText('Monto (CLP)');
  fireEvent.change(amount, { target: { value: '1.5' } });
  await user.click(screen.getByRole('button', { name: 'Guardar merma' }));

  expect(amount).toHaveAccessibleDescription('Ingresa un monto entero mayor que cero.');
  expect(amount).toHaveFocus();
  expect(post).not.toHaveBeenCalled();
});

test('el local solicita anulación con motivo y revisión de la merma', async () => {
  let pending = false;
  const request = mockApi(
    async () => Response.json({ mermas: [{ ...record, solicitud: pending ? 'anulacion' : null }] }),
    undefined,
    async () => {
      pending = true;
      return Response.json({ ok: true });
    },
  );
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);
  const detail = await openRecord(user);
  expect(within(detail).queryByRole('button', { name: 'Anular merma' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Solicitar anulación' }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Registro ingresado por error');
  await user.click(within(detail).getByRole('button', { name: 'Enviar solicitud' }));
  expect(await screen.findByText('Solicitud enviada.')).toBeInTheDocument();
  const updatedDetail = await openRecord(user);
  expect(within(updatedDetail).getByText('Solicitud pendiente de anulación')).toBeInTheDocument();
  expect(within(updatedDetail).queryByRole('button', { name: 'Solicitar anulación' })).not.toBeInTheDocument();

  const mutation = request.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(mutation?.[1]?.body))).toEqual({
    id: record.id, revision: 1, accion: 'solicitar_anulacion', motivo: 'Registro ingresado por error',
  });
});

test('el administrador corrige una merma y envía los datos actualizados', async () => {
  const request = mockApi(async () => Response.json({ mermas: [{ ...record, solicitud: 'correccion' }] }));
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'admin' }} today={today} />);
  const detail = await openRecord(user);
  expect(within(detail).getByRole('button', { name: 'Rechazar solicitud' })).toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Corregir merma' }));
  const producto = within(detail).getByLabelText('Producto o descripción');
  expect(producto).toHaveValue(record.producto);
  await user.clear(producto);
  await user.type(producto, 'Pan de molde');
  fireEvent.change(within(detail).getByLabelText('Monto (CLP)'), { target: { value: '18000' } });
  fireEvent.change(within(detail).getByLabelText('Fecha de merma'), { target: { value: '2026-11-26' } });
  await user.type(within(detail).getByLabelText('Motivo'), 'Se cotejó la planilla');
  await user.click(within(detail).getByRole('button', { name: 'Guardar corrección' }));
  expect(await screen.findByText('Corrección guardada.')).toBeInTheDocument();

  const mutation = request.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(mutation?.[1]?.body))).toEqual({
    id: record.id, sucursal: 'bilbao', revision: 1, accion: 'corregir', motivo: 'Se cotejó la planilla',
    producto: 'Pan de molde', tipo: 'Panadería', monto: 18000, fecha: '2026-11-26',
  });
});

test('un conflicto de revisión permite refrescar el listado antes de insistir', async () => {
  mockApi(undefined, undefined, async () => Response.json({
    code: 'stale', message: 'La merma cambió. Actualiza el listado.',
  }, { status: 409 }));
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'admin' }} today={today} />);
  const detail = await openRecord(user);
  await user.click(within(detail).getByRole('button', { name: 'Anular merma' }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Registro duplicado');
  await user.click(within(detail).getByRole('button', { name: 'Confirmar anulación' }));
  expect(await within(detail).findByRole('alert')).toHaveTextContent('La merma cambió. Actualiza el listado.');
  expect(within(detail).queryByRole('button', { name: 'Confirmar anulación' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Actualizar listado' }));
  expect(screen.queryByRole('region', { name: 'Detalle de merma' })).not.toBeInTheDocument();
  expect((await screen.findAllByRole('button', { name: 'Ver merma de Pan integral' }))[0]).toBeInTheDocument();
});

test('el historial de administración filtra y pagina por sucursal y mes', async () => {
  const request = mockApi(async (url) => Response.json({ mermas: [record], hayMas: !url.includes('pagina=2') }));
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'admin' }} today={today} />);
  await user.selectOptions(screen.getByLabelText('Filtrar por sucursal'), 'bilbao');
  fireEvent.change(screen.getByLabelText('Filtrar por mes'), { target: { value: '2026-11' } });
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao&mes=2026-11`));
  await user.click(await screen.findByRole('button', { name: 'Siguiente' }));
  expect(await screen.findByText('Página 2')).toBeInTheDocument();
  expect(request.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao&mes=2026-11&pagina=2`);
  await user.click(screen.getByRole('button', { name: 'Quitar filtro de mes' }));
  expect(await screen.findByText('Página 1')).toBeInTheDocument();
  expect(request.mock.calls.at(-1)?.[0]).toBe(`${endpoint}?sucursal=bilbao`);
});

test.each([
  [{ estado: 'anulada', solicitud: null }, 'Restaurar merma', 'Confirmar restauración', 'restaurar', 'Merma restaurada.'],
  [{ estado: 'registrada', solicitud: 'anulacion' }, 'Rechazar solicitud', 'Confirmar rechazo', 'rechazar', 'Solicitud rechazada.'],
] as const)('permite al administrador resolver una merma %j', async (state, label, submit, action, message) => {
  const request = mockApi(async () => Response.json({ mermas: [{ ...record, ...state, revision: 2 }] }));
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'admin' }} today={today} />);
  const detail = await openRecord(user);
  await user.click(within(detail).getByRole('button', { name: label }));
  await user.type(within(detail).getByLabelText('Motivo'), 'Validado con el local');
  await user.click(within(detail).getByRole('button', { name: submit }));
  expect(await screen.findByText(message)).toBeInTheDocument();

  const mutation = request.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(mutation?.[1]?.body))).toEqual({
    id: record.id, sucursal: 'bilbao', revision: 2, accion: action, motivo: 'Validado con el local',
  });
});

test('informa el período cerrado y conserva los campos del alta', async () => {
  mockApi(undefined, async () => Response.json({
    code: 'period_closed', message: 'El período está cerrado.',
  }, { status: 409 }));
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);
  await fillNewRecord(user);
  await user.click(screen.getByRole('button', { name: 'Guardar merma' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('El período está cerrado.');
  expect(screen.getByLabelText('Producto o descripción')).toHaveValue(record.producto);
  // El campo es de texto con filtro de dígitos, no type="number".
  expect(screen.getByLabelText('Monto (CLP)')).toHaveValue(String(record.monto));
});

/** La lista del catálogo solo existe abierta: el campo la abre al enfocarse. */
function opciones() {
  return screen.queryAllByRole('option').map((o) => o.textContent?.replace(/\s*pendiente$/, '') ?? '');
}

async function abrirTipo(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText('Tipo de merma'));
  await waitFor(() => expect(opciones().length).toBeGreaterThan(0));
}

test('el tipo de merma se elige del catálogo', async () => {
  catalogo = [
    { id: 't1', valor: 'Corporativo', estado: 'aprobado' },
    { id: 't2', valor: 'Vencido', estado: 'pendiente' },
    { id: 't3', valor: 'corporativos', estado: 'descartado' },
  ];
  mockApi();
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);

  await abrirTipo(user);
  expect(opciones()).toEqual(expect.arrayContaining(['Corporativo', 'Vencido']));
  expect(opciones()).not.toContain('corporativos');
});

test('con tipo Corporativo el segundo campo pide la persona que retiró', async () => {
  catalogo = [{ id: 't1', valor: 'Corporativo', estado: 'aprobado' }];
  mockApi();
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);

  await abrirTipo(user);
  expect(screen.getByLabelText('Producto o descripción')).toBeInTheDocument();

  await user.type(screen.getByLabelText('Tipo de merma'), 'Corporativo');
  expect(await screen.findByLabelText('Persona que retiró')).toBeInTheDocument();
  expect(screen.queryByLabelText('Producto o descripción')).not.toBeInTheDocument();
});

test('el monto de merma descarta todo lo que no sea un dígito', async () => {
  mockApi();
  const user = userEvent.setup();
  render(<MermaWorkspace scope={{ role: 'local', branch: 'bilbao' }} today={today} />);

  // 1e5 es notación científica válida para un input numérico: Number('1e5')
  // da 100000, así que se guardaría un monto que nadie escribió.
  await user.type(screen.getByLabelText('Monto (CLP)'), '1e5x-2.3');
  expect(screen.getByLabelText('Monto (CLP)')).toHaveValue('1523');
});
