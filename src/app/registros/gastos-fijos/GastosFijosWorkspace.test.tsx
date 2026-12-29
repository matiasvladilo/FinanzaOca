// src/app/registros/gastos-fijos/GastosFijosWorkspace.test.tsx
import { render, screen, waitFor, within } from '@testing-library/react';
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
