// src/app/registros/gastos-fijos/GastosFijosWorkspace.test.tsx
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import GastosFijosWorkspace from './GastosFijosWorkspace';

const endpoint = '/api/gestion-locales/gastos-fijos';
afterEach(() => vi.unstubAllGlobals());

function mockApi(porMes: Record<string, { categoria: string; monto: number; nota: string | null }[]> = {}) {
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (String(url).includes('/catalogos')) return Response.json({ entradas: [] });
    if (options?.method === 'POST') return Response.json({ guardados: 2 }, { status: 201 });
    const params = new URL(String(url), 'http://x').searchParams;
    if (params.has('mes')) return Response.json({ gastos: porMes[`${params.get('destino')}:${params.get('mes')}`] ?? [] });
    return Response.json({ gastos: [], resumen: { cantidad: 0, total: 0 } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

test('trae el mes anterior, permite ajustar y guarda todo junto', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi({ 'la-reina:2026-03': [
    { categoria: 'ARRIENDO', monto: 1208100, nota: null },
    { categoria: 'SUELDOS', monto: 3282000, nota: null },
  ] });
  render(<GastosFijosWorkspace mesActual="2026-04" />);

  await user.selectOptions(screen.getByLabelText('Destino'), 'la-reina');
  await user.click(screen.getByRole('button', { name: 'Traer mes anterior' }));
  const montos = await screen.findAllByLabelText(/^Monto/);
  expect(montos).toHaveLength(2);
  await user.clear(montos[0]);
  await user.type(montos[0], '1209000');
  expect(screen.getByText('Total del mes').nextSibling).toHaveTextContent('$4.491.000');

  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'POST' })));
  const post = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST')!;
  expect(JSON.parse(String(post[1]!.body))).toMatchObject({
    destino: 'la-reina', periodo: '2026-04',
    lineas: [{ categoria: 'ARRIENDO', monto: 1209000, nota: null }, { categoria: 'SUELDOS', monto: 3282000, nota: null }],
  });
  expect(await screen.findByRole('status')).toHaveTextContent('Se guardaron 2 gastos');
});

test('avisa si el mes ya tiene gastos y pide confirmar antes de guardar', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi({ 'pv:2026-04': [{ categoria: 'ENEL', monto: 100, nota: null }] });
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  expect(await screen.findByText(/Este mes ya tiene 1 gasto/)).toBeInTheDocument();

  const fila = screen.getAllByRole('group', { name: /Gasto \d/ })[0];
  await user.type(within(fila).getByLabelText(/^Categoría/), 'ENEL');
  await user.type(within(fila).getByLabelText(/^Monto/), '100');
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  await user.click(screen.getByLabelText(/Confirmo que no es una carga repetida/));
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(true));
});

test('si el mes anterior está vacío lo dice y no cambia el borrador', async () => {
  const user = userEvent.setup();
  mockApi();
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'bilbao');
  await user.click(screen.getByRole('button', { name: 'Traer mes anterior' }));
  expect(await screen.findByText('El mes anterior no tiene gastos registrados para este destino.')).toBeInTheDocument();
  expect(screen.getAllByRole('group', { name: /Gasto \d/ })).toHaveLength(1);
});

const postsDe = (fetchMock: ReturnType<typeof mockApi>) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST');

async function llenarLinea(user: ReturnType<typeof userEvent.setup>) {
  const fila = screen.getAllByRole('group', { name: /Gasto \d/ })[0];
  await user.type(within(fila).getByLabelText(/^Categoría/), 'ENEL');
  await user.type(within(fila).getByLabelText(/^Monto/), '100');
}

test('si no puede leer el mes no guarda y lo dice', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi();
  const normal = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, options) => (String(url).includes('mes=')
    ? Response.json({ message: 'x' }, { status: 502 })
    : normal(url, options)));
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  await llenarLinea(user);
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(await screen.findByText('No se pudo verificar si el mes ya tiene gastos. Intenta de nuevo.')).toBeInTheDocument();
  expect(postsDe(fetchMock)).toHaveLength(0);
});

test('vuelve a leer el mes al guardar y pide confirmar lo que apareció, solo para ese destino y mes', async () => {
  const user = userEvent.setup();
  const porMes: Parameters<typeof mockApi>[0] = {};
  const fetchMock = mockApi(porMes);
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  await llenarLinea(user);
  porMes['pv:2026-04'] = [{ categoria: 'ENEL', monto: 100, nota: null }];
  porMes['pt:2026-04'] = [{ categoria: 'AGUA', monto: 5, nota: null }];

  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(await screen.findByText(/Este mes ya tiene 1 gasto/)).toBeInTheDocument();
  expect(postsDe(fetchMock)).toHaveLength(0);

  await user.click(screen.getByLabelText(/Confirmo que no es una carga repetida/));
  await user.selectOptions(screen.getByLabelText('Destino'), 'pt');
  expect(await screen.findByLabelText(/Confirmo que no es una carga repetida/)).not.toBeChecked();
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  expect(await screen.findByLabelText(/Confirmo que no es una carga repetida/)).not.toBeChecked();

  await user.click(screen.getByLabelText(/Confirmo que no es una carga repetida/));
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  await waitFor(() => expect(postsDe(fetchMock)).toHaveLength(1));
});

test('bloquea el formulario mientras trae el mes anterior', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi();
  const normal = fetchMock.getMockImplementation()!;
  let responder!: (r: Response) => void;
  fetchMock.mockImplementation((url, options) => (String(url).includes('mes=2026-03')
    ? new Promise<Response>((resolve) => { responder = resolve; })
    : normal(url, options)));
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  await user.click(screen.getByRole('button', { name: 'Traer mes anterior' }));

  const fila = screen.getAllByRole('group', { name: /Gasto \d/ })[0];
  for (const control of [
    screen.getByLabelText('Destino'), screen.getByLabelText('Mes'),
    within(fila).getByLabelText(/^Categoría/), within(fila).getByLabelText(/^Monto/), within(fila).getByLabelText(/^Nota/),
    screen.getByRole('button', { name: 'Agregar línea' }), screen.getByRole('button', { name: 'Guardar mes' }),
  ]) expect(control).toBeDisabled();

  responder(Response.json({ gastos: [{ categoria: 'ARRIENDO', monto: 10, nota: null }] }));
  await waitFor(() => expect(screen.getByLabelText('Destino')).toBeEnabled());
  expect(screen.getByLabelText('Monto 1')).toHaveValue('10');
});

test('si el guardado falla vuelve a leer el mes y avisa antes de reintentar', async () => {
  const user = userEvent.setup();
  const porMes: Parameters<typeof mockApi>[0] = {};
  const fetchMock = mockApi(porMes);
  const normal = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, options) => {
    if (options?.method !== 'POST') return normal(url, options);
    porMes['pv:2026-04'] = [{ categoria: 'ENEL', monto: 100, nota: null }]; // el servidor alcanzó a guardar
    return Response.json({ message: 'Se cayó la conexión.' }, { status: 500 });
  });
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  await llenarLinea(user);
  const historiales = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('pagina=')).length;
  const antes = historiales();

  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(await screen.findByText(/Este mes ya tiene 1 gasto/)).toBeInTheDocument();
  await waitFor(() => expect(historiales()).toBeGreaterThan(antes));

  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(await screen.findByText('Este mes ya tiene gastos. Confirma que no es una carga repetida.')).toBeInTheDocument();
  expect(postsDe(fetchMock)).toHaveLength(1);
});

test('traer el mes anterior borra la confirmación de carga repetida', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi({
    'pv:2026-04': [{ categoria: 'ENEL', monto: 100, nota: null }],
    'pv:2026-03': [{ categoria: 'AGUA', monto: 5, nota: null }],
  });
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  await user.click(await screen.findByLabelText(/Confirmo que no es una carga repetida/));
  await user.click(screen.getByRole('button', { name: 'Traer mes anterior' }));
  await waitFor(() => expect(screen.getByLabelText('Monto 1')).toHaveValue('5'));
  expect(screen.getByLabelText(/Confirmo que no es una carga repetida/)).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
  expect(await screen.findByText('Este mes ya tiene gastos. Confirma que no es una carga repetida.')).toBeInTheDocument();
  expect(postsDe(fetchMock)).toHaveLength(0);
});

test('cambiar destino o mes renueva el requestId; reintentar o quitar una línea no', async () => {
  const user = userEvent.setup();
  const fetchMock = mockApi();
  const normal = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, options) => (options?.method === 'POST'
    ? Response.json({ message: 'Revisa los datos.' }, { status: 400 })
    : normal(url, options)));
  render(<GastosFijosWorkspace mesActual="2026-04" />);
  await user.selectOptions(screen.getByLabelText('Destino'), 'pv');
  await llenarLinea(user);
  const enviar = async () => {
    const antes = postsDe(fetchMock).length;
    await user.click(screen.getByRole('button', { name: 'Guardar mes' }));
    await waitFor(() => expect(postsDe(fetchMock)).toHaveLength(antes + 1));
    await waitFor(() => expect(screen.getByLabelText('Destino')).toBeEnabled());
    return JSON.parse(String(postsDe(fetchMock)[antes][1]!.body)).requestId as string;
  };

  const primero = await enviar();
  await user.click(screen.getByRole('button', { name: 'Agregar línea' }));
  await user.click(screen.getByRole('button', { name: 'Quitar gasto 2' }));
  expect(await enviar()).toBe(primero);

  await user.selectOptions(screen.getByLabelText('Destino'), 'pt');
  const otroDestino = await enviar();
  expect(otroDestino).not.toBe(primero);

  fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '2026-05' } });
  expect(await enviar()).not.toBe(otroDestino);
});
